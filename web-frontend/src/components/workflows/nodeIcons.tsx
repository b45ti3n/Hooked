import type { ReactNode } from 'react';
import type { ServiceDefinition } from '../../services';
import { ServiceIcon } from '../ServiceIcon';
import { Icon, PlusIcon } from '../ui/icons';
import type { WorkflowNode } from '../../workflows';

const BranchIcon = () => (
  <Icon>
    <circle cx="6" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="9" r="3" />
    <path d="M6 9v6" />
    <path d="M18 12a6 6 0 0 1-6 6H9" />
  </Icon>
);

const ZapIcon = () => (
  <Icon>
    <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />
  </Icon>
);

const SendIcon = () => (
  <Icon>
    <path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z" />
    <path d="m21.854 2.147-10.94 10.939" />
  </Icon>
);

const BoxIcon = () => (
  <Icon>
    <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
    <path d="m3.3 7 8.7 5 8.7-5" />
    <path d="M12 22V12" />
  </Icon>
);

export const CheckIcon = () => (
  <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4.5">
    <circle cx="10" cy="10" r="10" fill="currentColor" />
    <path
      d="m6 10.5 2.5 2.5L14 7.5"
      fill="none"
      stroke="var(--color-flow-node)"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** A square tile washed with `color`, holding `children`. */
function Tile({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-control"
      style={{
        color,
        backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`,
      }}
    >
      {children}
    </span>
  );
}

/**
 * The glyph of a kind of node, in the accent colour, for the categories of
 * the node picker. It sits on the category's own tile, so it has none.
 */
export function KindGlyph({
  kind,
}: {
  kind: 'trigger' | 'reaction' | 'condition';
}) {
  return (
    <span aria-hidden="true" className="text-accent [&>svg]:size-6">
      {kind === 'trigger' ? (
        <ZapIcon />
      ) : kind === 'reaction' ? (
        <SendIcon />
      ) : (
        <BranchIcon />
      )}
    </span>
  );
}

/** The tile of a condition, wherever one is drawn. */
export function ConditionTile() {
  return (
    <Tile color="var(--flow-text)">
      <BranchIcon />
    </Tile>
  );
}

/**
 * The icon tile of a node. A trigger or reaction shows its service's logo and
 * colour, both from the catalogue: the frontend knows no service. Only what
 * isn't a service has an icon of its own: a condition, a node with no service
 * chosen yet, and a service the catalogue no longer has.
 *
 * @param node The node.
 * @param service Its service in the catalogue, when it has one.
 */
export function NodeTile({
  node,
  service,
}: {
  node: WorkflowNode;
  service?: ServiceDefinition;
}) {
  if (node.type === 'condition') return <ConditionTile />;
  if (service) return <ServiceIcon icon={service.icon} size="sm" />;
  return (
    <Tile color="var(--flow-muted)">
      {!node.service ? (
        node.type === 'trigger' ? (
          <ZapIcon />
        ) : (
          <PlusIcon />
        )
      ) : (
        <BoxIcon />
      )}
    </Tile>
  );
}
