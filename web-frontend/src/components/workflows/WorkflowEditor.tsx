import {
  Link,
  useBlocker,
  useNavigate,
  useRouter,
} from '@tanstack/react-router';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button as AriaButton,
  Input,
  Label,
  TextField as AriaTextField,
} from 'react-aria-components';
import type { Catalog } from '../../services';
import {
  WorkflowsError,
  workflowsErrorCode,
  type Branch,
  type WorkflowDetail,
  type WorkflowIssue,
  type WorkflowNode,
  type WorkflowsApi,
} from '../../workflows';
import {
  bridgeEdges,
  canConnect,
  catalogEntry,
  COLUMN,
  CONDITION_ID,
  emptyDefinition,
  freeSpot,
  hasFreeOutput,
  makeEdge,
  MAX_NODES,
  moveEarlier,
  nextReactionId,
  referencesFor,
  ROW,
  toDefinition,
  toFlow,
  TRIGGER_ID,
  validateDefinition,
  withNodeIds,
  type FlowEdge,
  type FlowNode,
} from '../../workflows/graph';
import {
  useIssueMessage,
  useWorkflowsErrorMessage,
} from '../../workflows/useWorkflowMessages';
import { FormAlert } from '../FormAlert';
import { Button } from '../ui/Button';
import { FieldErrorMessage } from '../ui/FieldErrorMessage';
import { ArrowLeftIcon, PlusIcon } from '../ui/icons';
import { ConfirmBody, DialogTrigger, Modal } from '../ui/Modal';
import { Switch } from '../ui/Switch';
import { toastQueue } from '../ui/toastQueue';
import {
  EditorContext,
  type CaughtLink,
  type EditorContextValue,
} from './editorContext';
import { edgeTypes, nodeTypes } from './nodeTypes';
import { NodeInspector } from './NodeInspector';
import { RunSwell } from './RunSwell';

const MAX_NAME = 100;

const defaultEdgeOptions = {
  type: 'line',
} as const;

/** A button of the canvas toolbar, styled for the dark canvas. */
function ToolbarButton(props: ComponentProps<typeof AriaButton>) {
  return (
    <AriaButton
      {...props}
      className="inline-flex min-h-11 cursor-default items-center gap-2 rounded-full border border-flow-border bg-flow-node px-4 py-1.5 text-sm font-bold text-flow-text transition-colors outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-focus data-[hovered]:border-flow-muted/60 data-[hovered]:bg-flow-node-hover"
    />
  );
}

export interface WorkflowEditorProps {
  catalog: Catalog;
  api: WorkflowsApi;
  /** The saved workflow, or undefined for a new one. */
  workflow?: WorkflowDetail;
}

/** The builder: a canvas of linked nodes, and the settings of the selected one. */
export function WorkflowEditor(props: WorkflowEditorProps) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  );
}

/** Canvas nodes and edges of a workflow; a new one starts with its trigger selected. */
function initialFlow(workflow?: WorkflowDetail) {
  const flow = toFlow(workflow?.definition ?? emptyDefinition());
  if (!workflow) {
    flow.nodes = flow.nodes.map((n) => ({
      ...n,
      selected: n.id === TRIGGER_ID,
    }));
  }
  return flow;
}

