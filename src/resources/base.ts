import { DayaConfigError } from '../errors.js';
import type { HttpClient, QueryValue } from '../http.js';
import type { Page, PageParams } from '../types.js';

export abstract class Resource {
  constructor(protected readonly http: HttpClient) {}
}

/** Daya rejects JSON numbers for amounts, so catch that before the request goes out. */
export function assertDecimal(field: string, value: unknown, maxDecimals?: number): void {
  if (value === undefined) return;
  if (typeof value !== 'string') {
    throw new DayaConfigError(`${field} must be a decimal string like "1500.00", not a ${typeof value}`);
  }
  if (!/^\d+(\.\d+)?$/.test(value)) {
    throw new DayaConfigError(`${field} must be a positive decimal string with no exponent, got "${value}"`);
  }
  if (maxDecimals !== undefined) {
    const decimals = value.split('.')[1]?.length ?? 0;
    if (decimals > maxDecimals) {
      throw new DayaConfigError(`${field} allows at most ${maxDecimals} decimal places, got "${value}"`);
    }
  }
}

export function requireId(field: string, value: string): string {
  if (!value || typeof value !== 'string') throw new DayaConfigError(`${field} is required`);
  return encodeURIComponent(value);
}

export function toQuery(params: object | undefined): Record<string, QueryValue> | undefined {
  return params as Record<string, QueryValue> | undefined;
}

/**
 * Walk every page of a Daya list endpoint.
 *
 *   for await (const t of paginate((p) => client.transfers.list({ ...p, status: 'SETTLED' }))) { ... }
 */
export async function* paginate<T>(
  fetchPage: (params: PageParams) => Promise<Page<T>>,
  opts: { limit?: number; startPage?: number; maxPages?: number } = {},
): AsyncGenerator<T, void, undefined> {
  let page = opts.startPage ?? 1;
  let fetched = 0;
  while (true) {
    const params: PageParams = { page };
    if (opts.limit !== undefined) params.limit = opts.limit;
    const result = await fetchPage(params);
    const items = result?.data ?? [];
    for (const item of items) yield item;
    fetched++;
    if (items.length === 0) return;
    if (opts.maxPages !== undefined && fetched >= opts.maxPages) return;
    if (result.total_pages !== undefined && page >= result.total_pages) return;
    if (result.total_pages === undefined && result.limit !== undefined && items.length < result.limit) return;
    page++;
  }
}
