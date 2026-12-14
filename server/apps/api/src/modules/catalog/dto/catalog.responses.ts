import { z } from 'zod';

/** A JSON Schema (`params`) or a map of outputs, given as is. */
const jsonObject = z.record(z.string(), z.unknown());

const actionSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    detection: z.enum(['polling', 'webhook']),
    params: jsonObject.describe('JSON Schema of the parameters'),
    outputs: jsonObject.describe('Values a later node can reference'),
    example: jsonObject.optional().describe('A sample trigger payload'),
  })
  .meta({ id: 'CatalogAction' });

const reactionSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    params: jsonObject.describe('JSON Schema of the parameters'),
    outputs: jsonObject.describe('Values a later node can reference'),
  })
  .meta({ id: 'CatalogReaction' });

const serviceSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    icon: z
      .object({
        svg: z
          .string()
          .describe('A standalone SVG document, to show as an image'),
        color: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .describe('Colour of the tile behind the icon, #rrggbb'),
      })
      .describe('The logo of the service'),
    auth: z.object({
      type: z.enum(['oauth2', 'none']),
      provider: z.string().optional(),
    }),
    actions: z.array(actionSchema),
    reactions: z.array(reactionSchema),
  })
  .meta({ id: 'CatalogService' });

const conditionOperatorSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    operands: z.union([z.literal(1), z.literal(2)]),
  })
  .meta({ id: 'ConditionOperator' });

/** Answer of `GET /catalog`. */
export const catalogSchema = z
  .object({
    version: z.string(),
    services: z.array(serviceSchema),
    conditionOperators: z.array(conditionOperatorSchema),
  })
  .meta({ id: 'Catalog' });
