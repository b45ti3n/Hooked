import { useRouteContext } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import {
  servicesErrorCode,
  type ParamSchema,
  type ServiceOption,
  type ServicesErrorCode,
} from '../../services';

/** Where the choices of a param with `x-options` stand. */
export type OptionsState =
  /** The param has no `x-options`. */
  | { status: 'none' }
  /** A param of `x-options-params` is empty or holds a template. */
  | { status: 'waiting'; missing: string[] }
  | { status: 'loading' }
  | { status: 'ready'; options: ServiceOption[] }
  | { status: 'error'; code: ServicesErrorCode };

/** How long fetched choices are reused, so reopening a node doesn't fetch again. */
const CACHE_MS = 5 * 60 * 1000;

const cache = new Map<string, { at: number; options: ServiceOption[] }>();

/**
 * Requests on their way, by key. Every node on the canvas and the settings
 * panel may want the same choices at once: they share one request.
 */
const pending = new Map<string, Promise<ServiceOption[]>>();

/** Forgets every fetched choice. For tests. */
export function clearOptionsCache(): void {
  cache.clear();
  pending.clear();
}

/** The choices of `key`: the request already on its way, or a new one. */
function fetchShared(
  key: string,
  request: () => Promise<ServiceOption[]>,
): Promise<ServiceOption[]> {
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;
  const promise = request()
    .then((options) => {
      cache.set(key, { at: Date.now(), options });
      return options;
    })
    .finally(() => {
      if (pending.get(key) === promise) pending.delete(key);
    });
  pending.set(key, promise);
  return promise;
}

function cached(key: string): ServiceOption[] | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at > CACHE_MS) {
    cache.delete(key);
    return undefined;
  }
  return entry.options;
}

/** Whether a param value can be sent as an option query: set, and not a template. */
function isConcrete(value: unknown): value is string {
  return (
    typeof value === 'string' && value.trim() !== '' && !value.includes('{{')
  );
}

/**
 * The choices of a param with `x-options`, read from
 * `GET /services/{serviceId}/options/{optionsId}` (docs/api.md, section 7)
 * with the sibling params named by `x-options-params`. Fetches again when one
 * of them changes. Works for any service: the catalogue says what to fetch.
 * Fields asking for the same choices at once share one request.
 *
 * @param serviceId The node's service.
 * @param schema The param's JSON Schema.
 * @param params The node's current params, for `x-options-params`.
 * @returns The state of the choices, and `reload` to fetch them again.
 */
export function useParamOptions(
  serviceId: string,
  schema: ParamSchema,
  params: Record<string, unknown>,
): { state: OptionsState; reload: () => void } {
  const { services } = useRouteContext({ from: '__root__' });
  const optionsId = schema['x-options'];
  const dependencies = schema['x-options-params'] ?? [];
  const missing = dependencies.filter((name) => !isConcrete(params[name]));
  const search = new URLSearchParams(
    dependencies.map((name) => [name, String(params[name])]),
  ).toString();
  const key = `${serviceId}/${optionsId ?? ''}?${search}`;
  const active = !!optionsId && !!serviceId && missing.length === 0;

  const [fetched, setFetched] = useState<{
    key: string;
    state: OptionsState;
  }>();
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!active || !optionsId || cached(key)) return;
    let live = true;
    const query = Object.fromEntries(new URLSearchParams(search));
    fetchShared(key, () => services.options(serviceId, optionsId, query)).then(
      (options) => {
        if (live) setFetched({ key, state: { status: 'ready', options } });
      },
      (error: unknown) => {
        if (live) {
          setFetched({
            key,
            state: { status: 'error', code: servicesErrorCode(error) },
          });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [active, key, optionsId, search, serviceId, reloads, services]);

  const reload = () => {
    cache.delete(key);
    setFetched(undefined);
    setReloads((n) => n + 1);
  };

  let state: OptionsState;
  if (!optionsId) state = { status: 'none' };
  else if (missing.length > 0) state = { status: 'waiting', missing };
  else {
    const options = cached(key);
    if (options) state = { status: 'ready', options };
    else if (fetched?.key === key) state = fetched.state;
    else state = { status: 'loading' };
  }
  return { state, reload };
}
