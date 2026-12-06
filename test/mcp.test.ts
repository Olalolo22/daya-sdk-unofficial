import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DayaMcpServer, type ServerConfig } from '../src/mcp/server.js';
import { mockFetch, type MockReply } from './helpers.js';

const quiet = () => {};

function makeServer(overrides: Partial<ServerConfig> = {}, replies: MockReply[] = []) {
  const mock = mockFetch(replies);
  const server = new DayaMcpServer({
    apiKey: 'daya_sk_test_abc',
    environment: 'sandbox',
    allowWrites: false,
    allowProductionWrites: false,
    webhookSecret: undefined,
    fetch: mock.fetch,
    log: quiet,
    ...overrides,
  });
  return { server, calls: mock.calls };
}

const call = (server: DayaMcpServer, name: string, args: Record<string, unknown> = {}) =>
  server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) as Promise<{
    result: { content: Array<{ text: string }>; isError?: boolean };
  }>;

const toolNames = async (server: DayaMcpServer) => {
  const res = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as {
    result: { tools: Array<{ name: string; annotations: { readOnlyHint: boolean } }> };
  };
  return res.result.tools;
};

describe('MCP protocol', () => {
  it('negotiates the protocol version', async () => {
    const { server } = makeServer();
    const res = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })) as {
      result: { protocolVersion: string; capabilities: unknown; serverInfo: { name: string } };
    };
    assert.equal(res.result.protocolVersion, '2025-03-26');
    assert.deepEqual(res.result.capabilities, { tools: { listChanged: false } });
    const unknown = (await server.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })) as {
      result: { protocolVersion: string };
    };
    assert.equal(unknown.result.protocolVersion, '2025-06-18');
  });

  it('does not answer notifications and rejects unknown methods', async () => {
    const { server } = makeServer();
    assert.equal(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
    const res = (await server.handle({ jsonrpc: '2.0', id: 3, method: 'nope' })) as { error: { code: number } };
    assert.equal(res.error.code, -32601);
  });
});

describe('safety switches', () => {
  it('is read-only by default', async () => {
    const tools = await toolNames(makeServer().server);
    assert.ok(tools.every((t) => t.annotations.readOnlyHint));
    assert.ok(!tools.some((t) => t.name === 'daya_create_transfer'));
  });

  it('explains how to enable a hidden write tool', async () => {
    const res = await call(makeServer().server, 'daya_create_transfer', { amount: '1', currency: 'NGN', reference: 'r' });
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0]!.text, /DAYA_MCP_ALLOW_WRITES=true/);
  });

  it('turns writes on in sandbox with the flag', async () => {
    const tools = await toolNames(makeServer({ allowWrites: true }).server);
    assert.ok(tools.some((t) => t.name === 'daya_create_transfer'));
    assert.ok(tools.some((t) => t.name === 'daya_simulate_sandbox_deposit'));
  });

  it('keeps writes off in production unless the second flag is set', async () => {
    const prod = { apiKey: 'daya_sk_live_x', environment: 'production' as const, allowWrites: true };
    let tools = await toolNames(makeServer(prod).server);
    assert.ok(!tools.some((t) => t.name === 'daya_create_transfer'));
    tools = await toolNames(makeServer({ ...prod, allowProductionWrites: true }).server);
    assert.ok(tools.some((t) => t.name === 'daya_create_transfer'));
    assert.ok(!tools.some((t) => t.name === 'daya_simulate_sandbox_deposit'), 'no sandbox simulator in production');
  });
});

