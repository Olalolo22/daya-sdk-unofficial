import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DayaApiError, DayaClient, DayaConfigError, DayaConnectionError, paginate } from '../src/index.js';
import { makeClient } from './helpers.js';

describe('client setup', () => {
  it('defaults to sandbox', () => {
    const { client } = makeClient();
    assert.equal(client.environment, 'sandbox');
    assert.equal(client.baseUrl, 'https://api.sandbox.daya.co');
  });

  it('uses the production URL for live keys', () => {
    const { client } = makeClient([], { apiKey: 'daya_sk_live_x', environment: 'production' });
    assert.equal(client.baseUrl, 'https://api.daya.co');
  });

  it('refuses a live key in sandbox and a test key in production', () => {
    assert.throws(() => new DayaClient({ apiKey: 'daya_sk_live_x' }), DayaConfigError);
    assert.throws(() => new DayaClient({ apiKey: 'daya_sk_test_x', environment: 'production' }), DayaConfigError);
    assert.throws(() => new DayaClient({ apiKey: 'daya_prd_x', environment: 'sandbox' }), DayaConfigError);
  });

  it('accepts legacy keys with no environment marker', () => {
    assert.doesNotThrow(() => new DayaClient({ apiKey: 'daya_sk_legacy', fetch: (async () => new Response('{}')) as typeof fetch }));
  });

  it('needs a key', () => {
    const saved = process.env['DAYA_API_KEY'];
    delete process.env['DAYA_API_KEY'];
    try {
      assert.throws(() => new DayaClient(), /Missing API key/);
    } finally {
      if (saved !== undefined) process.env['DAYA_API_KEY'] = saved;
    }
  });
});

