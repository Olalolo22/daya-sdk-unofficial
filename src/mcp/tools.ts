import { randomUUID } from 'node:crypto';
import type { DayaClient } from '../client.js';
import { verifySignature } from '../webhooks.js';
import type { JsonSchema } from './validate.js';

export interface ToolContext {
  getClient: () => DayaClient;
  webhookSecret: string | undefined;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  /** Write tools are hidden unless DAYA_MCP_ALLOW_WRITES=true. */
  write: boolean;
  /** MCP tool hints, declared per tool so clients (and directories) can read them. */
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  /** Needs no API key (runs locally or hits a public endpoint). */
  local?: boolean;
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
}

const DECIMAL = '^\\d+(\\.\\d+)?$';
const STABLECOIN = ['USDC', 'USDT'] as const;

const page: Record<string, JsonSchema> = {
  page: { type: 'integer', minimum: 1, description: 'Page number, starting at 1.' },
  limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Results per page.' },
};

const obj = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const str = (description: string, extra: Partial<JsonSchema> = {}): JsonSchema => ({
  type: 'string',
  description,
  ...extra,
});

// Arguments are already schema-validated before handlers run, so a loose type is fine here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pick = (args: Record<string, unknown>, keys: string[]): Record<string, any> =>
  Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));

const idempotencyKeyField = str(
  'Optional. Reuse the same key to safely retry this exact request. One is generated if omitted, and returned in the result.',
);

/** Run a write with an idempotency key the agent can see and reuse. */
async function withKey<T>(args: Record<string, unknown>, fn: (key: string) => Promise<T>) {
  const key = typeof args['idempotency_key'] === 'string' ? args['idempotency_key'] : randomUUID();
  const result = await fn(key);
  return { idempotency_key: key, result };
}

