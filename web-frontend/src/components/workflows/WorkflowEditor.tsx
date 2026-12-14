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
  type OnConnectEnd,
  type XYPosition,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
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
  createNode,
  emptyDefinition,
  freeSpot,
  hasFreeOutput,
  makeEdge,
  MAX_NODES,
  moveEarlier,
  nodeChoices,
  referencesFor,
  ROW,
  toDefinition,
  toFlow,
  validateDefinition,
  withNodeIds,
  type FlowEdge,
  type FlowNode,
  type NodeChoice,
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
import { HEADER_CENTER, NODE_WIDTH } from './FlowNodeView';
import { edgeTypes, nodeTypes } from './nodeTypes';
import { NodeInspector } from './NodeInspector';
import { NodePicker } from './NodePicker';
import { RunSwell } from './RunSwell';

const MAX_NAME = 100;

const defaultEdgeOptions = {
  type: 'line',
} as const;

/** The canvas grid, in px: nodes snap to it. */
const GRID = 20;

/** The nearest point of the grid. */
const snap = ({ x, y }: XYPosition): XYPosition => ({
  x: Math.round(x / GRID) * GRID,
  y: Math.round(y / GRID) * GRID,
});

/** The node a picked node links to: it hangs after `from`, or leads into `to`. */
type PendingLink = { from: string; branch?: Branch } | { to: string };

/** Where the node picker is open, and where the node picked there goes. */
interface PickerState {
  /** The screen point it opens at. */
  anchor: XYPosition;
  /** Canvas position of the node; next to its link, or in view, when absent. */
  position?: XYPosition;
  link?: PendingLink;
  /** Opened from the toolbar: the node hangs after the selected one when it can. */
  fromToolbar?: boolean;
}

