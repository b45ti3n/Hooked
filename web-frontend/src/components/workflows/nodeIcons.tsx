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
  if (node.type === 'condition') {
    return (
      <Tile color="var(--flow-text)">
        <BranchIcon />
      </Tile>
    );
  }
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
