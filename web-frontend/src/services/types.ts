export interface ServiceAuth {
  type: 'oauth2' | 'none';
  provider?: string;
}

/** One parameter of an Action or REAction: a small subset of JSON Schema. */
export interface ParamSchema {
  type?: 'string' | 'integer' | 'number' | 'boolean' | 'array';
  title?: string;
  description?: string;
  enum?: string[];
  items?: { type?: string; enum?: string[] };
  format?: string;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  uniqueItems?: boolean;
  default?: unknown;
  /** Show a text area. */
  'x-multiline'?: boolean;
  /**
   * Choices read from the user's account (docs/api.md, section 6): the id of
   * `GET /services/{serviceId}/options/{optionsId}`.
   */
  'x-options'?: string;
  /** The sibling params those choices depend on, sent in the query. */
  'x-options-params'?: string[];
}

/** One choice of a param with `x-options`. */
export interface ServiceOption {
  /** What the param gets, such as an id. */
  value: string;
  /** What the user sees, such as `#general`. */
  label: string;
}

/** The JSON Schema of a node's `params`. The builder draws its form from it. */
export interface ParamsSchema {
  type: 'object';
  properties: Record<string, ParamSchema>;
  required?: string[];
}

/** One key a node publishes, that later nodes can reference. */
export interface OutputSchema {
  type?: string;
  format?: string;
  description?: string;
}

export interface CatalogNode {
  id: string;
  name: string;
  description: string;
  params: ParamsSchema;
  outputs: Record<string, OutputSchema>;
}

export interface ActionDefinition extends CatalogNode {
  detection: 'polling' | 'webhook';
  example?: Record<string, unknown>;
}

export type ReactionDefinition = CatalogNode;

export interface ConditionOperator {
  id: string;
  name: string;
  operands: 1 | 2;
}

/** How a service is drawn: its logo, and the colour of the tile behind it. */
export interface ServiceIcon {
  /** A standalone SVG document. Shown as an image, never inlined, so it stays inert. */
  svg: string;
  /** `#rrggbb`: the solid tile behind the logo, as on the brand's app icon. */
  color: string;
}

export interface ServiceDefinition {
  id: string;
  name: string;
  description: string;
  icon: ServiceIcon;
  auth: ServiceAuth;
  actions: ActionDefinition[];
  reactions: ReactionDefinition[];
}

export interface Catalog {
  version: string;
  services: ServiceDefinition[];
  conditionOperators: ConditionOperator[];
}

export interface ServiceConnection {
  status: 'active' | 'needs_reauth';
  accountLabel: string | null;
  connectedAt: string;
}

export interface ServiceState {
  id: string;
  subscribed: boolean;
  connection: ServiceConnection | null;
}
