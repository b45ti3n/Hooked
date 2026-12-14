import { useTranslation } from 'react-i18next';
import { WorkflowsError, workflowsErrorCode } from './api';
import type { WorkflowIssue } from './types';

const ISSUE_CODES = [
  'required',
  'missing_action',
  'missing_reaction',
  'missing_operand',
  'no_reaction',
  'trigger_count',
  'too_many_nodes',
  'unreachable_node',
  'condition_branches',
  'condition_count',
  'invalid_template',
  'reference_not_upstream',
  'unknown_reference',
  'invalid_params',
  'invalid_type',
  'invalid_value',
  'unknown_service',
  'unknown_action',
  'unknown_reaction',
  'unknown_operator',
  'multiple_parents',
  'multiple_children',
] as const;

type IssueCode = (typeof ISSUE_CODES)[number];

/** Returns a function that turns a definition problem into a sentence for the user. */
export function useIssueMessage() {
  const { t } = useTranslation();
  return (issue: WorkflowIssue): string => {
    const params = issue.params ?? {};
    if (!(ISSUE_CODES as readonly string[]).includes(issue.code)) {
      return t('workflows.issues.unknown', { code: issue.code });
    }
    return t(`workflows.issues.${issue.code as IssueCode}`, {
      reference: `{{ ${String(params.reference ?? '')} }}`,
      max: Number(params.max ?? 50),
      interpolation: { escapeValue: false },
    });
  };
}

/**
 * Returns a function that turns an error thrown by a WorkflowsApi call into a
 * message for the user.
 *
 * @param serviceName Turns a service id into its name, for `connection_required`.
 */
export function useWorkflowsErrorMessage(
  serviceName: (id: string) => string = (id) => id,
) {
  const { t } = useTranslation();
  return (error: unknown): string => {
    const code = workflowsErrorCode(error);
    if (code === 'connection_required' && error instanceof WorkflowsError) {
      return t('workflows.errors.connection_required', {
        services: error.services.map(serviceName).join(', '),
      });
    }
    return t(`workflows.errors.${code}`);
  };
}
