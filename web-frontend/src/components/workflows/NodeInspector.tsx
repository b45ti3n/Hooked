import { useTranslation } from 'react-i18next';
import type { Catalog } from '../../services';
import type {
  ConditionNode,
  ReactionNode,
  TriggerNode,
  WorkflowIssue,
  WorkflowNode,
} from '../../workflows';
import {
  catalogEntry,
  issueField,
  outputsOf,
  type Reference,
} from '../../workflows/graph';
import { useIssueMessage } from '../../workflows/useWorkflowMessages';
import { FormAlert } from '../FormAlert';
import { Button } from '../ui/Button';
import { ArrowDownIcon, ArrowUpIcon, TrashIcon } from '../ui/icons';
import { Select } from '../ui/Select';
import { ServiceIcon } from '../ServiceIcon';
import { NodeTile } from './nodeIcons';
import { ParamField, TemplateField } from './ParamFields';

export interface NodeInspectorProps {
  node: WorkflowNode;
  catalog: Catalog;
  /** Values the node can reference, from the nodes before it. */
  references: Reference[];
  /** Turns a node id into a label for the insert menu. */
  nodeLabel: (nodeId: string) => string;
  /** Problems with this node; empty until the user tries to save. */
  issues: WorkflowIssue[];
  onChange: (node: WorkflowNode) => void;
  onRemove?: () => void;
  onMoveEarlier?: () => void;
  onMoveLater?: () => void;
}

/**
 * The settings of the selected node: the params form of its Action or
 * REAction, drawn from the catalogue's JSON Schema, or the operands of a
 * condition. What a node is never changes here: to get another one, the user
 * removes it and adds the one they want.
 */
