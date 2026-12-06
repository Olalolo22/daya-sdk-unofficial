import { DayaClient, type DayaClientOptions } from '../src/index.js';

export interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface MockReply {
  status?: number;
  body?: unknown;
  /** Throw instead of replying (simulates a network failure). */
  networkError?: boolean;
}

export function mockFetch(replies: MockReply[] = []) {
  const calls: RecordedCall[] = [];
  const queue = [...replies];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const reply = queue.length > 1 ? queue.shift()! : (queue[0] ?? { status: 200, body: {} });
    if (reply.networkError) throw new TypeError('fetch failed');
    const status = reply.status ?? 200;
    return new Response(reply.body === undefined ? '' : JSON.stringify(reply.body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

export function makeClient(replies: MockReply[] = [], opts: DayaClientOptions = {}) {
  const mock = mockFetch(replies);
  const client = new DayaClient({
    apiKey: 'daya_sk_test_abc123',
    retryBaseDelayMs: 1,
    fetch: mock.fetch,
    ...opts,
  });
  return { client, calls: mock.calls };
}
