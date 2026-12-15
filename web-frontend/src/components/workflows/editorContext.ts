import { createContext, useContext } from 'react';
import type { Catalog } from '../../services';
import type { Branch } from '../../workflows';

/** The last link the user made, for the hook's tug and the line pulling tight. */
export interface CaughtLink {
  edgeId: string;
  nodeId: string;
  /** Grows with each link, so catching the same node twice plays twice. */
  count: number;
}

export interface EditorContextValue {
  /** Null until the user links two nodes: opening a workflow animates nothing. */
  caught: CaughtLink | null;
  catalog: Catalog;
  /** Number of problems per node id; empty until the user tries to save. */
  issueCounts: Map<string, number>;
  /** Nodes with nothing left to fill in, checked live as the user edits. */
  readyIds: Set<string>;
  /** Whether a new node can hang from `nodeId` (on `branch`, for a condition). */
  canAppend: (nodeId: string, branch?: Branch) => boolean;
  /**
   * Opens the node picker next to `anchor`; the node picked there hangs
   * after `nodeId` and is selected.
   */
  append: (nodeId: string, branch: Branch | undefined, anchor: Element) => void;
}

export const EditorContext = createContext<EditorContextValue | null>(null);

/** The builder state that canvas nodes need. Only valid inside the editor. */
export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext);
  if (!value) throw new Error('useEditor outside of the workflow editor');
  return value;
}
