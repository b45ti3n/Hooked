import {
  findTemplates,
  hasStrayBraces,
  hasTemplate,
  type Reference,
} from '@app/templating';
import { Ajv, type ErrorObject, type Format, type ValidateFunction } from 'ajv';
import { fullFormats } from 'ajv-formats/dist/formats.js';
import type { FieldError } from '../../common/errors/api-error.js';
import {
  toFieldErrors,
  toPointer,
} from '../../common/pipes/schema-validation.pipe.js';
import type {
  ActionDefinition,
  Catalog,
  ConditionOperator,
  ReactionDefinition,
} from '../catalog/catalog.types.js';
import {
  definitionSchema,
  type WorkflowDefinition,
  type WorkflowEdge,
  type WorkflowNode,
} from '@app/engine';

/** A safety limit, not a structural one (docs/api.md, section 8). */
export const MAX_NODES = 50;

const NODE_ID = /^[a-z][a-z0-9_]{0,31}$/;

export type DefinitionCheck =
  | { valid: true; definition: WorkflowDefinition }
  | { valid: false; errors: FieldError[] };

/**
 * Builds the check `POST`, `PUT` and `/validate` run on a workflow definition: its shape
 * first, then, once the shape is right, the rules of docs/api.md (section 8). Every broken
 * rule gives one error; a rule that depends on a broken one is skipped, so one mistake
 * doesn't show up as a cascade of others.
 */
export function createDefinitionValidator(
  catalog: Catalog,
): (input: unknown) => DefinitionCheck {
  const index = indexCatalog(catalog);
  return (input) => {
    const shape = definitionSchema.safeParse(input);
    if (!shape.success) {
      const issues = shape.error.issues.map(discriminatorAsValue);
      return {
        valid: false,
        errors: toFieldErrors(issues, input).map((error) =>
          withNodeId(error, input),
        ),
      };
    }
    const errors = new RuleCheck(shape.data, index).run();
    return errors.length > 0
      ? { valid: false, errors }
      : { valid: true, definition: shape.data };
  };
}

interface CatalogEntry {
  outputs: string[];
  validateParams: ValidateFunction;
}

interface CatalogIndex {
  services: Map<
    string,
    { actions: Map<string, CatalogEntry>; reactions: Map<string, CatalogEntry> }
  >;
  operators: Map<string, ConditionOperator>;
}

/** Compiles every params schema once, when the app starts. */
function indexCatalog(catalog: Catalog): CatalogIndex {
  const ajv = createAjv();
  const entry = (
    definition: ActionDefinition | ReactionDefinition,
  ): [string, CatalogEntry] => [
    definition.id,
    {
      outputs: Object.keys(definition.outputs),
      validateParams: ajv.compile(definition.params),
    },
  ];
  return {
    services: new Map(
      catalog.services.map((service) => [
        service.id,
        {
          actions: new Map(service.actions.map(entry)),
          reactions: new Map(service.reactions.map(entry)),
        },
      ]),
    ),
    operators: new Map(
      catalog.conditionOperators.map((operator) => [operator.id, operator]),
    ),
  };
}

/**
 * Catalogue schemas carry annotations for the builder (`x-multiline`), hence the lenient
 * `strictSchema`. A string that holds a template is only known at run time, so it passes
 * every `format`: its type and its references are still checked.
 */
function createAjv(): Ajv {
  const ajv = new Ajv({ allErrors: true, strictSchema: false });
  for (const [name, format] of Object.entries(fullFormats)) {
    ajv.addFormat(name, acceptTemplates(format));
  }
  return ajv;
}

function acceptTemplates(format: Format): Format {
  const wrap = (check: RegExp | ((value: string) => boolean)) => {
    const test =
      check instanceof RegExp
        ? (value: string) => check.test(value)
        : (value: string) => check(value);
    return (value: string) => hasTemplate(value) || test(value);
  };
  if (format instanceof RegExp || typeof format === 'function') {
    return wrap(format as RegExp | ((value: string) => boolean));
  }
  if (
    typeof format === 'object' &&
    format.type !== 'number' &&
    !format.async &&
    typeof format.validate !== 'string'
  ) {
    return {
      ...format,
      validate: wrap(format.validate as RegExp | ((value: string) => boolean)),
    } as Format;
  }
  return format;
}

