import {
  Handle,
  Position,
  useNodeConnections,
  type NodeProps,
} from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import { catalogEntry, type FlowNode } from '../../workflows/graph';
import type { ParamSchema, ServiceDefinition } from '../../services';
import type { Branch, WorkflowNode } from '../../workflows';
import { HookIcon } from '../Logo';
import { PlusIcon } from '../ui/icons';
import { useEditor } from './editorContext';
import { CheckIcon, NodeTile } from './nodeIcons';
import { useParamOptions } from './useParamOptions';

/**
 * Vertical centre of a node's header, in px. Handles sit there, so edges
 * between nodes on the same row stay straight whatever their body holds.
 */
export const HEADER_CENTER = 26;

/** Width of a node on the canvas, in px (`w-56`). */
export const NODE_WIDTH = 224;

/** Most fields listed under a node; the rest are counted. */
const MAX_FIELDS = 4;

const handleClass =
  '!size-2.5 !min-w-0 !rounded-full !border-2 !border-flow-node !bg-flow-handle transition-transform hover:!scale-150 hover:!bg-flow-edge';

/** Size of the hook lying on its side, in px: the eye on the left, the bend on the right. */
const HOOK = { width: 32, height: 20 };
/** How far the bend of the hook reaches over the left edge of the node. */
const HOOK_OVERLAP = 6;
/**
 * How far into the hook's chain the incoming line ends. React Flow ends it at
 * the left edge of the handle, so the box starts this far inside the drawing:
 * the line runs under the first link instead of stopping at its edge.
 */
const HOOK_JOIN = 3;

/**
 * The hook other nodes link into, on the left of every node but the trigger.
 * The incoming line ends at its eye and its bend catches the edge of the
 * node, so a linked node looks hooked. Amber like the lines once something
 * hangs from it, muted while it waits for a link. It tugs when it catches.
 */
function HookHandle({ nodeId }: { nodeId: string }) {
  const { caught } = useEditor();
  const tug = caught?.nodeId === nodeId ? caught.count : 0;
  const linked = useNodeConnections({ handleType: 'target' }).length > 0;
  return (
    <Handle
      type="target"
      position={Position.Left}
      className={`hook-handle !min-w-0 !rounded-none !border-0 !bg-transparent ${linked ? 'text-flow-edge' : 'text-flow-muted'}`}
      style={{
        top: HEADER_CENTER,
        left: HOOK_OVERLAP + HOOK_JOIN - HOOK.width,
        width: HOOK.width,
        height: HOOK.height,
        transform: 'translateY(-50%)',
        ['--hook-line' as string]: 'currentColor',
      }}
    >
      <span
        key={tug}
        className={`pointer-events-none absolute inset-0 ${tug > 0 ? 'animate-hook-tug' : ''}`}
      >
        <HookIcon
          className="absolute top-1/2 h-8 w-auto -translate-x-1/2 -translate-y-1/2 -rotate-90"
          style={{ left: `calc(50% - ${HOOK_JOIN}px)` }}
        />
      </span>
    </Handle>
  );
}

/** Small "+" after a free output: opens the node picker to add a node there. */
function AppendButton({
  nodeId,
  branch,
  label,
  className = '',
}: {
  nodeId: string;
  branch?: Branch;
  label: string;
  className?: string;
}) {
  const { canAppend, append } = useEditor();
  if (!canAppend(nodeId, branch)) return null;
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        append(nodeId, branch, event.currentTarget);
      }}
      className={`nodrag nopan absolute flex size-6 -translate-y-1/2 items-center justify-center rounded-full border border-flow-border bg-flow-node text-flow-muted transition-colors outline-none hover:border-flow-edge hover:text-flow-edge focus-visible:outline-3 focus-visible:outline-focus ${className}`}
    >
      <PlusIcon className="size-3.5" />
    </button>
  );
}

/** One filled param of a node, as listed under it. */
interface FieldLine {
  name: string;
  schema: ParamSchema;
  value: unknown;
}

/** Whether a param value is worth showing: not empty. */
function isFilled(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === 'number' || typeof value === 'boolean';
}

/** Service, name, subtitle and filled params of a node, from the catalogue. */
function useNodeText(node: WorkflowNode): {
  service?: ServiceDefinition;
  title: string;
  subtitle: string;
  fields: FieldLine[];
} {
  const { t } = useTranslation();
  const { catalog } = useEditor();
  if (node.type === 'condition') {
    const operator = catalog.conditionOperators.find(
      (o) => o.id === node.operator,
    );
    return {
      title: t('workflows.node.condition'),
      subtitle: operator?.name ?? '',
      fields: [],
    };
  }
  const service = catalog.services.find((s) => s.id === node.service);
  const entry = catalogEntry(node, catalog);
  const fields = Object.entries(entry?.params.properties ?? {})
    .map(([name, schema]) => ({ name, schema, value: node.params[name] }))
    .filter((field) => isFilled(field.value));
  return {
    title:
      entry?.name ??
      (node.type === 'trigger'
        ? t('workflows.node.unknownTrigger')
        : t('workflows.node.unknownReaction')),
    service,
    subtitle: service?.name ?? t(`workflows.node.${node.type}`),
    fields,
  };
}