describe('tool calls', () => {
  it('validates arguments before calling Daya', async () => {
    const { server, calls } = makeServer();
    const res = await call(server, 'daya_get_rate', { to: 'BTC', side: 'BUY' });
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0]!.text, /must be one of: USDC, USDT, USD/);
    const extra = await call(server, 'daya_get_rate', { to: 'USDC', side: 'BUY', foo: 1 });
    assert.match(extra.result.content[0]!.text, /not a known field/);
    assert.equal(calls.length, 0);
  });

  it('returns API data as JSON text', async () => {
    const { server, calls } = makeServer({}, [{ body: { rate_id: 'r1', rate: 1545.5, side: 'BUY' } }]);
    const res = await call(server, 'daya_get_rate', { to: 'USDC', side: 'BUY' });
    assert.equal(res.result.isError, undefined);
    assert.equal(JSON.parse(res.result.content[0]!.text).rate_id, 'r1');
    assert.match(calls[0]!.url, /^https:\/\/api\.sandbox\.daya\.co\/v1\/rates\?/);
  });

  it('maps the developer fee into the quote body', async () => {
    const { server, calls } = makeServer({}, [{ body: { is_estimate: true } }]);
    await call(server, 'daya_preview_quote', {
      source_currency: 'USDT',
      destination_currency: 'NGN',
      source_amount: '100.000000',
      chain: 'TRON',
      developer_fee_percentage: '1.5',
    });
    assert.deepEqual(calls[0]!.body, {
      source_currency: 'USDT',
      destination_currency: 'NGN',
      source_amount: '100.000000',
      chain: 'TRON',
      developer_fee: { percentage: '1.5' },
    });
  });

  it('filters banks by name locally', async () => {
    const { server } = makeServer({}, [{ body: { data: [{ code: '044', name: 'Access Bank' }, { code: '999992', name: 'OPay' }] } }]);
    const res = await call(server, 'daya_list_banks', { search: 'opay' });
    assert.deepEqual(JSON.parse(res.result.content[0]!.text), [{ code: '999992', name: 'OPay' }]);
  });

  it('surfaces Daya error codes and request IDs', async () => {
    const { server } = makeServer({}, [
      { status: 403, body: { error: { code: 'FORBIDDEN', message: 'api key lacks scope', request_id: 'req_9' } } },
    ]);
    const res = await call(server, 'daya_get_fees');
    assert.equal(res.result.isError, true);
    const err = JSON.parse(res.result.content[0]!.text);
    assert.equal(err.code, 'FORBIDDEN');
    assert.equal(err.request_id, 'req_9');
  });

  it('returns the idempotency key from write tools so agents can retry safely', async () => {
    const { server, calls } = makeServer({ allowWrites: true }, [{ body: { id: 't1', status: 'PROCESSING' } }]);
    const res = await call(server, 'daya_create_transfer', {
      amount: '5000.00',
      currency: 'NGN',
      reference: 'inv-42',
      bank_account_number: '0123456789',
      bank_code: '044',
      idempotency_key: 'agent-key-1',
    });
    const out = JSON.parse(res.result.content[0]!.text);
    assert.equal(out.idempotency_key, 'agent-key-1');
    assert.equal(calls[0]!.headers['X-Idempotency-Key'], 'agent-key-1');
    assert.deepEqual(calls[0]!.body, {
      amount: '5000.00',
      currency: 'NGN',
      reference: 'inv-42',
      destination: { type: 'BANK_ACCOUNT', bank_account: { account_number: '0123456789', bank_code: '044' } },
    });
  });

  it('builds a funding account body from flat tool arguments', async () => {
    const { server, calls } = makeServer({ allowWrites: true }, [{ body: { id: 'fa1' } }]);
    await call(server, 'daya_create_funding_account', {
      customer_id: 'c1',
      type: 'PERMANENT',
      rail: 'CRYPTO_ADDRESS',
      asset: 'USDT',
      chain: 'BSC',
      settlement_type: 'NGN_PAYOUT',
      destination_bank_account_number: '0123456789',
      destination_bank_code: '044',
    });
    assert.deepEqual(calls[0]!.body, {
      type: 'PERMANENT',
      rail: 'CRYPTO_ADDRESS',
      customer: { customer_id: 'c1' },
      settlement_destination: { type: 'NGN_PAYOUT', destination_bank: { account_number: '0123456789', bank_code: '044' } },
      asset: 'USDT',
      chain: 'BSC',
    });
  });

  it('works without a key for public and local tools only', async () => {
    const secret = 's3cret';
    const raw = '{"id":"evt_1","event":"transfer.completed","timestamp":"2026-12-06T18:00:00Z","data":{}}';
    const sig = createHmac('sha256', secret).update(raw).digest('hex');
    const { server, calls } = makeServer({ apiKey: undefined, webhookSecret: secret }, [{ body: { data: [] } }]);

    const verify = await call(server, 'daya_verify_webhook', { raw_body: raw, signature: sig });
    assert.equal(JSON.parse(verify.result.content[0]!.text).valid, true);

    const chains = await call(server, 'daya_list_supported_chains');
    assert.equal(chains.result.isError, undefined);
    assert.equal(calls[0]!.headers['X-Api-Key'], undefined);

    const fees = await call(server, 'daya_get_fees');
    assert.match(fees.result.content[0]!.text, /DAYA_API_KEY is not set/);
  });
});

describe('stdio binary', () => {
  it('speaks JSON-RPC over stdin/stdout and logs only to stderr', async () => {
    const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'mcp', 'bin.js');
    const child = spawn(process.execPath, [bin], {
      env: { ...process.env, DAYA_API_KEY: 'daya_sk_test_x', DAYA_ENVIRONMENT: 'sandbox' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));

    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    child.stdin.write('not json\n');
    child.stdin.end();

    await new Promise((resolve) => child.on('close', resolve));
    const lines = stdout.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 3, `expected 3 responses, got: ${stdout}`);
    const byId = new Map(lines.map((l) => [l.id, l]));
    assert.equal(byId.get(1).result.serverInfo.name, 'daya-mcp-unofficial');
    assert.ok(byId.get(2).result.tools.length >= 19);
    assert.equal(byId.get(null).error.code, -32700);
    assert.match(stderr, /Ready: sandbox/);
  });
});
