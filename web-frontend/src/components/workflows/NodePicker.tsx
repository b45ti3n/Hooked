import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Autocomplete,
  Button,
  Dialog,
  Header,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  ListBoxSection,
  Popover,
  SearchField,
  Text,
  type Key,
  type PopoverProps,
} from 'react-aria-components';
import type { ServiceDefinition } from '../../services';
import {
  matchesQuery,
  type NodeChoice,
  type NodeChoiceEntry,
} from '../../workflows/graph';
import { ServiceIcon } from '../ServiceIcon';
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from '../ui/icons';
import { ConditionTile, KindGlyph } from './nodeIcons';

type Kind = NodeChoice['kind'];

/** The kinds of node, in the order the picker shows them. */
const KINDS: readonly Kind[] = ['trigger', 'reaction', 'condition'];

/** What the list is narrowed to: one kind, one service, or everything. */
type Scope = { kind: Kind } | { service: string } | null;

/** Keys of the browse items, apart from the keys of the nodes. */
const KIND_KEY = 'scope:kind:';
const SERVICE_KEY = 'scope:service:';

export interface NodePickerProps {
  /** What it opens next to. */
  triggerRef: RefObject<Element | null>;
  placement?: PopoverProps['placement'];
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** The nodes the user may add here, from `nodeChoices`. */
  entries: NodeChoiceEntry[];
  onPick: (choice: NodeChoice) => void;
}

/**
 * A search overlay to add a node. Before anything is typed, it shows
 * categories: the kinds of node (triggers, reactions, logic) in a row, then
 * the services that have nodes to add. Choosing one lists its nodes. Typing
 * searches every node the workflow can still take (or those of the category
 * open): a service name, such as `discord`, keeps all of its nodes, and
 * several words keep the nodes that have them all.
 *
 * Arrow keys move through the list while the field keeps focus, Enter opens a
 * category or adds the node, Backspace in the empty field goes back to the
 * categories, and Escape clears the field, then closes.
 */
export function NodePicker({
  triggerRef,
  placement = 'bottom start',
  isOpen,
  onOpenChange,
  entries,
  onPick,
}: NodePickerProps) {
  const { t } = useTranslation();
  return (
    <Popover
      triggerRef={triggerRef}
      placement={placement}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      offset={6}
      // `nokey`: React Flow ignores keys pressed in here. The list replays the
      // field's keys on its items, which aren't inputs, so React Flow would
      // otherwise take Backspace for "delete the selected node" and cancel it.
      className="nokey flex max-h-[min(34rem,var(--popover-available-height,34rem))] w-[min(30rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-card border border-line bg-surface text-text shadow-xl shadow-scrim/25 outline-none data-[entering]:animate-dialog-in data-[exiting]:animate-dialog-out"
    >
      <Dialog
        aria-label={t('workflows.picker.title')}
        className="flex min-h-0 flex-col outline-none"
      >
        <PickerBody
          entries={entries}
          onPick={(choice) => {
            onOpenChange(false);
            onPick(choice);
          }}
        />
      </Dialog>
    </Popover>
  );
}

