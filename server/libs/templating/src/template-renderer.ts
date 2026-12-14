import {
  hasStrayBraces,
  parseReference,
  replaceTemplates,
  type Reference,
} from './template-grammar.js';
import {
  InvalidTemplateError,
  MissingValueError,
  type MissingValue,
  type ParamPath,
} from './template-errors.js';

/**
 * What a run knows when it reaches a node: the outputs of the nodes before it, by node id.
 * The trigger's payload is under `trigger`, a condition's outputs are `{ result }`.
 */
export type TemplateContext = Readonly<Record<string, unknown>>;

/**
 * The value `reference` (`trigger.subject`, without braces) points to, or `undefined` when
 * it is missing: the node, a key on the way or the value is absent, or the value is
 * `null`. Each step only follows the value's own properties, so `constructor` or
 * `__proto__` never reach the prototype. Throws `InvalidTemplateError` when `reference`
 * isn't one.
 */
export function resolveReference(
  reference: string,
  context: TemplateContext,
): unknown {
  const parsed = parseReference(reference);
  if (!parsed) throw new InvalidTemplateError(`{{ ${reference} }}`);
  return resolve(parsed, context);
}

/**
 * `text` with each template replaced by its value. Throws `MissingValueError` listing
 * every missing value, or `InvalidTemplateError`.
 */
export function renderValue(text: string, context: TemplateContext): string {
  const missing: MissingValue[] = [];
  const rendered = renderString(text, context, [], missing);
  if (missing.length > 0) throw new MissingValueError(missing);
  return rendered;
}

/**
 * A copy of a node's `params` with the templates of every string replaced, at any depth.
 * Keys and other values are kept as they are. Throws `MissingValueError` listing every
 * missing value of the params, or `InvalidTemplateError` at the first invalid string.
 */
export function renderParams(
  params: Readonly<Record<string, unknown>>,
  context: TemplateContext,
): Record<string, unknown> {
  const missing: MissingValue[] = [];
  const rendered = renderObject(params, context, [], missing);
  if (missing.length > 0) throw new MissingValueError(missing);
  return rendered;
}

function renderAny(
  value: unknown,
  context: TemplateContext,
  path: ParamPath,
  missing: MissingValue[],
): unknown {
  if (typeof value === 'string') {
    return renderString(value, context, path, missing);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown, i) =>
      renderAny(item, context, [...path, i], missing),
    );
  }
  if (typeof value === 'object' && value !== null) {
    return renderObject(value, context, path, missing);
  }
  return value;
}

function renderObject(
  value: object,
  context: TemplateContext,
  path: ParamPath,
  missing: MissingValue[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      renderAny(item, context, [...path, key], missing),
    ]),
  );
}

/** Renders one string, adding its missing values to `missing` instead of throwing. */
function renderString(
  text: string,
  context: TemplateContext,
  path: ParamPath,
  missing: MissingValue[],
): string {
  if (hasStrayBraces(text)) throw new InvalidTemplateError(text, path);
  return replaceTemplates(text, ({ template, reference }) => {
    if (!reference) throw new InvalidTemplateError(template, path);
    const value = resolve(reference, context);
    if (value === undefined) {
      missing.push({ reference: reference.text, path });
      return '';
    }
    return toText(value);
  });
}

function resolve(
  { nodeId, path }: Reference,
  context: TemplateContext,
): unknown {
  let value: unknown = context;
  for (const key of [nodeId, ...path]) {
    if (
      typeof value !== 'object' ||
      value === null ||
      !Object.hasOwn(value, key)
    ) {
      return undefined;
    }
    value = (value as Record<string, unknown>)[key];
  }
  return value ?? undefined;
}

/** A template always renders as text, whatever the type of its value. */
function toText(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value);
    default:
      return JSON.stringify(value);
  }
}
