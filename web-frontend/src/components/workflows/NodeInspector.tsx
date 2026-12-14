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
 * The settings of the selected node: its service and Action or REAction with
 * a params form drawn from the catalogue's JSON Schema, or the operands of a
 * condition.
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
      <div>
        <h2 className="text-lg font-extrabold">
          {t(`workflows.node.${node.type}`)}
        </h2>
        <p className="mt-0.5 font-mono text-xs text-muted">
          {t('workflows.inspector.nodeId', { id: node.id })}
        </p>
      </div>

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

/** Service, Action or REAction, and the params form of a trigger or reaction. */
function ServiceNodeForm({
  node,
  catalog,
  references,
  nodeLabel,
  onChange,
  fieldError,
}: FormProps<TriggerNode | ReactionNode>) {
  const { t } = useTranslation();
  const isTrigger = node.type === 'trigger';
  const services = catalog.services.filter((s) =>
    isTrigger ? s.actions.length > 0 : s.reactions.length > 0,
  );
  const service = catalog.services.find((s) => s.id === node.service);
  const choices = (isTrigger ? service?.actions : service?.reactions) ?? [];
  const entry = catalogEntry(node, catalog);
  const chosenId = node.type === 'trigger' ? node.action : node.reaction;
  const required = new Set(entry?.params.required ?? []);

  const setService = (serviceId: string) =>
    onChange(
      node.type === 'trigger'
        ? { ...node, service: serviceId, action: '', params: {} }
        : { ...node, service: serviceId, reaction: '', params: {} },
    );
  const setChoice = (id: string) =>
    onChange(
      node.type === 'trigger'
        ? { ...node, action: id, params: {} }
        : { ...node, reaction: id, params: {} },
    );
  const setParam = (key: string, value: unknown) => {
    const params = { ...node.params };
    if (value === undefined) delete params[key];
    else params[key] = value;
    // A param whose choices depend on this one (a channel of the chosen
    // server) no longer fits it.
    if (params[key] !== node.params[key]) {
      for (const [other, schema] of Object.entries(
        entry?.params.properties ?? {},
      )) {
        if (schema['x-options-params']?.includes(key)) delete params[other];
      }
    }
    onChange({ ...node, params });
  };

  return (
    <>
      <Select
        label={t('workflows.inspector.service')}
        placeholder={t('workflows.inspector.chooseService')}
        options={services.map((s) => ({ id: s.id, label: s.name }))}
        selectedKey={node.service || null}
        onSelectionChange={(key) => key !== null && setService(String(key))}
      />
      {service && (
        <Select
          label={
            isTrigger
              ? t('workflows.inspector.action')
              : t('workflows.inspector.reaction')
          }
          placeholder={
            isTrigger
              ? t('workflows.inspector.chooseAction')
              : t('workflows.inspector.chooseReaction')
          }
          options={choices.map((c) => ({ id: c.id, label: c.name }))}
          selectedKey={chosenId || null}
          onSelectionChange={(key) => key !== null && setChoice(String(key))}
          description={
            entry
              ? `${entry.description}${
                  'detection' in entry
                    ? ` · ${t(`workflows.inspector.detection.${entry.detection as 'polling' | 'webhook'}`)}`
                    : ''
                }`
              : undefined
          }
        />
      )}
      {entry && (
        <section className="flex flex-col gap-4 border-t border-border/20 pt-5">
          <h3 className="text-sm font-bold">
            {t('workflows.inspector.settings')}
          </h3>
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
      )}
    </>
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