/** The inside of the picker: mounted on each opening, so it opens on the categories. */
function PickerBody({
  entries,
  onPick,
}: Pick<NodePickerProps, 'entries' | 'onPick'>) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus({ preventScroll: true }), []);

  const kindTitle = (kind: Kind) =>
    ({
      trigger: t('workflows.picker.triggers'),
      reaction: t('workflows.picker.reactions'),
      condition: t('workflows.picker.logic'),
    })[kind];
  const kinds = KINDS.filter((kind) =>
    entries.some((e) => e.choice.kind === kind),
  );
  const services = [
    ...new Map(
      entries.flatMap((e) => (e.service ? [[e.service.id, e.service]] : [])),
    ).values(),
  ] as ServiceDefinition[];

  const scoped = entries.filter((e) =>
    !scope
      ? true
      : 'kind' in scope
        ? e.choice.kind === scope.kind
        : e.service?.id === scope.service,
  );
  const browsing = !scope && query.trim() === '';
  const scopeTitle = !scope
    ? undefined
    : 'kind' in scope
      ? kindTitle(scope.kind)
      : services.find((s) => s.id === scope.service)?.name;

  const open = (next: Scope) => {
    setScope(next);
    setQuery('');
    inputRef.current?.focus({ preventScroll: true });
  };
  const onAction = (key: Key) => {
    const id = String(key);
    if (id.startsWith(KIND_KEY)) {
      open({ kind: id.slice(KIND_KEY.length) as Kind });
      return;
    }
    if (id.startsWith(SERVICE_KEY)) {
      open({ service: id.slice(SERVICE_KEY.length) });
      return;
    }
    const entry = entries.find((e) => e.key === id);
    if (entry) onPick(entry.choice);
  };

  /** Counts of what a service offers, such as `2 triggers · 3 reactions`. */
  const serviceCounts = (serviceId: string) => {
    const of = (kind: Kind) =>
      entries.filter(
        (e) => e.service?.id === serviceId && e.choice.kind === kind,
      ).length;
    const triggers = of('trigger');
    const reactions = of('reaction');
    return [
      triggers > 0 && t('workflows.picker.triggerCount', { count: triggers }),
      reactions > 0 &&
        t('workflows.picker.reactionCount', { count: reactions }),
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const sections = KINDS.map((kind) => ({
    kind,
    entries: scoped.filter((e) => e.choice.kind === kind),
  })).filter((section) => section.entries.length > 0);

  return (
    <Autocomplete
      inputValue={query}
      onInputChange={setQuery}
      filter={matchesQuery}
    >
      <div className="flex flex-col gap-2 px-2 pt-2 pb-1">
        {scope && (
          <div className="grid h-8 grid-cols-[1fr_auto_1fr] items-center gap-2">
            <Button
              aria-label={t('workflows.picker.back')}
              onPress={() => open(null)}
              className="flex h-8 cursor-pointer items-center gap-0.5 justify-self-start rounded-lg pr-2 pl-1 text-sm font-semibold text-accent outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus data-[hovered]:bg-subtle"
            >
              <ChevronLeftIcon className="size-4.5" />
              {t('workflows.picker.categories')}
            </Button>
            <span className="truncate text-sm font-bold">{scopeTitle}</span>
          </div>
        )}
        <SearchField
          className="relative flex items-center"
          onKeyDown={(event) => {
            if (event.key === 'Backspace' && query === '' && scope) {
              setScope(null);
            } else {
              event.continuePropagation();
            }
          }}
        >
          <Label className="sr-only">{t('workflows.picker.search')}</Label>
          <SearchIcon className="pointer-events-none absolute left-3 size-4 text-muted" />
          <Input
            ref={inputRef}
            placeholder={
              scopeTitle
                ? t('workflows.picker.searchIn', { name: scopeTitle })
                : t('workflows.picker.placeholder')
            }
            className="h-10 w-full rounded-control bg-subtle pr-3 pl-9 text-sm text-text outline-none placeholder:text-muted data-[focused]:ring-2 data-[focused]:ring-accent/60 data-[hovered]:bg-subtle-hover [&::-webkit-search-cancel-button]:hidden"
          />
        </SearchField>
      </div>

      <ListBox
        aria-label={scopeTitle ?? t('workflows.picker.list')}
        onAction={onAction}
        renderEmptyState={() => (
          <p className="px-4 py-10 text-center text-sm text-muted">
            {t('workflows.picker.empty')}
          </p>
        )}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 outline-none"
      >
        {browsing ? (
          <>
            <ListBoxSection
              id="section:categories"
              aria-label={t('workflows.picker.categories')}
              className="grid gap-2 pt-2"
              style={{
                gridTemplateColumns: `repeat(${kinds.length}, minmax(0, 1fr))`,
              }}
            >
              {kinds.map((kind) => (
                <ListBoxItem
                  key={kind}
                  id={`${KIND_KEY}${kind}`}
                  textValue={kindTitle(kind)}
                  className="flex min-h-22 cursor-pointer flex-col items-center justify-center gap-2 rounded-control bg-subtle px-2 py-3 text-center transition-colors outline-none data-[focus-visible]:outline-3 data-[focus-visible]:outline-focus data-[focused]:bg-subtle-hover data-[hovered]:bg-subtle-hover"
                >
                  <KindGlyph kind={kind} />
                  <Text
                    slot="label"
                    className="truncate text-sm font-semibold text-text"
                  >
                    {kindTitle(kind)}
                  </Text>
                </ListBoxItem>
              ))}
            </ListBoxSection>
            <ListBoxSection
              id="section:services"
              aria-label={t('workflows.picker.services')}
              className="relative mt-3 pt-3 before:absolute before:inset-x-2 before:top-0 before:h-px before:bg-line"
            >
              {services.map((service) => (
                <ListBoxItem
                  key={service.id}
                  id={`${SERVICE_KEY}${service.id}`}
                  textValue={service.name}
                  className={itemClass}
                >
                  <ServiceIcon icon={service.icon} size="sm" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <Text
                      slot="label"
                      className="truncate text-sm font-semibold text-text"
                    >
                      {service.name}
                    </Text>
                    <Text
                      slot="description"
                      className="truncate text-xs text-muted"
                    >
                      {serviceCounts(service.id)}
                    </Text>
                  </span>
                  <ChevronRightIcon className="size-4 text-muted" />
                </ListBoxItem>
              ))}
            </ListBoxSection>
          </>
        ) : (
          sections.map((section) => (
            <ListBoxSection
              key={section.kind}
              id={`section:${section.kind}`}
              className="pt-2"
            >
              {sections.length > 1 && (
                <Header className={headerClass}>
                  {kindTitle(section.kind)}
                </Header>
              )}
              {section.entries.map((entry) => (
                <EntryItem
                  key={entry.key}
                  entry={entry}
                  showService={!(scope && 'service' in scope)}
                />
              ))}
            </ListBoxSection>
          ))
        )}
      </ListBox>
    </Autocomplete>
  );
}

/**
 * A section title: small, secondary, aligned with the rows' content. It sticks
 * to the very top of the list, which has no top padding for it to leave a gap
 * in, and its opaque background hides the rows scrolling under it.
 */
const headerClass =
  'sticky top-0 z-10 bg-surface px-2 pt-1 pb-1.5 text-xs font-semibold text-muted';
/** A row: 48 px tall, a 32 px logo, its text on the same left edge as the titles. */
const itemClass =
  'flex min-h-12 cursor-pointer items-center gap-3 rounded-control px-2 py-1.5 transition-colors outline-none data-[focused]:bg-subtle data-[hovered]:bg-subtle';

/**
 * One node to add: its logo, its name, and its description, after its
 * service when the list mixes services. Its kind is the title of its section.
 */
function EntryItem({
  entry,
  showService,
}: {
  entry: NodeChoiceEntry;
  showService: boolean;
}) {
  const { t } = useTranslation();
  const kind = t(`workflows.node.${entry.choice.kind}`);
  return (
    <ListBoxItem
      id={entry.key}
      textValue={[entry.service?.name, entry.name, kind]
        .filter(Boolean)
        .join(' ')}
      className={itemClass}
    >
      {entry.service ? (
        <ServiceIcon icon={entry.service.icon} size="sm" />
      ) : (
        <ConditionTile />
      )}
      <span className="flex min-w-0 flex-col">
        <Text slot="label" className="truncate text-sm font-semibold text-text">
          {entry.name}
        </Text>
        <Text slot="description" className="truncate text-xs text-muted">
          {entry.service && showService
            ? `${entry.service.name} · ${entry.description}`
            : entry.description}
        </Text>
      </span>
    </ListBoxItem>
  );
}
