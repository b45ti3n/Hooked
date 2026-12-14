import type { Edge, Node } from '@xyflow/react';
import type {
  Catalog,
  CatalogNode,
  OutputSchema,
  ServiceDefinition,
} from '../services/types';
import type {
  Branch,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowIssue,
  WorkflowNode,
} from './types';

/** A workflow node on the canvas. `data.node` is the node without its `ui`. */
export type FlowNode = Node<{ node: WorkflowNode }, WorkflowNode['type']>;
/** An edge on the canvas. Edges out of a condition use the branch as handle id. */
export type FlowEdge = Edge;

export const TRIGGER_ID = 'trigger';
export const CONDITION_ID = 'condition';
/** Mirrors the server's safety limit (rule 14). */
export const MAX_NODES = 50;

/** Space between two steps, and between two branches, on the canvas. */
export const COLUMN = 320;
export const ROW = 140;

/** A new workflow: an empty canvas, waiting for its trigger. */
export function emptyDefinition(): WorkflowDefinition {
  return { nodes: [], edges: [] };
}

/**
 * Positions for nodes saved without `ui`: one column per step from the
 * trigger, the `else` branch of a condition one row below its `then` branch.
 * Nodes the trigger can't reach go below everything else.
 */
function layout(
  definition: WorkflowDefinition,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  let lowestRow = 0;
  const visit = (id: string, column: number, row: number) => {
    if (positions.has(id)) return;
    positions.set(id, { x: column * COLUMN, y: row * ROW });
    lowestRow = Math.max(lowestRow, row);
    for (const edge of definition.edges.filter((e) => e.from === id)) {
      visit(edge.to, column + 1, edge.branch === 'else' ? row + 1 : row);
    }
  };
  visit(TRIGGER_ID, 0, 0);
  let column = 0;
  for (const node of definition.nodes) {
    if (!positions.has(node.id)) {
      positions.set(node.id, {
        x: column++ * COLUMN,
        y: (lowestRow + 1) * ROW,
      });
    }
  }
  return positions;
}

/** A stable canvas id for an edge. A node has one parent, so source and target are enough. */
function edgeId(edge: WorkflowEdge): string {
  return `${edge.from}->${edge.to}`;
}

/** Turns a saved definition into canvas nodes and edges. */
export function toFlow(definition: WorkflowDefinition): {
  nodes: FlowNode[];
  edges: FlowEdge[];
} {
  const positions = layout(definition);
  return {
    nodes: definition.nodes.map(({ ui, ...node }) => ({
      id: node.id,
      type: node.type,
      position: ui ?? positions.get(node.id)!,
      data: { node: node as WorkflowNode },
    })),
    edges: definition.edges.map((edge) =>
      makeEdge(edge.from, edge.to, edge.branch),
    ),
  };
}

/** Turns the canvas back into a definition, with each node's position in `ui`. */
export function toDefinition(
  nodes: FlowNode[],
  edges: FlowEdge[],
): WorkflowDefinition {
  return {
    nodes: nodes.map((n) => ({
      ...n.data.node,
      ui: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
    })),
    edges: edges.map((e) => {
      const branch = e.sourceHandle as Branch | null | undefined;
      return branch
        ? { from: e.source, to: e.target, branch }
        : { from: e.source, to: e.target };
    }),
  };
}

/** The first free `node_<n>` id. */
export function nextReactionId(nodes: { id: string }[]): string {
  const taken = new Set(nodes.map((n) => n.id));
  let n = 1;
  while (taken.has(`node_${n}`)) n++;
  return `node_${n}`;
}

/** A canvas edge. Out of a condition, `branch` is also the handle it leaves from. */
export function makeEdge(
  source: string,
  target: string,
  branch?: Branch,
): FlowEdge {
  return {
    id: edgeId({ from: source, to: target }),
    source,
    target,
    sourceHandle: branch ?? null,
  };
}

/**
 * Whether an edge from `source` to `target` keeps the graph within the
 * server's rules (docs/api.md, rules 2, 4 to 6, 8 and 9): no edge into the
 * trigger or into a node that already has one, one edge out of a trigger or
 * reaction, one per branch out of a condition, and no cycle.
 */
export function canConnect(
  source: string,
  target: string,
  branch: Branch | null | undefined,
  nodes: FlowNode[],
  edges: FlowEdge[],
): boolean {
  if (source === target || target === TRIGGER_ID) return false;
  const sourceNode = nodes.find((n) => n.id === source);
  if (!sourceNode || !nodes.some((n) => n.id === target)) return false;
  if (edges.some((e) => e.target === target)) return false;
  const outgoing = edges.filter((e) => e.source === source);
  if (sourceNode.type === 'condition') {
    if (branch !== 'then' && branch !== 'else') return false;
    if (outgoing.some((e) => e.sourceHandle === branch)) return false;
  } else if (outgoing.length > 0 || branch) {
    return false;
  }
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === source) return false;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges) if (e.source === id) stack.push(e.target);
  }
  return true;
}

