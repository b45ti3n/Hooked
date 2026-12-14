/**
 * Checks of the params a reaction gets, shared by the connectors. Values come from users
 * and from templates, which render text: a number or a boolean may arrive as a string.
 * An empty string is an absent value: forms send `''` for a field left blank.
 */

/** Text, at most `max` characters; `undefined` when absent or empty. */
export function optionalText(
  name: string,
  value: unknown,
  max: number,
): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new Error(`${name} must be a string`);
  if (value.length > max) {
    throw new Error(`${name} must be at most ${max} characters`);
  }
  return value;
}

export function requiredText(
  name: string,
  value: unknown,
  max: number,
): string {
  const text = optionalText(name, value, max);
  if (text === undefined || text.trim() === '') {
    throw new Error(`${name} must be a non-empty string`);
  }
  return text;
}

/** An integer between `min` and `max`. A string of digits counts: templates render text. */
export function toInteger(
  name: string,
  value: unknown,
  { min, max }: { min: number; max: number },
): number {
  const number =
    typeof value === 'string' && /^-?\d+$/.test(value.trim())
      ? Number(value)
      : value;
  if (
    typeof number !== 'number' ||
    !Number.isInteger(number) ||
    number < min ||
    number > max
  ) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  }
  return number;
}

/** A boolean, or `"true"` / `"false"` as a template renders it; `fallback` when absent. */
export function toBoolean(
  name: string,
  value: unknown,
  fallback: boolean,
): boolean {
  if (value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

/**
 * A list: an array of strings, or one string of items separated by commas. Items are
 * trimmed, empty ones dropped. At most `max` items.
 */
export function toList(name: string, value: unknown, max: number): string[] {
  if (value === undefined || value === '') return [];
  const items = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : undefined;
  if (!items || items.some((item) => typeof item !== 'string')) {
    throw new Error(`${name} must be a list of names separated by commas`);
  }
  const list = (items as string[])
    .map((item) => item.trim())
    .filter((item) => item !== '');
  if (list.length > max) {
    throw new Error(`${name} must have at most ${max} items`);
  }
  return list;
}

/**
 * A JSON object written as text, such as `{"env": "prod"}`; `undefined` when absent. An
 * object given as is works too.
 */
export function optionalJsonObject(
  name: string,
  value: unknown,
): Record<string, unknown> | undefined {
  if (value === undefined || value === '') return undefined;
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error(`${name} must be a JSON object`);
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${name} must be a JSON object`);
  }
  return parsed as Record<string, unknown>;
}