type ShapeIssue = Parameters<typeof toFieldErrors>[0][number];

/** A node with no or an unknown `type`: says which types exist. */
function discriminatorAsValue(issue: ShapeIssue): ShapeIssue {
  const union = issue as ShapeIssue & { code?: string; options?: unknown[] };
  if (union.code !== 'invalid_union' || !union.options) return issue;
  return {
    ...issue,
    code: 'invalid_value',
    values: union.options,
  } as ShapeIssue;
}

function withNodeId(error: FieldError, input: unknown): FieldError {
  const match = /^\/nodes\/(\d+)(?:\/|$)/.exec(error.path);
  if (!match) return error;
  const nodes = (input as { nodes?: unknown }).nodes;
  const node = Array.isArray(nodes)
    ? (nodes[Number(match[1])] as unknown)
    : undefined;
  const id =
    typeof node === 'object' && node !== null
      ? (node as { id?: unknown }).id
      : undefined;
  if (typeof id !== 'string') return error;
  const { path, ...rest } = error;
  return { path, nodeId: id, ...rest };
}

/** Rule numbers refer to the table of docs/api.md, section 8. */
class RuleCheck {
  private readonly errors: FieldError[] = [];
  /** First node with each id. */
  private readonly indexById = new Map<string, number>();
  /** Edges between two known, distinct nodes, with their position in `edges`. */
  private readonly links: {
    edge: WorkflowEdge;
    at: number;
    from: number;
    to: number;
  }[] = [];

  constructor(
    private readonly definition: WorkflowDefinition,
    private readonly catalog: CatalogIndex,
  ) {}

  private get nodes(): WorkflowNode[] {
    return this.definition.nodes;
  }

  run(): FieldError[] {
    if (this.nodes.length > MAX_NODES) {
      return [
        { path: '/nodes', code: 'too_many_nodes', params: { max: MAX_NODES } },
      ];
    }

    const uniqueIds = this.checkNodeIds();
    const triggers = this.checkTrigger();
    this.checkHasReaction();
    this.checkEdges();
    this.checkParents();
    this.checkChildren();
    this.checkConditionCount();
    if (triggers.length === 1 && uniqueIds) this.checkReachable(triggers[0]);
    const graphIsValid = this.errors.length === 0;

    this.nodes.forEach((node, i) => {
      if (node.type === 'condition') this.checkOperator(node, i);
      else this.checkCatalogEntry(node, i);
      this.checkTemplates(node, i, graphIsValid);
    });
    return this.errors;
  }

  private report(
    path: string,
    code: string,
    params?: Record<string, unknown>,
    nodeIndex?: number,
  ): void {
    this.errors.push({
      path,
      ...(nodeIndex === undefined ? {} : { nodeId: this.nodes[nodeIndex].id }),
      code,
      ...(params ? { params } : {}),
    });
  }

  private reportNode(
    i: number,
    keys: readonly PropertyKey[],
    code: string,
    params?: Record<string, unknown>,
  ): void {
    this.report(toPointer(['nodes', i, ...keys]), code, params, i);
  }

  /** Rule 1. Returns whether every id is unique. */
  private checkNodeIds(): boolean {
    let unique = true;
    this.nodes.forEach((node, i) => {
      if (this.indexById.has(node.id)) {
        unique = false;
        this.reportNode(i, ['id'], 'duplicate_node_id');
        return;
      }
      this.indexById.set(node.id, i);
      if (!NODE_ID.test(node.id)) {
        this.reportNode(i, ['id'], 'invalid_node_id', {
          pattern: NODE_ID.source,
        });
      }
    });
    return unique;
  }

