import {
  createFileRoute,
  Link,
  useRouter,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { FormAlert } from '../../components/FormAlert';
import { LoadErrorCard } from '../../components/PageHeader';
import { linkClass } from '../../components/ui/fieldStyles';
import { Button } from '../../components/ui/Button';
import { WorkflowEditor } from '../../components/workflows/WorkflowEditor';
import i18n from '../../i18n';
import { workflowsErrorCode } from '../../workflows';
import { useWorkflowsErrorMessage } from '../../workflows/useWorkflowMessages';

export const Route = createFileRoute('/_authenticated/workflows/$workflowId')({
  staticData: { fullBleed: true },
  loader: async ({ context, params }) => {
    const [catalog, workflow] = await Promise.all([
      context.services.catalog(i18n.resolvedLanguage ?? 'en'),
      context.workflows.get(params.workflowId),
    ]);
    return { catalog, workflow };
  },
  component: EditWorkflowPage,
  errorComponent: WorkflowLoadError,
});

/** The builder on a saved workflow. */
function EditWorkflowPage() {
  const { catalog, workflow } = Route.useLoaderData();
  const { workflows } = Route.useRouteContext();
  return (
    <WorkflowEditor
      key={`${workflow.id}:${workflow.version}`}
      catalog={catalog}
      api={workflows}
      workflow={workflow}
    />
  );
}

/**
 * Shown when the workflow can't be loaded: gone, or the server is unreachable.
 *
 * @param error What the loader threw.
 */
function WorkflowLoadError({ error }: ErrorComponentProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const errorMessage = useWorkflowsErrorMessage();
  const gone = workflowsErrorCode(error) === 'not_found';
  return (
    <div className="px-4 py-8 md:px-10">
      <LoadErrorCard>
        <FormAlert className="self-stretch">
          {gone ? errorMessage(error) : t('workflows.editor.loadFailed')}
        </FormAlert>
        <div className="flex items-center gap-4">
          {!gone && (
            <Button onPress={() => void router.invalidate()}>
              {t('workflows.retry')}
            </Button>
          )}
          <Link to="/workflows" className={`text-sm ${linkClass}`}>
            {t('workflows.editor.back')}
          </Link>
        </div>
      </LoadErrorCard>
    </div>
  );
}