export function NodeInspector(props: NodeInspectorProps) {
  const { t } = useTranslation();
  const issueMessage = useIssueMessage();
  const { node, catalog, issues, onRemove, onMoveEarlier, onMoveLater } = props;

  const fieldError = (field: string) => {
    const issue = issues.find((i) => issueField(i) === field);
    return issue ? issueMessage(issue) : undefined;
  };
  const nodeIssues = issues.filter((i) => !issueField(i));
  const outputs = Object.entries(outputsOf(node, catalog));

  return (
    <div className="flex flex-col gap-5">
      <NodeHeader node={node} catalog={catalog} />

      {nodeIssues.map((issue) => (
        <FormAlert key={`${issue.code}${issue.path ?? ''}`}>
          {issueMessage(issue)}
        </FormAlert>
      ))}

      {node.type === 'condition' ? (
        <ConditionForm {...props} node={node} fieldError={fieldError} />
      ) : (
        <ServiceNodeForm {...props} node={node} fieldError={fieldError} />
      )}

      {outputs.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-bold">
            {t('workflows.inspector.outputs')}
          </h3>
          <ul className="flex flex-col gap-1 text-xs">
            {outputs.map(([key, output]) => (
              <li key={key}>
                <code className="rounded bg-subtle px-1 py-0.5">{`${node.id}.${key}`}</code>
                {output.description && (
                  <span className="text-muted"> — {output.description}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(onMoveEarlier || onMoveLater || onRemove) && (
        <div className="flex flex-wrap gap-2 border-t border-border/20 pt-4">
          {onMoveEarlier && (
            <Button variant="secondary" onPress={onMoveEarlier}>
              <ArrowUpIcon />
              {t('workflows.inspector.moveEarlier')}
            </Button>
          )}
          {onMoveLater && (
            <Button variant="secondary" onPress={onMoveLater}>
              <ArrowDownIcon />
              {t('workflows.inspector.moveLater')}
            </Button>
          )}
          {onRemove && (
            <Button
              variant="ghost"
              onPress={onRemove}
              className="ml-auto !text-danger"
            >
              <TrashIcon />
              {t('workflows.inspector.remove')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

type FormProps<N> = NodeInspectorProps & {
  node: N;
  fieldError: (field: string) => string | undefined;
};

/**
 * What the node is: its service's logo, its name, its service and kind, and
 * how the catalogue describes it. Read only.
 */
function NodeHeader({
  node,
  catalog,
}: {
  node: WorkflowNode;
  catalog: Catalog;
}) {
  const { t } = useTranslation();
  const kind = t(`workflows.node.${node.type}`);
  const service =
    node.type === 'condition'
      ? undefined
      : catalog.services.find((s) => s.id === node.service);
  const entry = catalogEntry(node, catalog);
  const detection =
    entry && 'detection' in entry
      ? t(
          `workflows.inspector.detection.${entry.detection as 'polling' | 'webhook'}`,
        )
      : undefined;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        {service ? (
          <ServiceIcon icon={service.icon} />
        ) : (
          <NodeTile node={node} />
        )}
        <div className="min-w-0">
          <h2 className="text-lg leading-tight font-extrabold">
            {entry?.name ?? kind}
          </h2>
          <p className="text-sm text-muted">
            {service ? `${service.name} · ${kind}` : kind}
          </p>
        </div>
      </div>
      {entry && (
        <p className="text-sm text-muted">
          {detection
            ? `${entry.description} · ${detection}`
            : entry.description}
        </p>
      )}
      <p className="font-mono text-xs text-muted">
        {t('workflows.inspector.nodeId', { id: node.id })}
      </p>
    </div>
  );
}

/** The params form of a trigger or reaction. */
function ServiceNodeForm({
  node,
  catalog,
  references,
  nodeLabel,
  onChange,
  fieldError,
}: FormProps<TriggerNode | ReactionNode>) {
  const { t } = useTranslation();
  const service = catalog.services.find((s) => s.id === node.service);
  const entry = catalogEntry(node, catalog);
  if (!entry) return null;
  const chosenId = node.type === 'trigger' ? node.action : node.reaction;
  const required = new Set(entry.params.required ?? []);

  const setParam = (key: string, value: unknown) => {
    const params = { ...node.params };
    if (value === undefined) delete params[key];
    else params[key] = value;
    if (params[key] !== node.params[key]) {
      for (const [other, schema] of Object.entries(entry.params.properties)) {
        if (schema['x-options-params']?.includes(key)) delete params[other];
      }
    }
    onChange({ ...node, params });
  };

  return (
    <section className="flex flex-col gap-4 border-t border-border/20 pt-5">
      <h3 className="text-sm font-bold">{t('workflows.inspector.settings')}</h3>
      {Object.keys(entry.params.properties).length === 0 ? (
        <p className="text-sm text-muted">
          {t('workflows.inspector.noSettings')}
        </p>
      ) : (
        Object.entries(entry.params.properties).map(([key, schema]) => (
          <ParamField
            key={`${chosenId}.${key}`}
            name={key}
            schema={schema}
            value={node.params[key]}
            onChange={(value) => setParam(key, value)}
            isRequired={required.has(key)}
            error={fieldError(key)}
            references={references}
            nodeLabel={nodeLabel}
            serviceId={node.service}
            serviceName={service?.name ?? node.service}
            params={node.params}
            siblings={entry.params.properties}
          />
        ))
      )}
    </section>
  );
}

/** Left operand, test and right operand of a condition. */
function ConditionForm({
  node,
  catalog,
  references,
  nodeLabel,
  onChange,
  fieldError,
}: FormProps<ConditionNode>) {
  const { t } = useTranslation();
  const operator = catalog.conditionOperators.find(
    (o) => o.id === node.operator,
  );

  return (
    <>
      <TemplateField
        label={t('workflows.inspector.left')}
        value={node.left}
        onChange={(left) => onChange({ ...node, left })}
        references={references}
        nodeLabel={nodeLabel}
        error={fieldError('left')}
        isRequired
      />
      <Select
        label={t('workflows.inspector.operator')}
        placeholder={t('workflows.inspector.chooseOperator')}
        options={catalog.conditionOperators.map((o) => ({
          id: o.id,
          label: o.name,
        }))}
        selectedKey={node.operator || null}
        onSelectionChange={(key) => {
          if (key === null) return;
          const next = catalog.conditionOperators.find((o) => o.id === key);
          const { right, ...rest } = node;
          onChange(
            next?.operands === 1
              ? { ...rest, operator: String(key) }
              : { ...rest, operator: String(key), right: right ?? '' },
          );
        }}
        isInvalid={!!fieldError('operator')}
        errorMessage={fieldError('operator')}
        validationBehavior="aria"
      />
      {operator?.operands !== 1 && (
        <TemplateField
          label={t('workflows.inspector.right')}
          value={node.right ?? ''}
          onChange={(right) => onChange({ ...node, right })}
          references={references}
          nodeLabel={nodeLabel}
          error={fieldError('right')}
          isRequired
        />
      )}
    </>
  );
}