  /** Rule 2. Returns the index of every trigger node. */
  private checkTrigger(): number[] {
    const triggers = this.nodes.flatMap((node, i) =>
      node.type === 'trigger' ? [i] : [],
    );
    if (triggers.length !== 1) {
      this.report('/nodes', 'trigger_count', { count: triggers.length });
    } else if (this.nodes[triggers[0]].id !== 'trigger') {
      this.reportNode(triggers[0], ['id'], 'invalid_node_id', {
        expected: 'trigger',
      });
    }
    const triggerIds = new Set(triggers.map((i) => this.nodes[i].id));
    this.definition.edges.forEach((edge, at) => {
      if (triggerIds.has(edge.to)) {
        this.report(toPointer(['edges', at, 'to']), 'edge_into_trigger');
      }
    });
    return triggers;
  }

  /** Rule 3. */
  private checkHasReaction(): void {
    if (!this.nodes.some((node) => node.type === 'reaction')) {
      this.report('/nodes', 'no_reaction');
    }
  }

  /** Rule 4. Keeps the edges the other rules can follow. */
  private checkEdges(): void {
    this.definition.edges.forEach((edge, at) => {
      const from = this.indexById.get(edge.from);
      const to = this.indexById.get(edge.to);
      if (from === undefined) {
        this.report(toPointer(['edges', at, 'from']), 'unknown_node', {
          nodeId: edge.from,
        });
      }
      if (to === undefined) {
        this.report(toPointer(['edges', at, 'to']), 'unknown_node', {
          nodeId: edge.to,
        });
      }
      if (edge.from === edge.to) {
        this.report(toPointer(['edges', at]), 'self_edge');
      } else if (from !== undefined && to !== undefined) {
        this.links.push({ edge, at, from, to });
      }
    });
  }

  /** Rule 5. A node without a parent is reported by rule 9. */
  private checkParents(): void {
    this.nodes.forEach((node, i) => {
      if (node.type === 'trigger') return;
      const parents = this.links.filter((link) => link.to === i).length;
      if (parents > 1)
        this.reportNode(i, [], 'multiple_parents', { count: parents });
    });
  }

  /** Rules 6 and 8. */
  private checkChildren(): void {
    this.nodes.forEach((node, i) => {
      const outgoing = this.links.filter((link) => link.from === i);
      if (node.type !== 'condition') {
        if (outgoing.length > 1) {
          this.reportNode(i, [], 'multiple_children', {
            count: outgoing.length,
          });
        }
        for (const { edge, at } of outgoing) {
          if (edge.branch !== undefined) {
            this.report(
              toPointer(['edges', at, 'branch']),
              'unexpected_branch',
            );
          }
        }
        return;
      }
      const branches = outgoing.map(({ edge }) => edge.branch);
      const valid =
        outgoing.length >= 1 &&
        outgoing.length <= 2 &&
        branches.every((branch) => branch !== undefined) &&
        new Set(branches).size === branches.length;
      if (!valid) {
        this.reportNode(i, [], 'condition_branches', {
          branches: branches.map((branch) => branch ?? null),
        });
      }
    });
  }

  /** Rule 7. */
  private checkConditionCount(): void {
    const count = this.nodes.filter((node) => node.type === 'condition').length;
    if (count > 1) this.report('/nodes', 'condition_count', { max: 1, count });
  }

