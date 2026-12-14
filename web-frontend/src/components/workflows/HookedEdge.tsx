import { BaseEdge, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../motion';
import { useEditor } from './editorContext';

/** How far the slack line hangs when it is caught, in px. */
const SLACK = 46;
const TIGHTEN_MS = 1000;
/** Points the line is drawn through while it moves. */
const STEPS = 40;

/** Slack left after `ms`: it swings around the tight line, less and less. */
function slackAt(ms: number): number {
  const s = ms / 1000;
  return SLACK * Math.exp(-5.5 * s) * Math.cos(16 * s);
}

/**
 * A link between two nodes: right-angled, with rounded corners. Right after
 * the user makes it, it starts slack and pulls tight.
 */
export function HookedEdge({
  id,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  interactionWidth,
}: EdgeProps) {
  const { caught } = useEditor();
  const group = useRef<SVGGElement>(null);
  const played = useRef(0);
  const [path] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 10,
  });
  const catchCount = caught?.edgeId === id ? caught.count : 0;

  useEffect(() => {
    const line = group.current?.querySelector<SVGPathElement>(
      '.react-flow__edge-path',
    );
    if (!line) return;
    // A move of the node mid-swing ends the swing on the new path.
    line.setAttribute('d', path);
    if (catchCount === 0 || played.current === catchCount) return;
    if (prefersReducedMotion() || !line.getTotalLength) return;

    const length = line.getTotalLength();
    const points = Array.from({ length: STEPS + 1 }, (_, i) =>
      line.getPointAtLength((length * i) / STEPS),
    );
    const start = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      played.current = catchCount;
      const elapsed = now - start;
      if (elapsed >= TIGHTEN_MS) {
        line.setAttribute('d', path);
        return;
      }
      const slack = slackAt(elapsed);
      line.setAttribute(
        'd',
        points
          .map(({ x, y }, i) => {
            const hang = slack * Math.sin((Math.PI * i) / STEPS);
            return `${i === 0 ? 'M' : 'L'}${x} ${y + hang}`;
          })
          .join(' '),
      );
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [path, catchCount]);

  return (
    <g ref={group}>
      <BaseEdge id={id} path={path} interactionWidth={interactionWidth} />
    </g>
  );
}
