import {
  createFileRoute,
  Link,
  useRouter,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { FormAlert } from '../../components/FormAlert';
import { LoadErrorCard, PageHeader } from '../../components/PageHeader';
import { PlusIcon } from '../../components/ui/icons';
import { Button } from '../../components/ui/Button';
import { RunSwell } from '../../components/workflows/RunSwell';
import { WorkflowCard } from '../../components/workflows/WorkflowCard';
import i18n from '../../i18n';
import { useReloadOnLanguageChange } from '../../i18n/useReloadOnLanguageChange';
import { useWorkflowsErrorMessage } from '../../workflows/useWorkflowMessages';

export const Route = createFileRoute('/_authenticated/workflows/')({
  loader: async ({ context }) => {
    const [catalog, list] = await Promise.all([
      context.services.catalog(i18n.resolvedLanguage ?? 'en'),
      context.workflows.list(),
    ]);
    return { catalog, list };
  },
  component: WorkflowsPage,
  errorComponent: WorkflowsLoadError,
});

/** The user's workflows as tiles. Opening one leads to the builder. */
function WorkflowsPage() {
  const { t } = useTranslation();
  const { catalog, list } = Route.useLoaderData();
  const { workflows } = Route.useRouteContext();
  const router = useRouter();
  useReloadOnLanguageChange();

  return (
    <>
      <RunSwell runId={null} className="fixed inset-0 md:left-60" />
      <PageHeader title={t('workflows.title')}>
        {list.length === 0 ? t('workflows.empty') : t('workflows.intro')}
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((workflow) => (
          <WorkflowCard
            key={workflow.id}
            workflow={workflow}
            catalog={catalog}
            api={workflows}
            onChanged={() => router.invalidate()}
          />
        ))}
        <Link
          to="/workflows/new"
          className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-border bg-canvas p-5 text-center text-on-canvas transition-colors outline-none hover:border-on-canvas hover:bg-subtle focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-on-canvas/15">
            <PlusIcon className="size-5" />
          </span>
          <span className="text-lg font-bold">{t('workflows.new')}</span>
          <span className="text-sm text-on-canvas-muted">
            {t('workflows.newHint')}
          </span>
        </Link>
      </div>
    </>
  );
}

/**
 * Shown when the list can't be loaded, with a button to try again.
 *
 * @param error What the loader threw.
 */
function WorkflowsLoadError({ error }: ErrorComponentProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const errorMessage = useWorkflowsErrorMessage();
  return (
    <>
      <PageHeader title={t('workflows.title')} />
      <LoadErrorCard>
        <FormAlert className="self-stretch">
          {t('workflows.loadFailed')} {errorMessage(error)}
        </FormAlert>
        <Button onPress={() => void router.invalidate()}>
          {t('workflows.retry')}
        </Button>
      </LoadErrorCard>
    </>
  );
}