function Editor({ catalog, api, workflow }: WorkflowEditorProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const { deleteElements } = useReactFlow<FlowNode, FlowEdge>();
  const issueMessage = useIssueMessage();
  const serviceName = (id: string) =>
    catalog.services.find((s) => s.id === id)?.name ?? id;
  const errorMessage = useWorkflowsErrorMessage(serviceName);

  const initial = useMemo(() => initialFlow(workflow), [workflow]);
  const [nodes, setNodes, onNodesChangeBase] = useNodesState<FlowNode>(
    initial.nodes,
  );
  const [edges, setEdges, onEdgesChangeBase] = useEdgesState<FlowEdge>(
    initial.edges,
  );
  const [name, setName] = useState(workflow?.name ?? '');
  const [version, setVersion] = useState(workflow?.version);
  const [enabled, setEnabled] = useState(workflow?.enabled ?? false);
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const [serverIssues, setServerIssues] = useState<WorkflowIssue[] | null>(
    null,
  );
  const [alert, setAlert] = useState<{
    message: string;
    conflict?: boolean;
  } | null>(null);

  const [caught, setCaught] = useState<CaughtLink | null>(null);
  const catchLink = useCallback(({ id, target }: FlowEdge) => {
    setCaught((last) => ({
      edgeId: id,
      nodeId: target,
      count: (last?.count ?? 0) + 1,
    }));
  }, []);

  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirtyState(value);
  }, []);
  /** Something about the definition changed: the server's last answer no longer applies. */
  const edited = useCallback(() => {
    setDirty(true);
    setServerIssues(null);
  }, [setDirty]);

  useBlocker({
    shouldBlockFn: () =>
      dirtyRef.current && !window.confirm(t('workflows.editor.leave')),
    enableBeforeUnload: () => dirtyRef.current,
  });

  // ---- Derived state -------------------------------------------------------

  const definition = useMemo(() => toDefinition(nodes, edges), [nodes, edges]);
  const nameIssue = !name.trim()
    ? t('workflows.editor.nameRequired')
    : name.trim().length > MAX_NAME
      ? t('workflows.editor.nameTooLong', { max: MAX_NAME })
      : null;
  const issues = useMemo(
    () =>
      withNodeIds(
        serverIssues ?? validateDefinition(definition, catalog),
        definition,
      ),
    [serverIssues, definition, catalog],
  );
  const issueCount = issues.length + (nameIssue ? 1 : 0);
  const issueCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!showIssues) return counts;
    for (const issue of issues) {
      if (issue.nodeId)
        counts.set(issue.nodeId, (counts.get(issue.nodeId) ?? 0) + 1);
    }
    return counts;
  }, [issues, showIssues]);
  const readyIds = useMemo(() => {
    const incomplete = new Set(issues.map((i) => i.nodeId));
    return new Set(nodes.map((n) => n.id).filter((id) => !incomplete.has(id)));
  }, [issues, nodes]);
  const selected = nodes.find((n) => n.selected);
  const hasCondition = nodes.some((n) => n.type === 'condition');

  const nodeLabel = useCallback(
    (nodeId: string) => {
      const node = nodes.find((n) => n.id === nodeId)?.data.node;
      if (!node) return nodeId;
      if (node.type === 'condition')
        return `${t('workflows.node.condition')} (${nodeId})`;
      const entry = catalogEntry(node, catalog);
      return `${entry?.name ?? t(`workflows.node.${node.type}`)} (${nodeId})`;
    },
    [nodes, catalog, t],
  );

  // ---- Graph changes -------------------------------------------------------

  const onNodesChange = useCallback(
    (changes: NodeChange<FlowNode>[]) => {
      onNodesChangeBase(changes);
      if (changes.some((c) => c.type === 'position' && !c.dragging))
        setDirty(true);
      if (
        changes.some(
          (c) =>
            c.type === 'add' || c.type === 'remove' || c.type === 'replace',
        )
      ) {
        edited();
      }
    },
    [onNodesChangeBase, setDirty, edited],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange<FlowEdge>[]) => {
      onEdgesChangeBase(changes);
      if (changes.some((c) => c.type !== 'select')) edited();
    },
    [onEdgesChangeBase, edited],
  );

  const isValidConnection = useCallback(
    (connection: Connection | Edge) =>
      canConnect(
        connection.source,
        connection.target,
        connection.sourceHandle as Branch | null,
        nodes,
        edges,
      ),
    [nodes, edges],
  );
  const onConnect = useCallback(
    (connection: Connection) => {
      const branch = (connection.sourceHandle as Branch | null) ?? undefined;
      const edge = makeEdge(connection.source, connection.target, branch);
      setEdges((current) =>
        canConnect(connection.source, connection.target, branch, nodes, current)
          ? [...current, edge]
          : current,
      );
      catchLink(edge);
      edited();
    },
    [nodes, setEdges, catchLink, edited],
  );
  const onDelete = useCallback(
    ({
      nodes: deletedNodes,
      edges: deletedEdges,
    }: {
      nodes: FlowNode[];
      edges: FlowEdge[];
    }) => {
      const bridges = bridgeEdges(deletedNodes, deletedEdges);
      if (bridges.length) setEdges((current) => [...current, ...bridges]);
    },
    [setEdges],
  );

  const updateNode = (node: WorkflowNode) => {
    setNodes((current) =>
      current.map((n) => (n.id === node.id ? { ...n, data: { node } } : n)),
    );
    edited();
  };

  const canAppend = useCallback(
    (nodeId: string, branch?: Branch) =>
      nodes.length < MAX_NODES && hasFreeOutput(nodeId, branch, nodes, edges),
    [nodes, edges],
  );

  /** Adds a node, after `afterId` when given, and selects it. */
  const addNode = useCallback(
    (type: 'reaction' | 'condition', afterId?: string, branch?: Branch) => {
      if (nodes.length >= MAX_NODES) return;
      const id = type === 'condition' ? CONDITION_ID : nextReactionId(nodes);
      const after = nodes.find((n) => n.id === afterId);
      const rightmost = nodes.reduce(
        (max, n) => Math.max(max, n.position.x),
        0,
      );
      const wanted = after
        ? {
            x: after.position.x + COLUMN,
            y: after.position.y + (branch === 'else' ? ROW : 0),
          }
        : { x: rightmost + COLUMN, y: 0 };
      const node: WorkflowNode =
        type === 'condition'
          ? {
              id,
              type,
              left: '',
              operator: catalog.conditionOperators[0]?.id ?? '',
              right: '',
            }
          : { id, type, service: '', reaction: '', params: {} };
      setNodes((current) => [
        ...current.map((n) => ({ ...n, selected: false })),
        {
          id,
          type,
          position: freeSpot(wanted, current),
          data: { node },
          selected: true,
        },
      ]);
      if (after) {
        const edge = makeEdge(after.id, id, branch);
        setEdges((current) => [...current, edge]);
        catchLink(edge);
      }
      edited();
    },
    [nodes, catalog, setNodes, setEdges, catchLink, edited],
  );

  const append = useCallback(
    (nodeId: string, branch?: Branch) => addNode('reaction', nodeId, branch),
    [addNode],
  );

  /** Toolbar: after the selected node when it has a free output, else on its own. */
  const addFromToolbar = (type: 'reaction' | 'condition') => {
    const after =
      selected &&
      selected.type !== 'condition' &&
      hasFreeOutput(selected.id, undefined, nodes, edges)
        ? selected.id
        : undefined;
    addNode(type, after);
  };

  const move = (nodeId: string) => {
    const moved = moveEarlier(nodeId, nodes, edges);
    if (!moved) return;
    setNodes(moved.nodes);
    setEdges(moved.edges);
    edited();
  };

  const context = useMemo<EditorContextValue>(
    () => ({ caught, catalog, issueCounts, readyIds, canAppend, append }),
    [caught, catalog, issueCounts, readyIds, canAppend, append],
  );

  // ---- Saving --------------------------------------------------------------

  const save = async () => {
    setAlert(null);
    if (issueCount > 0) {
      setShowIssues(true);
      const first = issues.find((i) => i.nodeId)?.nodeId;
      if (first)
        setNodes((current) =>
          current.map((n) => ({ ...n, selected: n.id === first })),
        );
      setAlert({
        message: t('workflows.editor.fixFirst', { count: issueCount }),
      });
      return;
    }
    setSaving(true);
    try {
      const saved =
        workflow && version !== undefined
          ? await api.replace(workflow.id, {
              name: name.trim(),
              version,
              definition,
            })
          : await api.create(name.trim(), definition);
      setVersion(saved.version);
      setDirty(false);
      setShowIssues(false);
      toastQueue.add(
        {
          title: workflow
            ? t('workflows.editor.saved')
            : t('workflows.editor.created'),
          tone: 'success',
        },
        { timeout: 4000 },
      );
      if (!workflow) {
        void navigate({
          to: '/workflows/$workflowId',
          params: { workflowId: saved.id },
          replace: true,
        });
      }
    } catch (error) {
      const code = workflowsErrorCode(error);
      if (code === 'workflow_invalid' && error instanceof WorkflowsError) {
        setServerIssues(error.issues);
        setShowIssues(true);
      }
      setAlert({
        message: errorMessage(error),
        conflict: code === 'version_conflict',
      });
    } finally {
      setSaving(false);
    }
  };

  const reload = async () => {
    setDirty(false);
    setAlert(null);
    await router.invalidate();
  };

  const toggleEnabled = async (next: boolean) => {
    if (!workflow) return;
    setAlert(null);
    setEnabled(next);
    try {
      await api.setEnabled(workflow.id, next);
    } catch (error) {
      setEnabled(!next);
      setAlert({ message: errorMessage(error) });
    }
  };

  const remove = async () => {
    if (!workflow) return;
    try {
      await api.remove(workflow.id);
      setDirty(false);
      void navigate({ to: '/workflows' });
    } catch (error) {
      setAlert({ message: errorMessage(error) });
    }
  };

  // ---- Layout --------------------------------------------------------------

  const globalIssues = showIssues ? issues.filter((i) => !i.nodeId) : [];
  const displayName = name.trim() || t('workflows.untitled');

  return (
    <EditorContext.Provider value={context}>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 md:px-6">
        <Link
          to="/workflows"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-control pr-2 text-sm font-semibold text-on-canvas-muted outline-none hover:text-on-canvas focus-visible:outline-3 focus-visible:outline-focus"
        >
          <ArrowLeftIcon />
          {t('workflows.editor.back')}
        </Link>
        <AriaTextField
          value={name}
          onChange={(value) => {
            setName(value);
            setDirty(true);
          }}
          isInvalid={showIssues && !!nameIssue}
          validationBehavior="aria"
          className="flex min-w-48 flex-1 flex-col"
        >
          <Label className="sr-only">{t('workflows.editor.name')}</Label>
          <Input
            placeholder={t('workflows.editor.namePlaceholder')}
            maxLength={MAX_NAME + 20}
            className="min-h-11 w-full rounded-control border border-transparent bg-transparent px-2 py-1 text-xl font-extrabold text-on-canvas outline-none placeholder:text-on-canvas-muted hover:border-border data-[focused]:border-accent data-[invalid]:border-danger"
          />
          <FieldErrorMessage>{nameIssue}</FieldErrorMessage>
        </AriaTextField>

        <div className="flex flex-wrap items-center gap-3">
          {dirty && (
            <output className="text-sm text-on-canvas-muted">
              {t('workflows.editor.unsaved')}
            </output>
          )}
          {workflow && (
            <Switch
              isSelected={enabled}
              onChange={(next) => void toggleEnabled(next)}
              className="text-on-canvas"
            >
              {t('workflows.enabled')}
            </Switch>
          )}
          {workflow && (
            <DialogTrigger>
              <Button variant="ghost">{t('workflows.editor.delete')}</Button>
              <Modal
                title={t('workflows.editor.deleteTitle', { name: displayName })}
              >
                {({ close }) => (
                  <ConfirmBody
                    actions={
                      <>
                        <Button variant="secondary" onPress={close}>
                          {t('workflows.editor.cancel')}
                        </Button>
                        <Button
                          variant="danger"
                          onPress={() => {
                            close();
                            void remove();
                          }}
                        >
                          {t('workflows.editor.confirmDelete')}
                        </Button>
                      </>
                    }
                  >
                    {t('workflows.editor.deleteBody')}
                  </ConfirmBody>
                )}
              </Modal>
            </DialogTrigger>
          )}
          <Button isDisabled={saving} onPress={() => void save()}>
            {saving ? t('workflows.editor.saving') : t('workflows.editor.save')}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="workflow-canvas relative isolate h-[60vh] min-w-0 flex-1 bg-flow lg:h-auto">
          <RunSwell runId={null} className="absolute inset-0" />
          <ReactFlow<FlowNode, FlowEdge>
            aria-label={t('workflows.editor.canvas')}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onDelete={onDelete}
            isValidConnection={isValidConnection}
            defaultEdgeOptions={defaultEdgeOptions}
            connectionLineType={ConnectionLineType.SmoothStep}
            deleteKeyCode={['Backspace', 'Delete']}
            fitView
            fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
            minZoom={0.3}
            maxZoom={1.75}
            snapToGrid
            snapGrid={[20, 20]}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} />
            <Controls showInteractive={false} />
            <Panel position="top-left" className="flex gap-2">
              <ToolbarButton
                aria-label={t('workflows.editor.addReactionLabel')}
                isDisabled={nodes.length >= MAX_NODES}
                onPress={() => addFromToolbar('reaction')}
              >
                <PlusIcon className="size-4" />
                {t('workflows.editor.addReaction')}
              </ToolbarButton>
              <ToolbarButton
                aria-label={t('workflows.editor.addConditionLabel')}
                isDisabled={hasCondition || nodes.length >= MAX_NODES}
                onPress={() => addFromToolbar('condition')}
              >
                <PlusIcon className="size-4" />
                {t('workflows.editor.addCondition')}
              </ToolbarButton>
            </Panel>
            <Panel
              position="bottom-center"
              className="hidden max-w-md rounded-control bg-flow/85 px-3 py-1.5 text-center text-xs text-flow-muted md:block"
            >
              {hasCondition
                ? `${t('workflows.editor.hint')} ${t('workflows.editor.conditionLimit')}`
                : t('workflows.editor.hint')}
            </Panel>
          </ReactFlow>
        </div>

        <aside
          aria-label={t('workflows.inspector.label')}
          className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-t border-line bg-surface p-5 text-text lg:w-96 lg:border-t-0 lg:border-l"
        >
          {alert && (
            <FormAlert>
              <p>{alert.message}</p>
              {alert.conflict && (
                <Button
                  variant="secondary"
                  className="mt-2"
                  onPress={() => void reload()}
                >
                  {t('workflows.editor.reload')}
                </Button>
              )}
            </FormAlert>
          )}
          {globalIssues.map((issue) => (
            <FormAlert key={issue.code}>{issueMessage(issue)}</FormAlert>
          ))}
          {selected ? (
            <NodeInspector
              key={selected.id}
              node={selected.data.node}
              catalog={catalog}
              references={referencesFor(selected.id, nodes, edges, catalog)}
              nodeLabel={nodeLabel}
              issues={
                showIssues ? issues.filter((i) => i.nodeId === selected.id) : []
              }
              onChange={updateNode}
              onRemove={
                selected.id === TRIGGER_ID
                  ? undefined
                  : () => void deleteElements({ nodes: [{ id: selected.id }] })
              }
              onMoveEarlier={
                moveEarlier(selected.id, nodes, edges)
                  ? () => move(selected.id)
                  : undefined
              }
              onMoveLater={(() => {
                const next = edges.find(
                  (e) => e.source === selected.id,
                )?.target;
                return next && moveEarlier(next, nodes, edges)
                  ? () => move(next)
                  : undefined;
              })()}
            />
          ) : (
            <p className="text-sm text-muted">
              {t('workflows.inspector.empty')}
            </p>
          )}
        </aside>
      </div>
    </EditorContext.Provider>
  );
}
