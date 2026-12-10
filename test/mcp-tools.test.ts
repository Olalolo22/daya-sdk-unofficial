import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { DayaMcpServer } from '../src/mcp/server.js';
import { TOOLS } from '../src/mcp/tools.js';
import { mockFetch } from './helpers.js';

const SECRET = 'whsec_test';
const RAW = '{"id":"evt_1","event":"deposit.completed","timestamp":"2026-12-06T18:00:00Z","data":{}}';

/**
 * One valid call per tool: [tool name, arguments, expected HTTP method + path, or null if local].
 * Keeps every tool exercised end to end through the MCP server.
 */
const CASES: Array<[string, Record<string, unknown>, string | null]> = [
  ['daya_get_rate', { to: 'USDT', side: 'SELL' }, 'GET /v1/rates'],
  ['daya_preview_quote', { source_currency: 'NGN', destination_currency: 'USDC', source_amount: '150000.00', chain: 'BASE' }, 'POST /v1/quotes'],
  ['daya_get_fees', {}, 'GET /v1/fees'],
  ['daya_list_supported_chains', {}, 'GET /v1/supported-chains'],
  ['daya_list_banks', { search: 'access' }, 'GET /v1/banks'],
  ['daya_resolve_bank_account', { account_number: '0123456789', bank_code: '044' }, 'POST /v1/banks/resolve'],
  ['daya_list_customers', { page: 1, limit: 10 }, 'GET /v1/customers'],
  ['daya_get_customer', { customer_id: 'cus_1' }, 'GET /v1/customers/cus_1'],
  ['daya_list_funding_accounts', { limit: 5 }, 'GET /v1/funding-accounts'],
  ['daya_get_funding_account', { id: 'fa_1' }, 'GET /v1/funding-accounts/fa_1'],
  ['daya_list_deposits', { status: 'COMPLETED', type: 'NGN_DEPOSIT' }, 'GET /v1/deposits'],
  ['daya_get_deposit', { id: 'dep_1' }, 'GET /v1/deposits/dep_1'],
  ['daya_list_transfers', { status: 'SETTLED', currency: 'NGN' }, 'GET /v1/transfers'],
  ['daya_get_transfer', { id: 'tr_1' }, 'GET /v1/transfers/tr_1'],
  ['daya_list_recipients', {}, 'GET /v1/recipients'],
  ['daya_get_merchant_balance', {}, 'GET /v1/merchant/balance'],
  ['daya_list_withdrawals', {}, 'GET /v1/merchant/withdrawals'],
  ['daya_list_virtual_accounts', {}, 'GET /v1/virtual-accounts'],
  ['daya_verify_webhook', { raw_body: RAW, signature: createHmac('sha256', SECRET).update(RAW).digest('hex') }, null],
  ['daya_create_customer', { email: 'ada@example.com', first_name: 'Ada' }, 'POST /v1/customers'],
  [
    'daya_create_funding_account',
    { customer_id: 'cus_1', type: 'PERMANENT', rail: 'CRYPTO_ADDRESS', asset: 'USDC', chain: 'ETHEREUM', settlement_type: 'INTERNAL_BALANCE' },
    'POST /v1/funding-accounts',
  ],
  ['daya_create_transfer', { amount: '5000.00', currency: 'NGN', reference: 'inv-1', recipient_id: 'rcp_1' }, 'POST /v1/transfers'],
  ['daya_simulate_sandbox_deposit', { funding_account_id: 'fa_1', scenario: 'COMPLETED' }, 'POST /v1/sandbox/deposits'],
];

describe('every MCP tool', () => {
  it('has a test case', () => {
    const covered = new Set(CASES.map(([name]) => name));
    const missing = TOOLS.map((t) => t.name).filter((n) => !covered.has(n));
    assert.deepEqual(missing, []);
  });

  it('declares all four MCP hints, and write tools are never marked read-only', () => {
    for (const tool of TOOLS) {
      const a = tool.annotations;
      for (const key of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const) {
        assert.equal(typeof a[key], 'boolean', `${tool.name} is missing ${key}`);
      }
      if (tool.write) assert.equal(a.readOnlyHint, false, `${tool.name} writes but says read-only`);
    }
    const transfer = TOOLS.find((t) => t.name === 'daya_create_transfer')!;
    assert.equal(transfer.annotations.destructiveHint, true, 'moving money must be flagged destructive');
  });

  it('exposes the hints through tools/list', async () => {
    const server = new DayaMcpServer({
      apiKey: 'daya_sk_test_x',
      environment: 'sandbox',
      allowWrites: true,
      allowProductionWrites: false,
      webhookSecret: undefined,
      log: () => {},
    });
    const res = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as {
      result: { tools: Array<{ name: string; annotations: Record<string, unknown> }> };
    };
    for (const t of res.result.tools) {
      assert.equal(typeof t.annotations['openWorldHint'], 'boolean', t.name);
      assert.equal(typeof t.annotations['idempotentHint'], 'boolean', t.name);
    }
  });

  for (const [name, args, route] of CASES) {
    it(`${name} works end to end`, async () => {
      const mock = mockFetch([{ body: { data: [{ code: '044', name: 'Access Bank' }], id: 'x' } }]);
      const server = new DayaMcpServer({
        apiKey: 'daya_sk_test_x',
        environment: 'sandbox',
        allowWrites: true,
        allowProductionWrites: false,
        webhookSecret: SECRET,
        fetch: mock.fetch,
        log: () => {},
      });
      const res = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as {
        result: { content: Array<{ text: string }>; isError?: boolean };
      };
      assert.notEqual(res.result.isError, true, res.result.content[0]?.text ?? "");
      if (route === null) {
        assert.equal(mock.calls.length, 0, 'local tool must not call Daya');
        assert.equal(JSON.parse(res.result.content[0]!.text).valid, true);
      } else {
        assert.equal(mock.calls.length, 1);
        const call = mock.calls[0]!;
        assert.equal(`${call.method} ${new URL(call.url).pathname}`, route);
      }
    });
  }
});