/** The nodes before `nodeId` on its path from the trigger, trigger first. */
export function upstreamOf(
  nodeId: string,
  edges: { source: string; target: string }[],
): string[] {
  const path: string[] = [];
  const seen = new Set<string>([nodeId]);
  let current = nodeId;
  for (;;) {
    const parent = edges.find((e) => e.target === current)?.source;
    if (!parent || seen.has(parent)) break;
    seen.add(parent);
    path.unshift(parent);
    current = parent;
  }
  return path;
}

/** The catalogue entry of a trigger or reaction node, if it has one. */
export function catalogEntry(
  node: WorkflowNode,
  catalog: Catalog,
): CatalogNode | undefined {
  if (node.type === 'condition') return undefined;
  const service = catalog.services.find((s) => s.id === node.service);
  return node.type === 'trigger'
    ? service?.actions.find((a) => a.id === node.action)
    : service?.reactions.find((r) => r.id === node.reaction);
}

/** The keys a node publishes: its catalogue `outputs`, or `result` for a condition. */
export function outputsOf(
  node: WorkflowNode,
  catalog: Catalog,
): Record<string, OutputSchema> {
  if (node.type === 'condition') {
    return { result: { type: 'boolean' } };
  }
  return catalogEntry(node, catalog)?.outputs ?? {};
}

export interface Reference {
  /** `{{ node_1.messageId }}` */
  template: string;
  nodeId: string;
  key: string;
  description?: string;
}

/** Every value `nodeId` can reference: the outputs of the nodes before it. */
export function referencesFor(
  nodeId: string,
  nodes: { id: string; data: { node: WorkflowNode } }[],
  edges: { source: string; target: string }[],
  catalog: Catalog,
): Reference[] {
  return upstreamOf(nodeId, edges).flatMap((id) => {
    const node = nodes.find((n) => n.id === id)?.data.node;
    if (!node) return [];
    return Object.entries(outputsOf(node, catalog)).map(([key, output]) => ({
      template: `{{ ${id}.${key} }}`,
      nodeId: id,
      key,
      description: output.description,
    }));
  });
}

const TEMPLATE = /\{\{\s*([^}]*?)\s*\}\}/g;
const REFERENCE =
  /^([a-z][a-z0-9_]{0,31})\.([A-Za-z0-9_]+)(?:\.[A-Za-z0-9_]+)*$/;

/** Whether a param value counts as filled in. */
function isFilled(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * Checks a definition before it is sent, for the problems the user can fix
 * in the builder. The server checks again on save, and its answer wins.
 */
export function validateDefinition(
  definition: WorkflowDefinition,
  catalog: Catalog,
): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const { nodes, edges } = definition;
  const flowEdges = edges.map((e) => ({ source: e.from, target: e.to }));

  const hasTrigger = nodes.some((n) => n.type === 'trigger');
  if (!hasTrigger) {
    issues.push({ code: 'trigger_count' });
  }
  if (!nodes.some((n) => n.type === 'reaction')) {
    issues.push({ code: 'no_reaction' });
  }
  if (nodes.length > MAX_NODES) {
    issues.push({ code: 'too_many_nodes', params: { max: MAX_NODES } });
  }

  const reachable = new Set<string>();
  const stack = [TRIGGER_ID];
  while (stack.length) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const e of edges) if (e.from === id) stack.push(e.to);
  }

  const checkTemplates = (
    index: number,
    node: WorkflowNode,
    field: string,
    value: unknown,
  ) => {
    if (typeof value !== 'string') return;
    const upstream = upstreamOf(node.id, flowEdges);
    for (const [, inner] of value.matchAll(TEMPLATE)) {
      const match = REFERENCE.exec(inner ?? '');
      const path = `/nodes/${index}/${field}`;
      if (!match) {
        issues.push({
          code: 'invalid_template',
          nodeId: node.id,
          path,
          params: { template: inner },
        });
        continue;
      }
      const [, refId, key] = match;
      const refNode = nodes.find((n) => n.id === refId);
      if (!refNode || !upstream.includes(refId!)) {
        issues.push({
          code: 'reference_not_upstream',
          nodeId: node.id,
          path,
          params: { reference: inner },
        });
      } else if (!(key! in outputsOf(refNode, catalog))) {
        issues.push({
          code: 'unknown_reference',
          nodeId: node.id,
          path,
          params: {
            reference: inner,
            available: Object.keys(outputsOf(refNode, catalog)),
          },
        });
      }
    }
  };

  nodes.forEach((node, index) => {
    if (hasTrigger && node.type !== 'trigger' && !reachable.has(node.id)) {
      issues.push({
        code: 'unreachable_node',
        nodeId: node.id,
        path: `/nodes/${index}`,
      });
    }
    if (node.type === 'condition') {
      if (!isFilled(node.left)) {
        issues.push({
          code: 'required',
          nodeId: node.id,
          path: `/nodes/${index}/left`,
        });
      }
      const operator = catalog.conditionOperators.find(
        (o) => o.id === node.operator,
      );
      if (!operator) {
        issues.push({
          code: 'required',
          nodeId: node.id,
          path: `/nodes/${index}/operator`,
        });
      } else if (operator.operands === 2 && !isFilled(node.right)) {
        issues.push({
          code: 'missing_operand',
          nodeId: node.id,
          path: `/nodes/${index}/right`,
        });
      }
      if (!edges.some((e) => e.from === node.id)) {
        issues.push({
          code: 'condition_branches',
          nodeId: node.id,
          path: `/nodes/${index}`,
        });
      }
      checkTemplates(index, node, 'left', node.left);
      checkTemplates(index, node, 'right', node.right);
      return;
    }
    const entry = catalogEntry(node, catalog);
    if (!entry) {
      issues.push({
        code: node.type === 'trigger' ? 'missing_action' : 'missing_reaction',
        nodeId: node.id,
        path: `/nodes/${index}`,
      });
      return;
    }
    for (const key of entry.params.required ?? []) {
      if (!isFilled(node.params[key])) {
        issues.push({
          code: 'required',
          nodeId: node.id,
          path: `/nodes/${index}/params/${key}`,
        });
      }
    }
    for (const [key, value] of Object.entries(node.params)) {
      checkTemplates(index, node, `params/${key}`, value);
    }
  });

  return issues;
}

