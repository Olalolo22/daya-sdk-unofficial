/**
 * Error types thrown by the SDK.
 *
 * Daya returns errors as `{ "error": { code, message, request_id, validation?, retry_after_seconds? } }`.
 * We surface every one of those fields so callers can log `requestId` when talking to Daya support.
 */

export class DayaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DayaError';
  }
}

/** Thrown when the SDK is misconfigured before any request is sent. */
export class DayaConfigError extends DayaError {
  constructor(message: string) {
    super(message);
    this.name = 'DayaConfigError';
  }
}

/** Thrown when the network call itself fails or times out (no HTTP response). */
export class DayaConnectionError extends DayaError {
  override readonly cause: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'DayaConnectionError';
    this.cause = cause;
  }
}

export interface DayaErrorBody {
  code?: string;
  message?: string;
  request_id?: string;
  validation?: string;
  retry_after_seconds?: number;
}

/** Thrown for any non-2xx HTTP response from Daya. */
export class DayaApiError extends DayaError {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | undefined;
  readonly validation: string | undefined;
  readonly retryAfterSeconds: number | undefined;
  readonly method: string;
  readonly path: string;
  readonly raw: unknown;

  constructor(args: {
    status: number;
    method: string;
    path: string;
    body: DayaErrorBody | undefined;
    raw: unknown;
  }) {
    const { status, method, path, body } = args;
    const code = body?.code;
    const msg = body?.message ?? `HTTP ${status}`;
    super(`Daya API ${method} ${path} failed (${status}${code ? ` ${code}` : ''}): ${msg}`);
    this.name = 'DayaApiError';
    this.status = status;
    this.method = method;
    this.path = path;
    this.code = code;
    this.requestId = body?.request_id;
    this.validation = body?.validation;
    this.retryAfterSeconds = body?.retry_after_seconds;
    this.raw = args.raw;
  }

  /** True for errors worth retrying with the same idempotency key. */
  get isRetryable(): boolean {
    return this.status === 429 || this.status === 503 || this.status === 502 || this.status === 504;
  }
}

/** Thrown when a webhook signature does not match. */
export class DayaWebhookSignatureError extends DayaError {
  constructor(message = 'Invalid Daya webhook signature') {
    super(message);
    this.name = 'DayaWebhookSignatureError';
  }
}