/** A button of the canvas toolbar, in the canvas colours. */
function ToolbarButton(props: ComponentProps<typeof AriaButton>) {
  return (
    <AriaButton
      {...props}
      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-flow-border bg-flow-node px-4 py-1.5 text-sm font-bold text-flow-text transition-colors outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-focus data-[hovered]:border-flow-muted/60 data-[hovered]:bg-flow-node-hover"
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

function Editor({ catalog, api, workflow }: WorkflowEditorProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const router = useRouter();
  const { deleteElements, screenToFlowPosition } = useReactFlow<
    FlowNode,
    FlowEdge
  >();
  const issueMessage = useIssueMessage();
  const serviceName = (id: string) =>
    catalog.services.find((s) => s.id === id)?.name ?? id;
  const errorMessage = useWorkflowsErrorMessage(serviceName);

  const initial = useMemo(
    () => toFlow(workflow?.definition ?? emptyDefinition()),
    [workflow],
  );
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

  const canvasRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const openPicker = useCallback((state: PickerState) => {
    setPicker(state);
    setPickerOpen(true);
  }, []);

  const hasTrigger = nodes.some((n) => n.type === 'trigger');
  const canAdd = nodes.length < MAX_NODES;
  const pickerEntries = useMemo(
    () =>
      nodeChoices(
        catalog,
        {
          trigger: !hasTrigger && !(picker?.link && 'from' in picker.link),
          condition: !hasCondition,
        },
        t('workflows.node.condition'),
        t('workflows.picker.conditionDescription'),
      ),
    [catalog, hasTrigger, hasCondition, picker, t],
  );

  /** Canvas position of a node centred in the visible part of the canvas. */
  const viewCenter = (): XYPosition => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const center = screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
    return snap({ x: center.x - NODE_WIDTH / 2, y: center.y - HEADER_CENTER });
  };

  /**
   * Adds the node picked in the picker, links it as the picker was opened
   * for, and selects it. From the toolbar, a reaction or condition hangs
   * after the selected node when that one has a free output.
   */
  const addNode = (choice: NodeChoice) => {
    if (!picker || !canAdd) return;
    const node = createNode(
      choice,
      nodes,
      catalog.conditionOperators[0]?.id ?? '',
    );
    let link = picker.link;
    if (
      !link &&
      picker.fromToolbar &&
      selected &&
      selected.type !== 'condition' &&
      hasFreeOutput(selected.id, undefined, nodes, edges)
    ) {
      link = { from: selected.id };
    }
    if (link && 'from' in link && node.type === 'trigger') link = undefined;

    const linked = nodes.find(
      (n) => link && n.id === ('from' in link ? link.from : link.to),
    );
    let wanted = picker.position;
    if (!wanted && link && linked) {
      wanted =
        'from' in link
          ? {
              x: linked.position.x + COLUMN,
              y: linked.position.y + (link.branch === 'else' ? ROW : 0),
            }
          : { x: linked.position.x - COLUMN, y: linked.position.y };
    }
    const next: FlowNode[] = [
      ...nodes.map((n) => ({ ...n, selected: false })),
      {
        id: node.id,
        type: node.type,
        position: freeSpot(wanted ?? viewCenter(), nodes),
        data: { node },
        selected: true,
      },
    ];
    setNodes(next);

    const edge = !link
      ? undefined
      : 'from' in link
        ? makeEdge(link.from, node.id, link.branch)
        : makeEdge(
            node.id,
            link.to,
            node.type === 'condition' ? 'then' : undefined,
          );
    if (
      edge &&
      canConnect(
        edge.source,
        edge.target,
        edge.sourceHandle as Branch | null,
        next,
        edges,
      )
    ) {
      setEdges((current) => [...current, edge]);
      catchLink(edge);
    }
    edited();
  };

  /** The "+" after a node's output: the picked node hangs there. */
  const append = useCallback(
    (nodeId: string, branch: Branch | undefined, anchor: Element) => {
      const rect = anchor.getBoundingClientRect();
      openPicker({
        anchor: { x: rect.left, y: rect.bottom },
        link: { from: nodeId, branch },
      });
    },
    [openPicker],
  );

  const openFromToolbar = () => {
    const rect = addButtonRef.current?.getBoundingClientRect();
    openPicker({
      anchor: { x: rect?.left ?? 0, y: rect?.bottom ?? 0 },
      fromToolbar: true,
    });
  };

  /** Right-click on the canvas: the picked node goes where the user clicked. */
  const onPaneContextMenu = (event: MouseEvent | ReactMouseEvent) => {
    event.preventDefault();
    if (!canAdd) return;
    const point = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    openPicker({
      anchor: { x: event.clientX, y: event.clientY },
      position: snap({ x: point.x, y: point.y - HEADER_CENTER }),
    });
  };

  /**
   * A link dropped on the empty canvas: the picked node goes where it was
   * dropped, linked to the node the link was pulled from. Pulled out of an
   * output, the new node hangs after it; pulled out of a hook, it leads into it.
   */
  const onConnectEnd: OnConnectEnd = (event, state) => {
    if (state.isValid || !state.fromHandle || !canAdd) return;
    const target = event.target;
    if (
      !(target instanceof Element) ||
      !target.classList.contains('react-flow__pane')
    ) {
      return;
    }
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!pointer) return;
    const anchor = { x: pointer.clientX, y: pointer.clientY };
    const point = screenToFlowPosition(anchor);
    const { nodeId, type, id } = state.fromHandle;
    if (type === 'source') {
      const branch = (id as Branch | null | undefined) ?? undefined;
      if (!hasFreeOutput(nodeId, branch, nodes, edges)) return;
      openPicker({
        anchor,
        position: snap({ x: point.x, y: point.y - HEADER_CENTER }),
        link: { from: nodeId, branch },
      });
    } else {
      if (edges.some((e) => e.target === nodeId)) return;
      openPicker({
        anchor,
        position: snap({
          x: point.x - NODE_WIDTH,
          y: point.y - HEADER_CENTER,
        }),
        link: { to: nodeId },
      });
    }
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
        <div
          ref={canvasRef}
          className="relative isolate h-[60vh] min-w-0 flex-1 bg-flow lg:h-auto"
        >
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
            onConnectEnd={onConnectEnd}
            onPaneContextMenu={onPaneContextMenu}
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
            <Panel position="top-left">
              <ToolbarButton
                ref={addButtonRef}
                aria-label={t('workflows.editor.addNodeLabel')}
                aria-haspopup="dialog"
                isDisabled={!canAdd}
                onPress={openFromToolbar}
              >
                <PlusIcon className="size-4" />
                {t('workflows.editor.addNode')}
              </ToolbarButton>
            </Panel>
            <Panel
              position="bottom-center"
              className="hidden max-w-md rounded-control bg-flow/85 px-3 py-1.5 text-center text-xs text-flow-muted md:block"
            >
              {t('workflows.editor.hint')}
            </Panel>
          </ReactFlow>
          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <p className="max-w-xs rounded-card border border-dashed border-flow-border bg-flow-node/80 px-5 py-4 text-center text-sm text-flow-muted">
                {t('workflows.editor.empty')}
              </p>
            </div>
          )}
          <span
            ref={anchorRef}
            aria-hidden="true"
            className="pointer-events-none fixed size-0"
            style={{ left: picker?.anchor.x ?? 0, top: picker?.anchor.y ?? 0 }}
          />
          <NodePicker
            triggerRef={anchorRef}
            isOpen={pickerOpen}
            onOpenChange={setPickerOpen}
            entries={pickerEntries}
            onPick={addNode}
          />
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
              onRemove={() =>
                void deleteElements({ nodes: [{ id: selected.id }] })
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
