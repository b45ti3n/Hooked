import { FlowNodeView } from './FlowNodeView';
import { HookedEdge } from './HookedEdge';

/** The canvas draws every kind of workflow node with the same tile. */
export const nodeTypes = {
  trigger: FlowNodeView,
  reaction: FlowNodeView,
  condition: FlowNodeView,
};

/** Every edge is drawn the same way: a fishing line. */
export const edgeTypes = { line: HookedEdge };