  /** Rule 9 (and the parentless half of rule 5). */
  private checkReachable(trigger: number): void {
    const reached = new Set([trigger]);
    const queue = [trigger];
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      for (const link of this.links) {
        if (link.from === i && !reached.has(link.to)) {
          reached.add(link.to);
          queue.push(link.to);
        }
      }
    }
    this.nodes.forEach((_, i) => {
      if (!reached.has(i)) this.reportNode(i, [], 'unreachable_node');
    });
  }

  /** Rules 10 and 11. */
  private checkCatalogEntry(
    node: Exclude<WorkflowNode, { type: 'condition' }>,
    i: number,
  ): void {
    const service = this.catalog.services.get(node.service);
    if (!service) {
      this.reportNode(i, ['service'], 'unknown_service', {
        service: node.service,
      });
      return;
    }
    const [field, id, entry] =
      node.type === 'trigger'
        ? (['action', node.action, service.actions.get(node.action)] as const)
        : ([
            'reaction',
            node.reaction,
            service.reactions.get(node.reaction),
          ] as const);
    if (!entry) {
      this.reportNode(i, [field], `unknown_${field}`, {
        service: node.service,
        [field]: id,
      });
      return;
    }
    if (!entry.validateParams(node.params)) {
      for (const error of entry.validateParams.errors ?? []) {
        this.reportNode(i, paramsPath(error), 'invalid_params', {
          keyword: error.keyword,
          message: error.message,
          ...error.params,
        });
      }
    }
  }

  /** Rule 12. */
  private checkOperator(
    node: Extract<WorkflowNode, { type: 'condition' }>,
    i: number,
  ): void {
    const operator = this.catalog.operators.get(node.operator);
    if (!operator) {
      this.reportNode(i, ['operator'], 'unknown_operator', {
        operator: node.operator,
      });
    } else if (operator.operands === 2 && node.right === undefined) {
      this.reportNode(i, ['right'], 'missing_operand', {
        operator: operator.id,
      });
    }
  }

  /**
   * Rule 13, and the template syntax. References are only followed through a valid graph:
   * "upstream" means nothing in a broken one.
   */
  private checkTemplates(
    node: WorkflowNode,
    i: number,
    graphIsValid: boolean,
  ): void {
    const upstream = graphIsValid ? this.ancestors(i) : undefined;
    const values: [unknown, PropertyKey[]][] =
      node.type === 'condition'
        ? [
            [node.left, ['left']],
            [node.right, ['right']],
          ]
        : [[node.params, ['params']]];

    for (const [root, rootKeys] of values) {
      for (const [text, keys] of stringsIn(root, rootKeys)) {
        if (hasStrayBraces(text)) {
          this.reportNode(i, keys, 'invalid_template', { template: text });
        }
        for (const { template, reference } of findTemplates(text)) {
          if (!reference) {
            this.reportNode(i, keys, 'invalid_template', { template });
          } else if (upstream) {
            this.checkReference(i, keys, reference, upstream);
          }
        }
      }
    }
  }

  private checkReference(
    i: number,
    keys: PropertyKey[],
    { text: reference, nodeId, path: [key] }: Reference,
    upstream: Set<number>,
  ): void {
    const target = this.indexById.get(nodeId);
    if (target === undefined) {
      this.reportNode(i, keys, 'unknown_reference', { reference });
      return;
    }
    if (!upstream.has(target)) {
      this.reportNode(i, keys, 'reference_not_upstream', { reference });
      return;
    }
    const available = this.outputsOf(this.nodes[target]);
    if (available && !available.includes(key)) {
      this.reportNode(i, keys, 'unknown_reference', { reference, available });
    }
  }

  /** The nodes before node `i` on its path from the trigger. Needs a valid graph. */
  private ancestors(i: number): Set<number> {
    const found = new Set<number>();
    for (
      let parent = this.links.find((link) => link.to === i)?.from;
      parent !== undefined && !found.has(parent);
      parent = this.links.find((link) => link.to === parent)?.from
    ) {
      found.add(parent);
    }
    return found;
  }

  /** What a node publishes. `undefined` when its catalogue entry is unknown (rule 10). */
  private outputsOf(node: WorkflowNode): string[] | undefined {
    if (node.type === 'condition') return ['result'];
    const service = this.catalog.services.get(node.service);
    return node.type === 'trigger'
      ? service?.actions.get(node.action)?.outputs
      : service?.reactions.get(node.reaction)?.outputs;
  }
}

/** Where in `params` an ajv error is: a missing property points to that property. */
function paramsPath(error: ErrorObject): PropertyKey[] {
  const keys = error.instancePath
    .split('/')
    .slice(1)
    .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (error.keyword === 'required') {
    keys.push((error.params as { missingProperty: string }).missingProperty);
  }
  return ['params', ...keys];
}

/** Every string in `value`, with the keys that lead to it. */
function* stringsIn(
  value: unknown,
  keys: PropertyKey[],
): Generator<[string, PropertyKey[]]> {
  if (typeof value === 'string') {
    yield [value, keys];
  } else if (Array.isArray(value)) {
    for (const [i, item] of value.entries())
      yield* stringsIn(item, [...keys, i]);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      yield* stringsIn(item, [...keys, key]);
    }
  }
}
