import type { Middleware } from 'openapi-fetch';

export interface ApiErrorHandlers {
  /** The server answered 401: the session is missing or expired. */
  onUnauthorized: (response: Response) => void;
  /** Any other error response (4xx/5xx), or `null` when the server was unreachable. */
  onError: (response: Response | null) => void;
  /**
   * Schema paths, such as `/services/{serviceId}/options/{optionsId}`, whose
   * callers show their own errors: their failures, other than 401, are not
   * reported to `onError`.
   */
  quietPaths?: readonly string[];
}

/**
 * openapi-fetch middleware that turns failed requests into app-wide feedback.
 * It only reports: the caller still gets the response (or the thrown error)
 * and can handle it, for example to show form validation errors. A request the
 * caller aborted is not a failure, and is not reported.
 */
export function createErrorMiddleware(handlers: ApiErrorHandlers): Middleware {
  const quiet = new Set(handlers.quietPaths);
  return {
    onResponse({ response, schemaPath }) {
      if (response.status === 401) {
        handlers.onUnauthorized(response);
      } else if (!response.ok && !quiet.has(schemaPath)) {
        handlers.onError(response);
      }
    },
    onError({ error, request, schemaPath }) {
      if (request.signal.aborted) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (quiet.has(schemaPath)) return;
      handlers.onError(null);
    },
  };
}