describe('requests', () => {
  it('sends the API key and builds the query string', async () => {
    const { client, calls } = makeClient([{ body: { rate_id: 'r1', rate: 1545.5, from: 'NGN', to: 'USDC', side: 'BUY', expires_at: 'x' } }]);
    const rate = await client.rates.get({ to: 'USDC', side: 'BUY' });
    assert.equal(rate.rate_id, 'r1');
    assert.equal(calls[0]!.url, 'https://api.sandbox.daya.co/v1/rates?from=NGN&to=USDC&side=BUY');
    assert.equal(calls[0]!.headers['X-Api-Key'], 'daya_sk_test_abc123');
    assert.match(calls[0]!.headers['User-Agent']!, /^daya-sdk-unofficial\//);
  });

  it('skips the key on the public supported-chains endpoint', async () => {
    const { client, calls } = makeClient([{ body: { data: [] } }]);
    await client.chains.list();
    assert.equal(calls[0]!.headers['X-Api-Key'], undefined);
  });

  it('drops empty query values', async () => {
    const { client, calls } = makeClient([{ body: { data: [] } }]);
    await client.transfers.list({ status: 'SETTLED', currency: undefined, page: 2 });
    assert.equal(calls[0]!.url, 'https://api.sandbox.daya.co/v1/transfers?status=SETTLED&page=2');
  });

  it('unwraps endpoints that put the object under data', async () => {
    const { client } = makeClient([{ body: { data: { account_number: '0123456789', account_name: 'ADA LOVELACE' } } }]);
    const resolved = await client.banks.resolve({ account_number: '0123456789', bank_code: '044' });
    assert.equal(resolved.account_name, 'ADA LOVELACE');
  });

  it('hides the create-vs-get withdrawal envelope difference', async () => {
    const { client } = makeClient([{ body: { data: { transaction_id: 'tx_1' } } }]);
    const result = await client.merchant.createWithdrawal({ chain: 'BASE', token: 'USDC', destination_address: '0xabc', amount: '10' });
    assert.equal(result.transaction_id, 'tx_1');
  });
});

describe('idempotency and retries', () => {
  it('adds an idempotency key to create endpoints', async () => {
    const { client, calls } = makeClient([{ body: { id: 't1' } }]);
    await client.transfers.create({ amount: '5000.00', currency: 'NGN', reference: 'ref-1', recipient_id: 'rcp_1' });
    assert.match(calls[0]!.headers['X-Idempotency-Key']!, /^[0-9a-f-]{36}$/);
  });

  it('uses the caller key when given', async () => {
    const { client, calls } = makeClient([{ body: { id: 'fa1' } }]);
    await client.fundingAccounts.create(
      {
        type: 'PERMANENT',
        rail: 'CRYPTO_ADDRESS',
        customer: { customer_id: 'c1' },
        asset: 'USDC',
        chain: 'BASE',
        settlement_destination: { type: 'INTERNAL_BALANCE' },
      },
      { idempotencyKey: 'my-key-1' },
    );
    assert.equal(calls[0]!.headers['X-Idempotency-Key'], 'my-key-1');
  });

  it('retries a 503 with the SAME idempotency key', async () => {
    const { client, calls } = makeClient([
      { status: 503, body: { error: { code: 'INTEGRATION_FAILED', message: 'api key verification unavailable' } } },
      { body: { id: 't1', status: 'PROCESSING' } },
    ]);
    const transfer = await client.transfers.create({ amount: '10', currency: 'NGN', reference: 'r', recipient_id: 'x' });
    assert.equal(transfer.id, 't1');
    assert.equal(calls.length, 2);
    assert.equal(calls[0]!.headers['X-Idempotency-Key'], calls[1]!.headers['X-Idempotency-Key']);
  });

  it('retries reads after a network failure', async () => {
    const { client, calls } = makeClient([{ networkError: true }, { body: { ngn: {} } }]);
    await client.fees.get();
    assert.equal(calls.length, 2);
  });

  it('never retries a write that has no idempotency key', async () => {
    const { client, calls } = makeClient([{ status: 503, body: { error: { code: 'X' } } }, { body: { id: 'c1' } }]);
    await assert.rejects(client.customers.create({ email: 'a@b.co' }), DayaApiError);
    assert.equal(calls.length, 1);
  });

  it('does not retry 4xx errors', async () => {
    const { client, calls } = makeClient([{ status: 400, body: { error: { code: 'VALIDATION', message: 'bad' } } }]);
    await assert.rejects(client.fees.get(), DayaApiError);
    assert.equal(calls.length, 1);
  });

  it('gives up after maxRetries and throws a connection error', async () => {
    const { client, calls } = makeClient([{ networkError: true }], { maxRetries: 2 });
    await assert.rejects(client.fees.get(), DayaConnectionError);
    assert.equal(calls.length, 3);
  });
});

describe('errors', () => {
  it('exposes code, request_id and validation', async () => {
    const { client } = makeClient([
      { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'invalid api key', request_id: 'req_123' } } },
    ]);
    const err = await client.fees.get().catch((e: unknown) => e);
    assert.ok(err instanceof DayaApiError);
    assert.equal(err.status, 401);
    assert.equal(err.code, 'UNAUTHORIZED');
    assert.equal(err.requestId, 'req_123');
    assert.match(err.message, /GET \/v1\/fees failed \(401 UNAUTHORIZED\): invalid api key/);
  });
});

