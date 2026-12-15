import type { ReactNode } from 'react';
import {
  Switch as AriaSwitch,
  type SwitchProps as AriaSwitchProps,
} from 'react-aria-components';

export interface SwitchProps extends Omit<AriaSwitchProps, 'children'> {
  /** Visible label, after the track. Without it, pass `aria-label`. */
  children?: ReactNode;
}

/**
 * An on / off switch: teal and to the right when on, so the state shows by
 * position as well as colour.
 */
export function Switch({ children, className, ...props }: SwitchProps) {
  return (
    <AriaSwitch
      {...props}
      className={`group flex min-h-11 cursor-pointer items-center gap-2 text-sm outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 ${className ?? ''}`}
    >
      <span
        className={`flex h-7 w-12 shrink-0 items-center rounded-full border border-border bg-subtle p-[3px] transition-colors group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-offset-2 group-data-[focus-visible]:outline-focus group-data-[selected]:border-live group-data-[selected]:bg-live`}
      >
        <span className="size-5 rounded-full bg-border transition-[translate,background-color] duration-200 ease-[cubic-bezier(0.3,1.5,0.6,1)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-surface" />
      </span>
      {children}
    </AriaSwitch>
  );
}
