import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button as AriaButton,
  Checkbox,
  CheckboxGroup,
  ComboBox,
  Header,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Menu,
  MenuItem,
  MenuSection,
  MenuTrigger,
  Popover,
  Text,
  TextArea,
  TextField as AriaTextField,
} from 'react-aria-components';
import type { ParamSchema, ParamsSchema } from '../../services';
import type { Reference } from '../../workflows/graph';
import {
  controlClass,
  descriptionClass,
  labelClass,
  linkClass,
  listItemClass,
  popoverClass,
} from '../ui/fieldStyles';
import { FieldErrorMessage } from '../ui/FieldErrorMessage';
import { ChevronDownIcon, RefreshIcon } from '../ui/icons';
import { Select } from '../ui/Select';
import { useParamOptions, type OptionsState } from './useParamOptions';

/**
 * Inserts `text` into `value` where the caret of `input` is, or at the end.
 *
 * @returns The new value and where the caret goes.
 */
function insertAt(
  value: string,
  text: string,
  input: HTMLInputElement | HTMLTextAreaElement | null,
): { value: string; caret: number } {
  const start = input?.selectionStart ?? value.length;
  const end = input?.selectionEnd ?? value.length;
  return {
    value: value.slice(0, start) + text + value.slice(end),
    caret: start + text.length,
  };
}

/** Menu of the values earlier nodes publish, grouped by node. */
function InsertValueMenu({
  field,
  references,
  nodeLabel,
  onInsert,
}: {
  field: string;
  references: Reference[];
  nodeLabel: (nodeId: string) => string;
  onInsert: (template: string) => void;
}) {
  const { t } = useTranslation();
  const groups = [...new Set(references.map((r) => r.nodeId))];
  return (
    <MenuTrigger>
      <AriaButton
        // Not the trigger of a ComboBox it may sit in.
        slot={null}
        aria-label={t('workflows.inspector.insertInto', { field })}
        className="flex h-7 min-w-7 cursor-default items-center justify-center rounded-md px-1.5 font-mono text-xs font-medium text-accent outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus data-[hovered]:bg-subtle"
      >
        {'{ }'}
      </AriaButton>
      <Popover placement="bottom end" className={`w-72 ${popoverClass}`}>
        {references.length === 0 ? (
          <p className="p-3 text-sm text-muted">
            {t('workflows.inspector.noValues')}
          </p>
        ) : (
          <Menu
            aria-label={t('workflows.inspector.insert')}
            onAction={(key) => onInsert(String(key))}
            className="max-h-72 overflow-auto p-1 outline-none"
          >
            {groups.map((nodeId) => (
              <MenuSection key={nodeId} className="mb-1">
                <Header className="px-3 pt-2 pb-1 text-xs font-semibold text-muted">
                  {nodeLabel(nodeId)}
                </Header>
                {references
                  .filter((r) => r.nodeId === nodeId)
                  .map((r) => (
                    <MenuItem
                      key={r.template}
                      id={r.template}
                      textValue={`${nodeId}.${r.key}`}
                      className="flex cursor-default flex-col rounded-md px-3 py-1.5 outline-none data-[focused]:bg-subtle"
                    >
                      <span className="font-mono text-xs">
                        {nodeId}.{r.key}
                      </span>
                      {r.description && (
                        <span className="text-xs text-muted">
                          {r.description}
                        </span>
                      )}
                    </MenuItem>
                  ))}
              </MenuSection>
            ))}
          </Menu>
        )}
      </Popover>
    </MenuTrigger>
  );
}

export interface TemplateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  references: Reference[];
  nodeLabel: (nodeId: string) => string;
  description?: string;
  error?: string;
  multiline?: boolean;
  isRequired?: boolean;
}

/**
 * A text field that can hold `{{ node.key }}` references, with a menu to
 * insert them at the caret.
 */
export function TemplateField({
  label,
  value,
  onChange,
  references,
  nodeLabel,
  description,
  error,
  multiline = false,
  isRequired = false,
}: TemplateFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const insert = (template: string) => {
    const element = multiline ? areaRef.current : inputRef.current;
    const next = insertAt(value, template, element);
    onChange(next.value);
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
  };

  return (
    <AriaTextField
      value={value}
      onChange={onChange}
      isInvalid={!!error}
      isRequired={isRequired}
      validationBehavior="aria"
      className="flex flex-col gap-1.5"
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <Label className={labelClass}>{label}</Label>
        <InsertValueMenu
          field={label}
          references={references}
          nodeLabel={nodeLabel}
          onInsert={insert}
        />
      </div>
      {multiline ? (
        <TextArea
          ref={areaRef}
          rows={4}
          className={`${controlClass} resize-y`}
        />
      ) : (
        <Input ref={inputRef} className={controlClass} />
      )}
      {description && (
        <Text slot="description" className={descriptionClass}>
          {description}
        </Text>
      )}
      <FieldErrorMessage>{error}</FieldErrorMessage>
    </AriaTextField>
  );
}