/**
 * One param under a node: its title and its value. A value picked from the
 * user's account (`x-options`) shows the label of its choice, such as
 * `#general` for a channel id, like the field in the settings does.
 */
function FieldRow({
  serviceId,
  field,
  params,
}: {
  serviceId: string;
  field: FieldLine;
  params: Record<string, unknown>;
}) {
  const { t } = useTranslation();
  const { state } = useParamOptions(serviceId, field.schema, params);
  const { value } = field;
  let text: string;
  if (typeof value === 'boolean') {
    text = value ? t('workflows.inspector.yes') : t('workflows.inspector.no');
  } else if (Array.isArray(value)) {
    text = value.map(String).join(', ');
  } else {
    text = String(value);
  }
  if (state.status === 'ready') {
    text = state.options.find((o) => o.value === value)?.label ?? text;
  }
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <dt className="max-w-[45%] shrink-0 truncate text-flow-muted">
        {field.schema.title ?? field.name}
      </dt>
      <dd title={text} className="min-w-0 truncate font-mono text-flow-text">
        {text}
      </dd>
    </div>
  );
}

/** The filled params of a trigger or reaction, one per line. */
function FieldList({
  node,
  fields,
}: {
  node: WorkflowNode;
  fields: FieldLine[];
}) {
  const { t } = useTranslation();
  if (node.type === 'condition' || fields.length === 0) return null;
  const hidden = fields.length - MAX_FIELDS;
  return (
    <div className="px-3 pb-2.5">
      <dl className="flex flex-col gap-0.5 rounded-control bg-flow px-2 py-1.5 text-xs">
        {fields.slice(0, MAX_FIELDS).map((field) => (
          <FieldRow
            key={field.name}
            serviceId={node.service}
            field={field}
            params={node.params}
          />
        ))}
        {hidden > 0 && (
          <p className="text-flow-muted">
            {t('workflows.node.moreFields', { count: hidden })}
          </p>
        )}
      </dl>
    </div>
  );
}

/** Right of the header: problems after a save attempt, else whether the node is set up. */
function StatusMark({ id }: { id: string }) {
  const { t } = useTranslation();
  const { issueCounts, readyIds } = useEditor();
  const issues = issueCounts.get(id) ?? 0;
  if (issues > 0) {
    return (
      <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-flow-danger text-[0.65rem] font-bold text-flow-node">
        <span aria-hidden="true">{issues}</span>
        <span className="sr-only">
          {t('workflows.node.issues', { count: issues })}
        </span>
      </span>
    );
  }
  if (readyIds.has(id)) {
    return (
      <span className="shrink-0 text-flow-live">
        <CheckIcon />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="size-4 shrink-0 rounded-full border-2 border-flow-muted/50"
    />
  );
}

/**
 * A trigger, reaction or condition on the canvas: a card with its
 * service's icon, its name and service, a handle on the left to link into it
 * and one on the right to link out of it (one per branch for a condition).
 */
export function FlowNodeView({ id, data, selected }: NodeProps<FlowNode>) {
  const { t } = useTranslation();
  const { issueCounts } = useEditor();
  const node = data.node;
  const { service, title, subtitle, fields } = useNodeText(node);
  const hasIssues = (issueCounts.get(id) ?? 0) > 0;
  const isTrigger = node.type === 'trigger';
  const isCondition = node.type === 'condition';

  return (
    <div
      className={[
        'relative w-56 rounded-card border bg-flow-node text-flow-text transition-[border-color,box-shadow]',
        selected
          ? 'border-flow-selected ring-3 ring-flow-selected/25'
          : hasIssues
            ? 'border-flow-danger/70'
            : 'border-flow-border hover:border-flow-muted/60',
      ].join(' ')}
    >
      <div className="flex items-center gap-3 px-3 py-2.5">
        <NodeTile node={node} service={service} />
        <div className="min-w-0 flex-1 text-left">
          <p className="truncate text-sm leading-tight font-bold">{title}</p>
          <p className="truncate text-xs leading-tight text-flow-muted">
            {subtitle}
          </p>
        </div>
        <StatusMark id={id} />
      </div>

      <FieldList node={node} fields={fields} />

      {!isTrigger && <HookHandle nodeId={id} />}

      {isCondition ? (
        <div className="border-t border-flow-border py-1">
          {(['then', 'else'] as const).map((branch) => (
            <div
              key={branch}
              className="relative flex h-7 items-center justify-end px-3 text-xs font-medium"
            >
              {t(`workflows.node.${branch}`)}
              <Handle
                id={branch}
                type="source"
                position={Position.Right}
                className={handleClass}
              />
              <AppendButton
                nodeId={id}
                branch={branch}
                label={t('workflows.node.appendBranch', {
                  name: title,
                  branch: t(`workflows.node.${branch}`),
                })}
                className="top-1/2 -right-10"
              />
            </div>
          ))}
        </div>
      ) : (
        <>
          <Handle
            type="source"
            position={Position.Right}
            className={handleClass}
            style={{ top: HEADER_CENTER }}
          />
          <AppendButton
            nodeId={id}
            label={t('workflows.node.append', { name: title })}
            className="top-[26px] -right-10"
          />
        </>
      )}
    </div>
  );
}
