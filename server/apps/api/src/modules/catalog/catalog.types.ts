export type ConditionOperator = {
  id: string;
  name: string;
  operands: 1 | 2;
};

export type ReactionDefinition = {
  id: string;
  name: string;
  description: string;
  params: {
    type: string;
    properties: Record<string, unknown>;
    required: string[];
  };
  outputs: Record<string, unknown>;
};

export type ActionDefinition = {
  id: string;
  name: string;
  description: string;
  detection: 'polling' | 'webhook';
  params: {
    type: string;
    properties: Record<string, unknown>;
    required: string[];
  };
  outputs: Record<string, unknown>;
  example?: Record<string, unknown>;
};

/** How the clients draw a service: its logo, and the colour of the tile behind it. */
export type ServiceIcon = {
  /** A standalone SVG document (with its `xmlns`), shown as an image. */
  svg: string;
  /** `#rrggbb`: the solid tile behind the logo, as on the brand's app icon. */
  color: string;
};

export type ServiceDefinition = {
  id: string;
  name: string;
  description: string;
  icon: ServiceIcon;
  auth: {
    type: 'oauth2' | 'none';
    provider?: string;
  };
  actions: ActionDefinition[];
  reactions: ReactionDefinition[];
};

export type Catalog = {
  version: string;
  services: ServiceDefinition[];
  conditionOperators: ConditionOperator[];
};
