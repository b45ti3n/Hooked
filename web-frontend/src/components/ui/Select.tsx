import {
  Button,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Select as AriaSelect,
  SelectValue,
  Text,
  type Key,
  type SelectProps as AriaSelectProps,
} from 'react-aria-components';
import {
  controlClass,
  descriptionClass,
  labelClass,
  listItemClass,
  popoverClass,
} from './fieldStyles';
import { FieldErrorMessage } from './FieldErrorMessage';
import { CheckMarkIcon, ChevronDownIcon } from './icons';

export interface SelectOption {
  id: Key;
  label: string;
}

export interface SelectProps extends Omit<
  AriaSelectProps<SelectOption>,
  'children'
> {
  label: string;
  options: SelectOption[];
  description?: string;
  errorMessage?: string;
  /** Hide the label visually but keep it for screen readers. */
  hideLabel?: boolean;
}

/** Accessible dropdown: arrow keys, type-ahead and screen-reader support built in. */
export function Select({
  label,
  options,
  description,
  errorMessage,
  hideLabel = false,
  className,
  ...props
}: SelectProps) {
  return (
    <AriaSelect
      {...props}
      className={`flex flex-col gap-1.5 ${className ?? ''}`}
    >
      <Label className={hideLabel ? 'sr-only' : labelClass}>{label}</Label>
      <Button
        className={`${controlClass} flex cursor-default items-center justify-between gap-2 text-left`}
      >
        {/* Only the label: by default the selected item's whole content is copied
            here, its check mark included, which (an svg is a block) would make
            a second line under the text. */}
        <SelectValue className="truncate data-[placeholder]:text-muted">
          {({ isPlaceholder, selectedText, defaultChildren }) =>
            isPlaceholder ? defaultChildren : selectedText
          }
        </SelectValue>
        <ChevronDownIcon className="size-4 text-muted" />
      </Button>
      {description && (
        <Text slot="description" className={descriptionClass}>
          {description}
        </Text>
      )}
      <FieldErrorMessage>{errorMessage}</FieldErrorMessage>
      <Popover className={`min-w-(--trigger-width) ${popoverClass}`}>
        <ListBox
          items={options}
          className="max-h-60 overflow-auto p-1 outline-none"
        >
          {(option) => (
            <ListBoxItem
              id={option.id}
              textValue={option.label}
              className={`group flex items-center justify-between gap-3 ${listItemClass}`}
            >
              {option.label}
              <CheckMarkIcon className="invisible size-4 text-accent group-data-[selected]:visible" />
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}
