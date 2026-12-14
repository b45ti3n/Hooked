import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Catalog } from '../../services';
import type { WorkflowsApi, WorkflowSummary } from '../../workflows';
import { useWorkflowsErrorMessage } from '../../workflows/useWorkflowMessages';
import { FormAlert } from '../FormAlert';
import {
  AlertIcon,
  CheckMarkIcon,
  ClockIcon,
  MinusIcon,
  WaveIcon,
} from '../ui/icons';
import { Switch } from '../ui/Switch';

const runTone = {
  never: 'text-muted',
  queued: 'text-muted',
  running: 'text-live',
  succeeded: 'text-success',
  failed: 'text-danger',
} as const;

/** The status also shows by shape, not by colour alone. */
const runIcon = {
  never: MinusIcon,
  queued: ClockIcon,
  running: WaveIcon,
  succeeded: CheckMarkIcon,
  failed: AlertIcon,
} as const;

/**
 * One workflow of the list: a tile that opens the builder, with a switch to
 * enable or disable it.
 *
 * @param workflow The workflow, from `GET /workflows`.
 * @param catalog For the names of its services and trigger.
 * @param api The workflows API to call.
 * @param onChanged Called after a change, to reload the list.
 */
export function WorkflowCard({
  workflow,
  catalog,
  api,
  onChanged,
}: {
  workflow: WorkflowSummary;
  catalog: Catalog;
  api: WorkflowsApi;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const serviceName = (id: string) =>
    catalog.services.find((s) => s.id === id)?.name ?? id;
  const errorMessage = useWorkflowsErrorMessage(serviceName);
  const [enabled, setEnabled] = useState(workflow.enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const triggerService = catalog.services.find(
    (s) => s.id === workflow.trigger.service,
  );
  const triggerName =
    triggerService?.actions.find((a) => a.id === workflow.trigger.action)
      ?.name ?? workflow.trigger.action;
  const run = workflow.lastRun?.status ?? 'never';
  const RunIcon = runIcon[run];
  const titleId = `workflow-${workflow.id}`;

  const toggle = async (next: boolean) => {
    setBusy(true);
    setError(null);
    setEnabled(next);
    try {
      await api.setEnabled(workflow.id, next);
      await onChanged();
    } catch (caught) {
      setEnabled(!next);
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      aria-labelledby={titleId}
      className="relative flex min-h-48 flex-col gap-3 rounded-card border border-line bg-surface p-5 text-text transition-colors has-[a:hover]:border-accent"
    >
      <h2 id={titleId} className="pr-14 text-lg leading-snug font-bold">
        <Link
          to="/workflows/$workflowId"
          params={{ workflowId: workflow.id }}
          className="rounded-sm outline-none after:absolute after:inset-0 after:rounded-card focus-visible:after:outline-3 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus"
        >
          {workflow.name}
        </Link>
      </h2>

      <p className="-mt-1 text-sm text-muted">
        <span className="font-semibold text-text">
          {triggerService?.name ?? workflow.trigger.service}
        </span>
        {' · '}
        {triggerName}
      </p>

      <ul
        className="flex flex-wrap gap-1.5"
        aria-label={t('workflows.reactionsCount', {
          count: workflow.services.length,
        })}
      >
        {workflow.services.map((id) => (
          <li
            key={id}
            className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-semibold text-text"
          >
            {serviceName(id)}
          </li>
        ))}
      </ul>

      <div className="mt-auto flex flex-col gap-1 text-sm font-semibold">
        <p className={`flex items-center gap-2 ${runTone[run]}`}>
          <RunIcon />
          {t(`workflows.lastRun.${run}`)}
        </p>
        {workflow.blockedBy.length > 0 && (
          <p className="flex items-start gap-2 text-danger">
            <AlertIcon className="mt-0.5 size-4" />
            {t('workflows.blocked', {
              services: workflow.blockedBy.map(serviceName).join(', '),
            })}
          </p>
        )}
      </div>

      {error && <FormAlert>{error}</FormAlert>}

      {/* Above the card's link, so it stays clickable. */}
      <Switch
        isSelected={enabled}
        isDisabled={busy}
        onChange={(next) => void toggle(next)}
        aria-label={t('workflows.enabledLabel', { name: workflow.name })}
        className="absolute top-2.5 right-4 z-10"
      />
    </article>
  );
}