export const TOOLS: ToolDef[] = [
  // ---------- Read-only ----------
  {
    name: 'daya_get_rate',
    title: 'Get NGN exchange rate',
    description:
      'Get the current Daya rate between NGN and USDC, USDT or USD. side=BUY means buying crypto with NGN; side=SELL means selling crypto for NGN.',
    inputSchema: obj(
      {
        to: str('Destination currency.', { enum: ['USDC', 'USDT', 'USD'] }),
        side: str('BUY or SELL.', { enum: ['BUY', 'SELL'] }),
      },
      ['to', 'side'],
    ),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().rates.get({ to: a['to'] as 'USDC', side: a['side'] as 'BUY' }),
  },
  {
    name: 'daya_preview_quote',
    title: 'Preview an onramp or offramp payout',
    description:
      'Estimate how much the customer receives after fees for NGN -> stablecoin or stablecoin -> NGN. Nothing is locked or created. Amounts are decimal strings.',
    inputSchema: obj(
      {
        source_currency: str('What the customer pays in.', { enum: ['NGN', ...STABLECOIN] }),
        destination_currency: str('What the customer receives.', { enum: ['NGN', ...STABLECOIN] }),
        source_amount: str('Decimal string, e.g. "150000.00" (NGN max 2 dp, crypto max 6 dp).', { pattern: DECIMAL }),
        chain: str('Network, e.g. BASE, POLYGON, SOLANA, TRON. See daya_list_supported_chains.'),
        developer_fee_percentage: str('Optional extra fee you charge, 0-50, e.g. "1.5".', { pattern: DECIMAL }),
      },
      ['source_currency', 'destination_currency', 'source_amount', 'chain'],
    ),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => {
      const params = pick(a, ['source_currency', 'destination_currency', 'source_amount', 'chain']) as never;
      if (a['developer_fee_percentage']) {
        (params as Record<string, unknown>)['developer_fee'] = { percentage: a['developer_fee_percentage'] };
      }
      return ctx.getClient().quotes.create(params);
    },
  },
  {
    name: 'daya_get_fees',
    title: 'Get merchant fees',
    description: 'Show the fee schedule for this Daya account. Percentage fields are percent values, not basis points.',
    inputSchema: obj({}),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (_a, ctx) => ctx.getClient().fees.get(),
  },
  {
    name: 'daya_list_supported_chains',
    title: 'List supported chains',
    description: 'Live list of chains and tokens Daya supports, with whether deposits and withdrawals are enabled.',
    inputSchema: obj({}),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    local: true,
    handler: (_a, ctx) => ctx.getClient().chains.list(),
  },
  {
    name: 'daya_list_banks',
    title: 'List Nigerian banks',
    description: 'List banks and their codes. Use search to filter by name, e.g. "access" or "opay".',
    inputSchema: obj({ search: str('Optional case-insensitive name filter.') }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: async (a, ctx) => {
      const { data } = await ctx.getClient().banks.list();
      const q = typeof a['search'] === 'string' ? a['search'].toLowerCase() : '';
      return q ? data.filter((b) => b.name?.toLowerCase().includes(q)) : data;
    },
  },
  {
    name: 'daya_resolve_bank_account',
    title: 'Look up a bank account name',
    description: 'Confirm the account holder name for a Nigerian bank account before paying out.',
    inputSchema: obj(
      {
        account_number: str('10-digit NUBAN account number.', { pattern: '^\\d{10}$' }),
        bank_code: str('Bank code from daya_list_banks.'),
      },
      ['account_number', 'bank_code'],
    ),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) =>
      ctx.getClient().banks.resolve({ account_number: a['account_number'] as string, bank_code: a['bank_code'] as string }),
  },
  {
    name: 'daya_list_customers',
    title: 'List customers',
    description: 'List customers on this Daya account.',
    inputSchema: obj({ ...page }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().customers.list(pick(a, ['page', 'limit'])),
  },
  {
    name: 'daya_get_customer',
    title: 'Get a customer',
    description: 'Get one customer, including KYC status and capabilities. Set include_balances to also fetch balances.',
    inputSchema: obj(
      { customer_id: str('Customer ID.'), include_balances: { type: 'boolean', description: 'Also fetch balances.' } },
      ['customer_id'],
    ),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: async (a, ctx) => {
      const client = ctx.getClient();
      const id = a['customer_id'] as string;
      const customer = await client.customers.get(id);
      if (!a['include_balances']) return customer;
      const balances = await client.customers.balances(id);
      return { customer, balances: balances.data };
    },
  },
  {
    name: 'daya_list_funding_accounts',
    title: 'List funding accounts',
    description: 'List NGN virtual accounts and stablecoin deposit addresses.',
    inputSchema: obj({ ...page }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().fundingAccounts.list(pick(a, ['page', 'limit'])),
  },
  {
    name: 'daya_get_funding_account',
    title: 'Get a funding account',
    description: 'Get one funding account with its payment instructions (bank details or deposit address).',
    inputSchema: obj({ id: str('Funding account ID.') }, ['id']),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().fundingAccounts.get(a['id'] as string),
  },
  {
    name: 'daya_list_deposits',
    title: 'List deposits',
    description: 'List NGN and crypto deposits, optionally filtered by status, type and date range.',
    inputSchema: obj({
      ...page,
      type: str('Deposit type.', { enum: ['NGN_DEPOSIT', 'CRYPTO_DEPOSIT'] }),
      status: str('Status filter.', {
        enum: ['PENDING', 'RECEIVED', 'PROCESSING', 'REQUIRES_REVIEW', 'COMPLETED', 'FAILED', 'REVERSED'],
      }),
      from: str('RFC 3339 start time (inclusive).'),
      to: str('RFC 3339 end time (exclusive).'),
      payment_reference: str('Exact NGN payment reference.'),
    }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) =>
      ctx.getClient().deposits.list(pick(a, ['page', 'limit', 'type', 'status', 'from', 'to', 'payment_reference'])),
  },
  {
    name: 'daya_get_deposit',
    title: 'Get a deposit',
    description: 'Get one deposit, including fees, sender and refund details.',
    inputSchema: obj({ id: str('Deposit ID.') }, ['id']),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().deposits.get(a['id'] as string),
  },
  {
    name: 'daya_list_transfers',
    title: 'List transfers',
    description: 'List payouts (NGN, USD, SWIFT), optionally filtered by status and currency.',
    inputSchema: obj({
      ...page,
      status: str('Status filter.', { enum: ['PROCESSING', 'SETTLED', 'FAILED'] }),
      currency: str('Currency filter.', { enum: ['NGN', 'USD', 'SOL', 'BNB'] }),
    }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().transfers.list(pick(a, ['page', 'limit', 'status', 'currency'])),
  },
  {
    name: 'daya_get_transfer',
    title: 'Get a transfer',
    description: 'Get one transfer and its current status.',
    inputSchema: obj({ id: str('Transfer ID.') }, ['id']),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().transfers.get(a['id'] as string),
  },
  {
    name: 'daya_list_recipients',
    title: 'List saved recipients',
    description: 'List saved payout recipients.',
    inputSchema: obj({ ...page }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().recipients.list(pick(a, ['page', 'limit'])),
  },
  {
    name: 'daya_get_merchant_balance',
    title: 'Get merchant balance',
    description: 'Show collection and withdrawal balances (USD, NGN, SOL, BNB).',
    inputSchema: obj({}),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (_a, ctx) => ctx.getClient().merchant.balance(),
  },
  {
    name: 'daya_list_withdrawals',
    title: 'List withdrawals',
    description: 'List on-chain withdrawals from the merchant balance.',
    inputSchema: obj({ ...page }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().merchant.listWithdrawals(pick(a, ['page', 'limit'])),
  },
  {
    name: 'daya_list_virtual_accounts',
    title: 'List USD/EUR virtual accounts',
    description: 'List USD and EUR virtual bank accounts issued to customers.',
    inputSchema: obj({ ...page }),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().virtualAccounts.list(pick(a, ['page', 'limit'])),
  },
  {
    name: 'daya_verify_webhook',
    title: 'Check a webhook signature',
    description:
      'Debug helper: check whether a raw webhook body matches its X-Daya-Signature, using DAYA_WEBHOOK_SECRET. Runs locally; nothing is sent to Daya.',
    inputSchema: obj(
      {
        raw_body: str('The exact raw request body as received.'),
        signature: str('The X-Daya-Signature header value.'),
      },
      ['raw_body', 'signature'],
    ),
    write: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    local: true,
    handler: async (a, ctx) => {
      if (!ctx.webhookSecret) throw new Error('Set DAYA_WEBHOOK_SECRET to use this tool.');
      const valid = verifySignature(a['raw_body'] as string, a['signature'] as string, ctx.webhookSecret);
      let event: unknown;
      if (valid) {
        try {
          event = JSON.parse(a['raw_body'] as string);
        } catch {
          event = undefined;
        }
      }
      return { valid, event };
    },
  },

  // ---------- Writes (hidden unless enabled) ----------
  {
    name: 'daya_create_customer',
    title: 'Create a customer',
    description: 'Create a customer record. Only email is required.',
    inputSchema: obj(
      { email: str('Customer email.'), first_name: str('First name.'), last_name: str('Last name.') },
      ['email'],
    ),
    write: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    handler: (a, ctx) => ctx.getClient().customers.create(pick(a, ['email', 'first_name', 'last_name']) as never),
  },
  {
    name: 'daya_create_funding_account',
    title: 'Create a funding account',
    description:
      'Create an NGN virtual account (onramp) or a stablecoin deposit address (offramp). ' +
      'NGN_VIRTUAL_ACCOUNT needs currency NGN; CRYPTO_ADDRESS needs asset and chain (sandbox: ETHEREUM). ' +
      'Temporary NGN accounts need an integer amount; permanent accounts take no amount.',
    inputSchema: obj(
      {
        customer_id: str('Customer ID.'),
        type: str('TEMPORARY or PERMANENT.', { enum: ['TEMPORARY', 'PERMANENT'] }),
        rail: str('How money comes in.', { enum: ['NGN_VIRTUAL_ACCOUNT', 'CRYPTO_ADDRESS'] }),
        settlement_type: str('Where the money goes.', {
          enum: ['INTERNAL_BALANCE', 'NGN_BALANCE', 'CUSTOMER_NGN_BALANCE', 'ONCHAIN', 'NGN_PAYOUT'],
        }),
        currency: str('NGN for NGN_VIRTUAL_ACCOUNT.', { enum: ['NGN'] }),
        asset: str('Stablecoin for CRYPTO_ADDRESS.', { enum: [...STABLECOIN] }),
        chain: str('Chain for CRYPTO_ADDRESS.'),
        amount: { type: 'integer', minimum: 1, description: 'Integer amount for temporary accounts.' },
        destination_address: str('For ONCHAIN settlement: wallet address.'),
        destination_asset: str('For ONCHAIN settlement.', { enum: [...STABLECOIN] }),
        destination_chain: str('For ONCHAIN settlement.'),
        destination_bank_account_number: str('For NGN_PAYOUT settlement.'),
        destination_bank_code: str('For NGN_PAYOUT settlement.'),
        idempotency_key: idempotencyKeyField,
      },
      ['customer_id', 'type', 'rail', 'settlement_type'],
    ),
    write: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    handler: (a, ctx) =>
      withKey(a, (idempotencyKey) => {
        const settlement: Record<string, unknown> = { type: a['settlement_type'] };
        for (const k of ['destination_address', 'destination_asset', 'destination_chain']) {
          if (a[k] !== undefined) settlement[k] = a[k];
        }
        if (a['destination_bank_account_number'] || a['destination_bank_code']) {
          settlement['destination_bank'] = {
            account_number: a['destination_bank_account_number'],
            bank_code: a['destination_bank_code'],
          };
        }
        const params: Record<string, unknown> = {
          type: a['type'],
          rail: a['rail'],
          customer: { customer_id: a['customer_id'] },
          settlement_destination: settlement,
          ...pick(a, ['currency', 'asset', 'chain', 'amount']),
        };
        return ctx.getClient().fundingAccounts.create(params as never, { idempotencyKey });
      }),
  },
  {
    name: 'daya_create_transfer',
    title: 'Send a transfer',
    description:
      'Send a payout to a saved recipient (recipient_id) or to a Nigerian bank account (bank_account_number + bank_code). Moves money: resolve the account name first.',
    inputSchema: obj(
      {
        amount: str('Decimal string.', { pattern: DECIMAL }),
        currency: str('Payout currency, e.g. NGN or USD.'),
        reference: str('Your unique reference for this payout.'),
        recipient_id: str('Saved recipient ID.'),
        bank_account_number: str('Inline NGN destination account number.'),
        bank_code: str('Inline NGN destination bank code.'),
        memo: str('Optional note.'),
        idempotency_key: idempotencyKeyField,
      },
      ['amount', 'currency', 'reference'],
    ),
    write: true,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    handler: (a, ctx) =>
      withKey(a, (idempotencyKey) => {
        const params: Record<string, unknown> = pick(a, ['amount', 'currency', 'reference', 'recipient_id', 'memo']);
        if (a['bank_account_number'] || a['bank_code']) {
          params['destination'] = {
            type: 'BANK_ACCOUNT',
            bank_account: { account_number: a['bank_account_number'], bank_code: a['bank_code'] },
          };
        }
        return ctx.getClient().transfers.create(params as never, { idempotencyKey });
      }),
  },
  {
    name: 'daya_simulate_sandbox_deposit',
    title: 'Simulate a sandbox deposit',
    description:
      'Sandbox only. Pretend a customer paid into a funding account, or fund the merchant balance, and choose the outcome (COMPLETED, FAILED, REQUIRES_REVIEW...).',
    inputSchema: obj(
      {
        funding_account_scope: str('Defaults to CUSTOMER.', { enum: ['CUSTOMER', 'MERCHANT', 'BRIDGE'] }),
        funding_account_id: str('Funding account ID (CUSTOMER/MERCHANT).'),
        bridge_id: str('Bridge ID (BRIDGE).'),
        deposit_id: str('Existing bridge deposit to advance.'),
        currency: str('MERCHANT only.', { enum: ['NGN', 'USD'] }),
        amount: str('MERCHANT/BRIDGE only. Decimal string.', { pattern: DECIMAL }),
        scenario: str('Outcome to simulate.', {
          enum: [
            'DEFAULT',
            'PROCESSING',
            'WAITING_FOR_LIQUIDITY',
            'COMPLETED',
            'REQUIRES_REVIEW',
            'FAILED',
            'UNCERTAIN_PAYOUT',
            'LATE',
            'WRONG_ASSET',
            'WRONG_CHAIN',
            'REFUNDED',
          ],
        }),
        payout_scenario: str('Payout outcome.', { enum: ['DEFAULT', 'PROCESSING', 'SETTLED', 'FAILED'] }),
        idempotency_key: idempotencyKeyField,
      },
    ),
    write: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    handler: (a, ctx) =>
      withKey(a, (idempotencyKey) =>
        ctx.getClient().sandbox.createDeposit(
          pick(a, [
            'funding_account_scope',
            'funding_account_id',
            'bridge_id',
            'deposit_id',
            'currency',
            'amount',
            'scenario',
            'payout_scenario',
          ]) as never,
          { idempotencyKey },
        ),
      ),
  },
];
