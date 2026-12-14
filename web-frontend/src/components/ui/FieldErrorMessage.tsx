import {
  composeRenderProps,
  FieldError,
  type FieldErrorProps,
} from 'react-aria-components';
import { errorClass } from './fieldStyles';
import { AlertIcon } from './icons';

/**
 * The error under a field: an icon and the message, so it doesn't rely on
 * colour alone. Without `children`, shows the field's own validation errors.
 */
export function FieldErrorMessage({ children, ...props }: FieldErrorProps) {
  return (
    <FieldError {...props} className={errorClass}>
      {composeRenderProps(children, (message, { defaultChildren }) => (
        <>
          <AlertIcon className="mt-0.5 size-4" />
          <span className="min-w-0">{message ?? defaultChildren}</span>
        </>
      ))}
    </FieldError>
  );
}