/**
 * Gives every issue the id of its node, from `nodeId` or from the index in
 * its `path` (`/nodes/3/params/content`), as the server may send either.
 */
export function withNodeIds(
  issues: WorkflowIssue[],
  definition: WorkflowDefinition,
): WorkflowIssue[] {
  return issues.map((issue) => {
    if (issue.nodeId) return issue;
    const index = /^\/nodes\/(\d+)/.exec(issue.path ?? '')?.[1];
    const node =
      index === undefined ? undefined : definition.nodes[Number(index)];
    return node ? { ...issue, nodeId: node.id } : issue;
  });
}

/** The field an issue is about: `content` for `/nodes/3/params/content`, `left` for `/nodes/2/left`. */
export function issueField(issue: WorkflowIssue): string | undefined {
  return /^\/nodes\/\d+\/(?:params\/)?([^/]+)/.exec(issue.path ?? '')?.[1];
}

/** Whether a new edge can leave `nodeId` (on `branch`, for a condition). */
export function hasFreeOutput(
  nodeId: string,
  branch: Branch | undefined,
  nodes: FlowNode[],
  edges: FlowEdge[],
): boolean {
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) return false;
  const outgoing = edges.filter((e) => e.source === nodeId);
  if (node.type === 'condition') {
    return !!branch && !outgoing.some((e) => e.sourceHandle === branch);
  }
  return !branch && outgoing.length === 0;
}

/**
 * Edges to add after deleting nodes, so that removing a reaction from the
 * middle of a chain keeps the chain linked: `a → x → b` becomes `a → b`.
 *
 * @param deletedNodes The nodes being deleted.
 * @param deletedEdges Every edge deleted with them.
 */
export function bridgeEdges(
  deletedNodes: { id: string; type?: string }[],
  deletedEdges: FlowEdge[],
): FlowEdge[] {
  const deleted = new Set(deletedNodes.map((n) => n.id));
  return deletedNodes.flatMap((node) => {
    if (node.type !== 'reaction') return [];
    const into = deletedEdges.find((e) => e.target === node.id);
    const out = deletedEdges.find((e) => e.source === node.id);
    if (!into || !out || deleted.has(into.source) || deleted.has(out.target)) {
      return [];
    }
    return [
      makeEdge(
        into.source,
        out.target,
        (into.sourceHandle as Branch | null) ?? undefined,
      ),
    ];
  });
}

/**
 * Swaps a reaction with the reaction right before it, keeping the rest of
 * the chain: `p → a → x → b` becomes `p → x → a → b`. The two nodes also
 * swap places on the canvas.
 *
 * @returns The new nodes and edges, or null when the node before isn't a reaction.
 */
