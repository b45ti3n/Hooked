import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSwellGate } from '../../workflows/swell';
import { RunSwell } from './RunSwell';

const LAYERS = 3;
const animate = vi.fn<Element['animate']>();

// jsdom has no Web Animations.
beforeEach(() => {
  animate.mockClear();
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: animate,
  });
});
afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate');
  vi.unstubAllGlobals();
});

function setup(runId: string | null) {
  const gate = createSwellGate();
  const ui = (id: string | null) => (
    <RunSwell runId={id} className="absolute inset-0" gate={gate} />
  );
  const { rerender } = render(ui(runId));
  return (id: string | null) => rerender(ui(id));
}

describe('RunSwell', () => {
  it('plays once when a run starts', () => {
    const update = setup(null);
    expect(animate).not.toHaveBeenCalled();

    update('run-1');
    update('run-1');
    expect(animate).toHaveBeenCalledTimes(LAYERS);
  });

  it('stays still when the user asks for less motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    setup('run-1');
    expect(animate).not.toHaveBeenCalled();
  });
});