describe('input checks before sending', () => {
  it('rejects number amounts and exponent notation', async () => {
    const { client, calls } = makeClient();
    await assert.rejects(
      // @ts-expect-error: JS callers can still pass a number
      client.quotes.create({ source_currency: 'NGN', destination_currency: 'USDC', source_amount: 150000, chain: 'BASE' }),
      DayaConfigError,
    );
    await assert.rejects(
      client.quotes.create({ source_currency: 'NGN', destination_currency: 'USDC', source_amount: '1e5', chain: 'BASE' }),
      DayaConfigError,
    );
    assert.equal(calls.length, 0);
  });

  it('enforces decimal places (2 for NGN, 6 for crypto)', async () => {
    const { client } = makeClient([{ body: {} }]);
    await assert.rejects(
      client.quotes.create({ source_currency: 'NGN', destination_currency: 'USDC', source_amount: '1.123', chain: 'BASE' }),
      /at most 2 decimal places/,
    );
    await client.quotes.create({ source_currency: 'USDT', destination_currency: 'NGN', source_amount: '100.000000', chain: 'TRON' });
  });

  it('requires exactly one NGN side on quotes', async () => {
    const { client } = makeClient();
    await assert.rejects(
      client.quotes.create({ source_currency: 'USDC', destination_currency: 'USDT', source_amount: '1', chain: 'BASE' }),
      /One side of a quote must be NGN/,
    );
  });

  it('checks funding account combinations from the docs table', async () => {
    const { client } = makeClient();
    const base = { customer: { customer_id: 'c1' } };
    await assert.rejects(
      client.fundingAccounts.create({
        ...base,
        type: 'TEMPORARY',
        rail: 'CRYPTO_ADDRESS',
        asset: 'USDC',
        chain: 'ETHEREUM',
        settlement_destination: { type: 'ONCHAIN' },
      }),
      /not allowed for TEMPORARY CRYPTO_ADDRESS/,
    );
    await assert.rejects(
      client.fundingAccounts.create({ ...base, type: 'PERMANENT', rail: 'NGN_VIRTUAL_ACCOUNT', currency: 'NGN', amount: 5000, settlement_destination: { type: 'NGN_BALANCE' } }),
      /do not accept amount/,
    );
    await assert.rejects(
      client.fundingAccounts.create({ ...base, type: 'TEMPORARY', rail: 'NGN_VIRTUAL_ACCOUNT', currency: 'NGN', settlement_destination: { type: 'NGN_BALANCE' } }),
      /need an integer amount/,
    );
    await assert.rejects(
      client.fundingAccounts.create({ ...base, type: 'PERMANENT', rail: 'CRYPTO_ADDRESS', asset: 'USDT', chain: 'BSC', settlement_destination: { type: 'NGN_PAYOUT' } }),
      /destination_bank/,
    );
  });

  it('refuses sandbox deposits in production', async () => {
    const { client, calls } = makeClient([], { apiKey: 'daya_sk_live_x', environment: 'production' });
    await assert.rejects(client.sandbox.createDeposit({ funding_account_id: 'fa' }), /only work with environment: "sandbox"/);
    assert.equal(calls.length, 0);
  });

  it('validates sandbox deposit scopes', async () => {
    const { client, calls } = makeClient([{ body: { status: 'COMPLETED' } }]);
    await assert.rejects(client.sandbox.createDeposit({ funding_account_id: 'fa', amount: '10' }), /does not accept amount/);
    await assert.rejects(client.sandbox.createDeposit({ funding_account_scope: 'MERCHANT', funding_account_id: 'fa', currency: 'NGN' }), /need an amount/);
    await client.sandbox.createDeposit({ funding_account_scope: 'MERCHANT', funding_account_id: 'fa', currency: 'NGN', amount: '10000', scenario: 'COMPLETED' });
    assert.ok(calls[0]!.headers['X-Idempotency-Key']);
  });
});

describe('paginate', () => {
  it('walks pages until total_pages', async () => {
    const { client, calls } = makeClient([
      { body: { data: [{ id: 'a' }, { id: 'b' }], page: 1, limit: 2, total: 3, total_pages: 2 } },
      { body: { data: [{ id: 'c' }], page: 2, limit: 2, total: 3, total_pages: 2 } },
    ]);
    const ids: string[] = [];
    for await (const t of paginate((p) => client.transfers.list({ ...p, status: 'SETTLED' }), { limit: 2 })) ids.push(t.id!);
    assert.deepEqual(ids, ['a', 'b', 'c']);
    assert.equal(calls.length, 2);
    assert.match(calls[1]!.url, /status=SETTLED&page=2&limit=2|page=2&limit=2&status=SETTLED|page=2/);
  });

  it('stops on an empty page', async () => {
    const { client } = makeClient([{ body: { data: [] } }]);
    const items = [];
    for await (const d of paginate((p) => client.deposits.list(p))) items.push(d);
    assert.equal(items.length, 0);
  });
});
