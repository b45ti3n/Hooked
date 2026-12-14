import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../motion';
import { swellGate, type SwellGate } from '../../workflows/swell';

/** Three layers of the same wave, the lower ones a little late. */
const LAYERS = [
  { height: '80%', opacity: 0.1, delay: 0 },
  { height: '62%', opacity: 0.1, delay: 220 },
  { height: '44%', opacity: 0.12, delay: 420 },
];

/** Out of the box on the left, where the wave rests, to out on the right. */
const CROSSING = [
  { transform: 'translateX(-101%)' },
  { transform: 'translateX(70%)' },
];
const CROSSING_MS = 3400;

/**
 * A wave that crosses the screen once, behind the content, when a workflow
 * runs. Decorative: the run's status is also written on its card. Its parent
 * needs `isolate`, so the wave stays above the parent's background.
 *
 * Nothing tells the app that a run started yet, so the pages pass null. To
 * turn the wave on, pass the id of the latest run that started.
 *
 * @param runId The run to show; a new id plays the wave.
 * @param className Placement of the box the wave crosses.
 * @param gate Limits how often it plays. Only tests need their own.
 */
export function RunSwell({
  runId,
  className,
  gate = swellGate,
}: {
  runId: string | null;
  className: string;
  gate?: SwellGate;
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!runId || prefersReducedMotion() || !gate.claim(runId)) return;
    const layers = box.current?.querySelectorAll('svg') ?? [];
    layers.forEach((layer, i) => {
      layer.animate(CROSSING, {
        duration: CROSSING_MS,
        delay: LAYERS[i].delay,
        easing: 'cubic-bezier(0.35, 0.1, 0.6, 0.95)',
      });
    });
  }, [runId, gate]);

  return (
    <div
      ref={box}
      aria-hidden="true"
      className={`pointer-events-none -z-10 overflow-hidden ${className}`}
    >
      {LAYERS.map(({ height, opacity }) => (
        <svg
          key={height}
          viewBox="0 0 1200 300"
          preserveAspectRatio="none"
          className="absolute bottom-0 left-0 w-[150%] fill-wave"
          style={{ height, opacity, ...CROSSING[0] }}
        >
          <path d="M0 300C180 296 300 262 430 170C530 98 610 40 700 40C800 40 830 120 890 190C950 258 1060 294 1200 300Z" />
        </svg>
      ))}
    </div>
  );
}
