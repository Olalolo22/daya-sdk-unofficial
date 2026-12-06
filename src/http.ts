import { randomUUID } from 'node:crypto';
import { DayaApiError, DayaConnectionError, type DayaErrorBody } from './errors.js';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export type QueryValue = string | number | boolean | undefined | null;

export interface RequestOptions {
  /**
   * Reuse this to safely retry the exact same write later. If you leave it out on an endpoint
   * that needs one, the SDK makes a fresh UUID and reuses it for its own automatic retries.
   */
  idempotencyKey?: string;
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  /** Abort the request from outside. */
  signal?: AbortSignal;
}

export interface CallSpec {
  method: HttpMethod;
  path: string;
  query?: Record<string, QueryValue> | undefined;
  body?: unknown;
  /** Send `X-Idempotency-Key` (Daya requires it on create endpoints). */
  idempotent?: boolean;
  /**
   * POSTs that don't change anything (quotes, bank resolve) can be retried without a key.
   * Defaults to true for GET.
   */
  safeToRetry?: boolean;
  /** Return `body.data` instead of the whole body (for endpoints that wrap one object). */
  unwrap?: boolean;
  /** Skip the API key header (public endpoints). */
  noAuth?: boolean;
  options?: RequestOptions | undefined;
}

export interface HttpConfig {
  apiKey: string;
  baseUrl: string;
  fetch: typeof fetch;
  maxRetries: number;
  timeoutMs: number;
  retryBaseDelayMs: number;
  userAgent: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function buildQuery(query: Record<string, QueryValue> | undefined): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.append(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

export class HttpClient {
  constructor(private readonly config: HttpConfig) {}

  async call<T>(spec: CallSpec): Promise<T> {
    const { method, path } = spec;
    const url = `${this.config.baseUrl}${path}${buildQuery(spec.query)}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': this.config.userAgent,
    };
    if (!spec.noAuth) headers['X-Api-Key'] = this.config.apiKey;
    if (spec.body !== undefined) headers['Content-Type'] = 'application/json';

    let idempotencyKey: string | undefined;
    if (spec.idempotent) {
      idempotencyKey = spec.options?.idempotencyKey ?? randomUUID();
      headers['X-Idempotency-Key'] = idempotencyKey;
    } else if (spec.options?.idempotencyKey) {
      headers['X-Idempotency-Key'] = spec.options.idempotencyKey;
      idempotencyKey = spec.options.idempotencyKey;
    }

    // Only retry when a repeat can't create a second payment: reads, read-only POSTs,
    // or writes carrying the same idempotency key.
    const canRetry = method === 'GET' || spec.safeToRetry === true || idempotencyKey !== undefined;
    const maxAttempts = canRetry ? this.config.maxRetries + 1 : 1;
    const body = spec.body === undefined ? undefined : JSON.stringify(spec.body);

    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) await sleep(this.backoff(attempt, lastError));

      const controller = new AbortController();
      const timeoutMs = spec.options?.timeoutMs ?? this.config.timeoutMs;
      const timer = setTimeout(() => controller.abort(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
      const outer = spec.options?.signal;
      const onOuterAbort = () => controller.abort(outer?.reason);
      if (outer) {
        if (outer.aborted) controller.abort(outer.reason);
        else outer.addEventListener('abort', onOuterAbort, { once: true });
      }

      let response: Response;
      try {
        const init: RequestInit = { method, headers, signal: controller.signal };
        if (body !== undefined) init.body = body;
        response = await this.config.fetch(url, init);
      } catch (err) {
        clearTimeout(timer);
        outer?.removeEventListener('abort', onOuterAbort);
        if (outer?.aborted) throw new DayaConnectionError(`Request to ${method} ${path} was aborted`, err);
        const reason = err instanceof Error ? `: ${(err.cause as Error | undefined)?.message ?? err.message}` : '';
        lastError = new DayaConnectionError(`Could not reach Daya (${method} ${path})${reason}`, err);
        continue;
      }
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuterAbort);

      const text = await response.text();
      let parsed: unknown = undefined;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }

      if (!response.ok) {
        const errBody =
          parsed && typeof parsed === 'object' && 'error' in parsed
            ? ((parsed as { error: DayaErrorBody }).error ?? undefined)
            : undefined;
        const apiError = new DayaApiError({ status: response.status, method, path, body: errBody, raw: parsed });
        if (RETRYABLE_STATUS.has(response.status) && attempt + 1 < maxAttempts) {
          lastError = apiError;
          continue;
        }
        throw apiError;
      }

      if (spec.unwrap && parsed && typeof parsed === 'object' && 'data' in parsed) {
        return (parsed as { data: T }).data;
      }
      return parsed as T;
    }

    throw lastError instanceof Error ? lastError : new DayaConnectionError(`Request to ${method} ${path} failed`);
  }

  private backoff(attempt: number, lastError: unknown): number {
    if (lastError instanceof DayaApiError && lastError.retryAfterSeconds && lastError.retryAfterSeconds > 0) {
      return lastError.retryAfterSeconds * 1000;
    }
    const base = this.config.retryBaseDelayMs * 2 ** (attempt - 1);
    return base + Math.floor(Math.random() * this.config.retryBaseDelayMs);
  }
}