/** The line under a field with `x-options` that says why there is no list. */
function OptionsHint({
  state,
  serviceName,
  siblings,
  onRetry,
}: {
  state: OptionsState;
  serviceName: string;
  siblings: ParamsSchema['properties'];
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const retry = (
    <AriaButton
      slot={null}
      onPress={onRetry}
      className={`ml-1 cursor-default ${linkClass} data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus data-[hovered]:text-accent-hover`}
    >
      {t('workflows.inspector.options.retry')}
    </AriaButton>
  );
  switch (state.status) {
    case 'waiting':
      return (
        <p className={descriptionClass}>
          {t('workflows.inspector.options.waiting', {
            fields: state.missing
              .map((name) => siblings[name]?.title ?? name)
              .join(', '),
          })}
        </p>
      );
    case 'loading':
      return (
        <output className={`block ${descriptionClass}`}>
          {t('workflows.inspector.options.loading')}
        </output>
      );
    case 'error':
      if (state.code === 'connection_required') {
        return (
          <p className={descriptionClass}>
            <Link to="/services" className={linkClass}>
              {t('workflows.inspector.options.connect', {
                service: serviceName,
              })}
            </Link>
          </p>
        );
      }
      return (
        <p className={descriptionClass} role="alert">
          {t(
            state.code === 'forbidden'
              ? 'workflows.inspector.options.forbidden'
              : 'workflows.inspector.options.failed',
          )}
          {retry}
        </p>
      );
    default:
      return null;
  }
}

export interface OptionsFieldProps {
  label: string;
  value: string;
  onChange: (value: string | undefined) => void;
  /** The service whose account the choices come from. */
  serviceId: string;
  serviceName: string;
  schema: ParamSchema;
  /** The node's params and their schemas, for `x-options-params`. */
  params: Record<string, unknown>;
  siblings: ParamsSchema['properties'];
  references: Reference[];
  nodeLabel: (nodeId: string) => string;
  error?: string;
  isRequired?: boolean;
}

/**
 * A field whose choices come from the user's account (`x-options`), such as
 * a Discord server or channel: a list to filter and pick from, that also
 * takes any text or a `{{ node.key }}` reference. The param gets the choice's
 * value (an id) and the user sees its label.
 */
export function OptionsField({
  label,
  value,
  onChange,
  serviceId,
  serviceName,
  schema,
  params,
  siblings,
  references,
  nodeLabel,
  error,
  isRequired = false,
}: OptionsFieldProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const { state, reload } = useParamOptions(serviceId, schema, params);
  const options = state.status === 'ready' ? state.options : [];
  const selected = options.find((option) => option.value === value);

  const setText = (text: string) => {
    const match = options.find(
      (option) => option.label.toLowerCase() === text.trim().toLowerCase(),
    );
    onChange(match ? match.value : text === '' ? undefined : text);
  };
  const insert = (template: string) => {
    const next = insertAt(value, template, inputRef.current);
    onChange(next.value);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  return (
    <ComboBox
      items={options}
      inputValue={selected?.label ?? value}
      onInputChange={setText}
      selectedKey={selected ? selected.value : null}
      onSelectionChange={(key) => key !== null && onChange(String(key))}
      allowsCustomValue
      allowsEmptyCollection={state.status === 'ready'}
      isInvalid={!!error}
      isRequired={isRequired}
      validationBehavior="aria"
      className="flex flex-col gap-1.5"
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <Label className={labelClass}>{label}</Label>
        <div className="flex items-center gap-1">
          {state.status === 'ready' && (
            <AriaButton
              slot={null}
              onPress={reload}
              aria-label={t('workflows.inspector.options.reload', {
                field: label,
              })}
              className="flex size-7 cursor-default items-center justify-center rounded-md text-accent outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus data-[hovered]:bg-subtle"
            >
              <RefreshIcon className="size-3.5" />
            </AriaButton>
          )}
          <InsertValueMenu
            field={label}
            references={references}
            nodeLabel={nodeLabel}
            onInsert={insert}
          />
        </div>
      </div>
      <div className="relative">
        <Input
          ref={inputRef}
          placeholder={
            state.status === 'ready'
              ? t('workflows.inspector.options.placeholder')
              : undefined
          }
          className={`${controlClass} !pr-9`}
        />
        <AriaButton
          aria-label={t('workflows.inspector.options.show', { field: label })}
          className="absolute inset-y-0 right-0 flex w-9 cursor-default items-center justify-center rounded-r-control text-muted outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus data-[hovered]:text-text"
        >
          <ChevronDownIcon />
        </AriaButton>
      </div>
      {schema.description && (
        <Text slot="description" className={descriptionClass}>
          {schema.description}
        </Text>
      )}
      <OptionsHint
        state={state}
        serviceName={serviceName}
        siblings={siblings}
        onRetry={reload}
      />
      <FieldErrorMessage>{error}</FieldErrorMessage>
      <Popover className={`min-w-(--trigger-width) ${popoverClass}`}>
        <ListBox
          className="max-h-60 overflow-auto p-1 outline-none"
          renderEmptyState={() => (
            <p className="px-3 py-2 text-sm text-muted">
              {t('workflows.inspector.options.empty')}
            </p>
          )}
        >
          {(option: { value: string; label: string }) => (
            <ListBoxItem
              id={option.value}
              textValue={option.label}
              className={listItemClass}
            >
              {option.label}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
}

/**
 * One input of a params form, picked from the parameter's JSON Schema: a
 * list from the user's account for `x-options`, a dropdown for an `enum`, checkboxes for an array of `enum`, yes / no for a
 * boolean, a number field for a number, and a text field that takes
 * references for anything else.
 */
export function ParamField({
  name,
  schema,
  value,
  onChange,
  isRequired,
  error,
  references,
  nodeLabel,
  serviceId,
  serviceName,
  params,
  siblings,
}: {
  name: string;
  schema: ParamSchema;
  value: unknown;
  onChange: (value: unknown) => void;
  isRequired: boolean;
  error?: string;
  references: Reference[];
  nodeLabel: (nodeId: string) => string;
  /** The node's service, where `x-options` choices come from. */
  serviceId: string;
  serviceName: string;
  /** The node's params, for `x-options-params`. */
  params: Record<string, unknown>;
  /** The schemas of the node's params, to name them in hints. */
  siblings: ParamsSchema['properties'];
}) {
  const { t } = useTranslation();
  const label = schema.title ?? name;

  if (schema['x-options']) {
    return (
      <OptionsField
        label={label}
        value={typeof value === 'string' ? value : ''}
        onChange={onChange}
        serviceId={serviceId}
        serviceName={serviceName}
        schema={schema}
        params={params}
        siblings={siblings}
        references={references}
        nodeLabel={nodeLabel}
        error={error}
        isRequired={isRequired}
      />
    );
  }

  if (schema.type === 'array' && schema.items?.enum) {
    return (
      <CheckboxGroup
        value={Array.isArray(value) ? (value as string[]) : []}
        onChange={onChange}
        isInvalid={!!error}
        isRequired={isRequired}
        validationBehavior="aria"
        className="flex flex-col gap-1.5"
      >
        <Label className={labelClass}>{label}</Label>
        <div className="flex flex-wrap gap-1.5">
          {schema.items.enum.map((option) => (
            <Checkbox
              key={option}
              value={option}
              className="min-h-7 cursor-default rounded-full border border-border px-3 py-1 text-xs font-semibold transition-colors outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-focus data-[hovered]:bg-subtle data-[selected]:border-accent data-[selected]:bg-accent data-[selected]:text-accent-contrast"
            >
              {option}
            </Checkbox>
          ))}
        </div>
        {schema.description && (
          <Text slot="description" className={descriptionClass}>
            {schema.description}
          </Text>
        )}
        <FieldErrorMessage>{error}</FieldErrorMessage>
      </CheckboxGroup>
    );
  }

  if (schema.enum || schema.type === 'boolean') {
    const options = schema.enum
      ? schema.enum.map((option) => ({ id: option, label: option }))
      : [
          { id: 'true', label: t('workflows.inspector.yes') },
          { id: 'false', label: t('workflows.inspector.no') },
        ];
    return (
      <Select
        label={label}
        options={options}
        selectedKey={value === undefined || value === '' ? null : String(value)}
        onSelectionChange={(key) =>
          onChange(schema.type === 'boolean' ? key === 'true' : key)
        }
        isRequired={isRequired}
        isInvalid={!!error}
        errorMessage={error}
        description={schema.description}
        validationBehavior="aria"
      />
    );
  }

  if (schema.type === 'integer' || schema.type === 'number') {
    return (
      <AriaTextField
        value={value === undefined || value === null ? '' : String(value)}
        onChange={(text) => {
          const number = Number(text);
          onChange(
            text.trim() === ''
              ? undefined
              : Number.isFinite(number)
                ? number
                : text,
          );
        }}
        inputMode={schema.type === 'integer' ? 'numeric' : 'decimal'}
        isInvalid={!!error}
        isRequired={isRequired}
        validationBehavior="aria"
        className="flex flex-col gap-1.5"
      >
        <Label className={labelClass}>{label}</Label>
        <Input
          type="number"
          min={schema.minimum}
          max={schema.maximum}
          step={schema.type === 'integer' ? 1 : 'any'}
          className={controlClass}
        />
        {schema.description && (
          <Text slot="description" className={descriptionClass}>
            {schema.description}
          </Text>
        )}
        <FieldErrorMessage>{error}</FieldErrorMessage>
      </AriaTextField>
    );
  }

  return (
    <TemplateField
      label={label}
      value={typeof value === 'string' ? value : ''}
      onChange={onChange}
      references={references}
      nodeLabel={nodeLabel}
      description={schema.description}
      error={error}
      multiline={schema['x-multiline']}
      isRequired={isRequired}
    />
  );
}
