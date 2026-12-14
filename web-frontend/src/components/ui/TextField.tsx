import {
  Input,
  Label,
  Text,
  TextField as AriaTextField,
  type TextFieldProps as AriaTextFieldProps,
  type ValidationResult,
} from 'react-aria-components';
import { controlClass, descriptionClass, labelClass } from './fieldStyles';
import { FieldErrorMessage } from './FieldErrorMessage';

export interface TextFieldProps extends AriaTextFieldProps {
  label: string;
  description?: string;
  errorMessage?: string | ((validation: ValidationResult) => string);
  placeholder?: string;
}

/** Label, input, help text and error message, linked together for screen readers. */
export function TextField({
  label,
  description,
  errorMessage,
  placeholder,
  className,
  ...props
}: TextFieldProps) {
  return (
    <AriaTextField
      {...props}
      className={`flex flex-col gap-1.5 ${className ?? ''}`}
    >
      <Label className={labelClass}>{label}</Label>
      <Input placeholder={placeholder} className={controlClass} />
      {description && (
        <Text slot="description" className={descriptionClass}>
          {description}
        </Text>
      )}
      <FieldErrorMessage>{errorMessage}</FieldErrorMessage>
    </AriaTextField>
  );
}