export function moveEarlier(
  nodeId: string,
  nodes: FlowNode[],
  edges: FlowEdge[],
): { nodes: FlowNode[]; edges: FlowEdge[] } | null {
  const intoNode = edges.find((e) => e.target === nodeId);
  const node = nodes.find((n) => n.id === nodeId);
  const before = nodes.find((n) => n.id === intoNode?.source);
  if (!intoNode || node?.type !== 'reaction' || before?.type !== 'reaction') {
    return null;
  }
  const intoBefore = edges.find((e) => e.target === before.id);
  const out = edges.find((e) => e.source === nodeId);
  const changed = new Set([intoNode, intoBefore, out]);
  return {
    nodes: nodes.map((n) =>
      n.id === nodeId
        ? { ...n, position: before.position }
        : n.id === before.id
          ? { ...n, position: node.position }
          : n,
    ),
    edges: [
      ...edges.filter((e) => !changed.has(e)),
      ...(intoBefore
        ? [
            makeEdge(
              intoBefore.source,
              nodeId,
              (intoBefore.sourceHandle as Branch | null) ?? undefined,
            ),
          ]
        : []),
      makeEdge(nodeId, before.id),
      ...(out ? [makeEdge(before.id, out.target)] : []),
    ],
  };
}

/** A canvas position near `wanted` that no node takes yet, going down a row at a time. */
export function freeSpot(
  wanted: { x: number; y: number },
  nodes: FlowNode[],
): { x: number; y: number } {
  const spot = { ...wanted };
  const taken = (y: number) =>
    nodes.some(
      (n) =>
        Math.abs(n.position.x - spot.x) < COLUMN / 2 &&
        Math.abs(n.position.y - y) < ROW / 2,
    );
  while (taken(spot.y)) spot.y += ROW;
  return spot;
}

/**
 * What a new node is. A trigger or reaction is one Action or REAction of a
 * service, chosen once: a node never changes what it is, the user replaces it.
 */
export type NodeChoice =
  | { kind: 'trigger'; service: string; action: string }
  | { kind: 'reaction'; service: string; reaction: string }
  | { kind: 'condition' };

/** One entry of the node picker: a choice, with what the user reads and searches. */
export interface NodeChoiceEntry {
  /** Unique among the entries, such as `reaction:discord:send_message`. */
  key: string;
  choice: NodeChoice;
  name: string;
  description: string;
  service?: ServiceDefinition;
}

/**
 * Every node the user can add, triggers first, then reactions, then the
 * condition, each in catalogue order.
 *
 * @param allow Which kinds may be added: a workflow has one trigger and at
 *   most one condition, and a node hung after another can't be a trigger.
 */
export function nodeChoices(
  catalog: Catalog,
  allow: { trigger: boolean; condition: boolean },
  conditionName: string,
  conditionDescription: string,
): NodeChoiceEntry[] {
  const triggers = allow.trigger
    ? catalog.services.flatMap((service) =>
        service.actions.map((action) => ({
          key: `trigger:${service.id}:${action.id}`,
          choice: {
            kind: 'trigger' as const,
            service: service.id,
            action: action.id,
          },
          name: action.name,
          description: action.description,
          service,
        })),
      )
    : [];
  const reactions = catalog.services.flatMap((service) =>
    service.reactions.map((reaction) => ({
      key: `reaction:${service.id}:${reaction.id}`,
      choice: {
        kind: 'reaction' as const,
        service: service.id,
        reaction: reaction.id,
      },
      name: reaction.name,
      description: reaction.description,
      service,
    })),
  );
  const condition = allow.condition
    ? [
        {
          key: 'condition',
          choice: { kind: 'condition' as const },
          name: conditionName,
          description: conditionDescription,
        },
      ]
    : [];
  return [...triggers, ...reactions, ...condition];
}

/** Lower case, without accents: `Éte` and `ete` compare equal. */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/**
 * Whether `text` matches what the user typed: every word of `query` appears
 * in it, in any order, ignoring case and accents. `discord send` matches
 * `Discord Send a message`; an empty query matches everything.
 */
export function matchesQuery(text: string, query: string): boolean {
  const haystack = fold(text);
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/**
 * A new node for `choice`, with nothing filled in yet. The trigger and the
 * condition take their fixed ids (the server requires `trigger`), a reaction
 * the first free `node_<n>`.
 *
 * @param nodes The nodes already there.
 * @param operator The test a new condition starts with.
 */
export function createNode(
  choice: NodeChoice,
  nodes: { id: string }[],
  operator: string,
): WorkflowNode {
  switch (choice.kind) {
    case 'trigger':
      return {
        id: TRIGGER_ID,
        type: 'trigger',
        service: choice.service,
        action: choice.action,
        params: {},
      };
    case 'reaction':
      return {
        id: nextReactionId(nodes),
        type: 'reaction',
        service: choice.service,
        reaction: choice.reaction,
        params: {},
      };
    case 'condition':
      return {
        id: CONDITION_ID,
        type: 'condition',
        left: '',
        operator,
        right: '',
      };
  }
}
