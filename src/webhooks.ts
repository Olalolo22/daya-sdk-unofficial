import { createHmac, timingSafeEqual } from 'node:crypto';
import { DayaWebhookSignatureError } from './errors.js';
import type { WebhookEvent } from './types.js';

/** The header Daya sends the signature in. Node lowercases incoming header names. */
export const SIGNATURE_HEADER = 'x-daya-signature';

/**
 * Compute the signature Daya would send for this body: lowercase hex HMAC-SHA256 of the raw
 * body bytes, with no prefix and nothing else mixed in.
 */
export function computeSignature(rawBody: string | Uint8Array, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

/**
 * Check a webhook signature in constant time. Pass the RAW body exactly as received
 * (e.g. `express.raw({ type: 'application/json' })`), not re-serialised JSON.
 */
export function verifySignature(
  rawBody: string | Uint8Array,
  signature: string | string[] | undefined | null,
  secret: string,
): boolean {
  if (!secret) throw new Error('Webhook secret is required');
  const header = Array.isArray(signature) ? signature[0] : signature;
  if (!header) return false;
  const received = header.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(received)) return false;
  const expected = computeSignature(rawBody, secret);
  return timingSafeEqual(Buffer.from(received, 'hex'), Buffer.from(expected, 'hex'));
}

export interface ConstructEventOptions {
  /**
   * Daya retries deliveries and recommends deduplicating on the event `id`. Pass a function
   * that records event IDs and returns true if this ID was seen before; duplicates then throw
   * instead of being processed twice.
   */
  isDuplicate?: (eventId: string) => boolean | Promise<boolean>;
  /**
   * Optionally reject events whose `timestamp` field is older than this many seconds.
   * The timestamp sits inside the signed body, so it can't be changed without breaking
   * the signature. Off by default. Daya retries for up to 24 hours, so use more than 86400.
   */
  maxAgeSeconds?: number;
  /** For tests. */
  now?: () => Date;
}

/** Verify the signature, then parse and return the event. Throws if anything is off. */
export async function constructEvent<T = Record<string, unknown>>(
  rawBody: string | Uint8Array,
  signature: string | string[] | undefined | null,
  secret: string,
  opts: ConstructEventOptions = {},
): Promise<WebhookEvent<T>> {
  if (!verifySignature(rawBody, signature, secret)) throw new DayaWebhookSignatureError();

  const text = typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody).toString('utf8');
  let event: WebhookEvent<T>;
  try {
    event = JSON.parse(text) as WebhookEvent<T>;
  } catch {
    throw new DayaWebhookSignatureError('Webhook body is not valid JSON');
  }
  if (!event || typeof event.id !== 'string' || typeof event.event !== 'string') {
    throw new DayaWebhookSignatureError('Webhook body is missing id or event');
  }

  if (opts.maxAgeSeconds !== undefined && event.timestamp) {
    const sent = Date.parse(event.timestamp);
    const now = (opts.now?.() ?? new Date()).getTime();
    if (Number.isNaN(sent) || now - sent > opts.maxAgeSeconds * 1000) {
      throw new DayaWebhookSignatureError(`Webhook ${event.id} is older than ${opts.maxAgeSeconds}s`);
    }
  }
  if (opts.isDuplicate && (await opts.isDuplicate(event.id))) {
    throw new DayaWebhookSignatureError(`Duplicate webhook delivery ${event.id}`);
  }
  return event;
}

/** A simple in-memory duplicate tracker. Use Redis or your database in production. */
export function memoryDeduper(maxEntries = 10_000): (eventId: string) => boolean {
  const seen = new Set<string>();
  return (eventId: string) => {
    if (seen.has(eventId)) return true;
    seen.add(eventId);
    if (seen.size > maxEntries) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    return false;
  };
}
