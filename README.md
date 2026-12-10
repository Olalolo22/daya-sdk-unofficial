# Daya SDK (unofficial)

A TypeScript toolkit for building on [Daya](https://daya.co): the API that moves money between naira and USDC/USDT, and pays out to Nigerian, US and SWIFT bank accounts.

It has two parts:

1. **An SDK.** Typed functions for every Business API endpoint, so you write `daya.quotes.create(...)` instead of hand-rolling HTTP calls.
2. **An MCP server.** It lets AI assistants like Claude, Cursor or Copilot check rates, preview quotes, look up deposits and, if you allow it, create payouts in Daya's sandbox.

> **Unofficial and community-built.** I'm not affiliated with Daya. I built this from Daya's public docs and the API file they publish. MIT licensed, and happy to rename or hand it over if the Daya team prefers.

> **Status: not yet tested against Daya's live sandbox.** I don't have sandbox keys yet. Everything is checked with 119 automated tests that use fake Daya responses built from the docs. Treat it as a strong first draft until it has run against the real sandbox.

---

## Why this exists

Daya has a solid API and docs written with AI tools in mind (`llms.txt`, an AI scenario FAQ). What it doesn't have yet is an official SDK, CLI or MCP server, so every team writes the same plumbing: auth headers, retry logic, idempotency keys, webhook checks. This package does that once.

What it handles for you:

- **Safe retries.** If Daya is briefly down (503) or the network drops, the request is retried. Payment writes are only ever retried with the *same* idempotency key, so a retry can't send money twice.
- **Idempotency keys.** Daya requires one on create endpoints. The SDK adds one automatically, or uses yours.
- **Amount mistakes caught early.** Daya rejects amounts sent as numbers (`150000`) or in exponent form (`1e5`). The SDK stops those before they're sent, along with too many decimal places (2 for NGN, 6 for crypto).
- **Wrong-environment keys.** A live key on sandbox, or a test key on production, is caught with a clear message.
- **Funding account rules.** The docs' table of which settlement options go with which account type is built in, so invalid combinations fail locally with a helpful error.
- **Webhook checks.** Constant-time signature checking, plus optional duplicate blocking (see the note on replays below).
- **One response shape.** Some Daya endpoints wrap results in `data` and some don't. Sometimes create and get differ on the same resource. The SDK smooths that out.
- **Zero runtime dependencies.** Just Node 18+.

---

## Install

Not on npm yet. Install straight from GitHub (it builds itself on install):

```bash
npm install github:Olalolo22/daya-sdk-unofficial
```

## Quick start

```ts
import { DayaClient } from 'daya-sdk-unofficial';

// Uses sandbox by default. Reads DAYA_API_KEY if you don't pass apiKey.
const daya = new DayaClient({ apiKey: process.env.DAYA_API_KEY });

// 1. What will a customer get for ₦150,000 in USDC on Base?
const quote = await daya.quotes.create({
  source_currency: 'NGN',
  destination_currency: 'USDC',
  source_amount: '150000.00', // amounts are always strings
  chain: 'BASE',
});
console.log(quote.destination_amount, quote.fees);

// 2. Give a customer a reusable USDC address that credits your balance
const account = await daya.fundingAccounts.create({
  type: 'PERMANENT',
  rail: 'CRYPTO_ADDRESS',
  customer: { customer_id: 'cus_123' },
  asset: 'USDC',
  chain: 'BASE',
  settlement_destination: { type: 'INTERNAL_BALANCE' },
});

// 3. Pay out naira — check the account name first
const { account_name } = await daya.banks.resolve({ account_number: '0123456789', bank_code: '044' });
const transfer = await daya.transfers.create({
  amount: '25000.00',
  currency: 'NGN',
  reference: 'invoice-1042',
  destination: {
    type: 'BANK_ACCOUNT',
    bank_account: { account_number: '0123456789', bank_code: '044' },
  },
});
```

Going live is one switch: `new DayaClient({ apiKey, environment: 'production' })`.

### Going through every page of results

```ts
import { paginate } from 'daya-sdk-unofficial';

for await (const deposit of paginate((p) => daya.deposits.list({ ...p, status: 'COMPLETED' }))) {
  console.log(deposit.id, deposit.amount);
}
```

### Handling errors

```ts
import { DayaApiError } from 'daya-sdk-unofficial';

try {
  await daya.fees.get();
} catch (err) {
  if (err instanceof DayaApiError) {
    console.log(err.status, err.code, err.requestId); // share requestId with Daya support
  }
}
```

### Retrying a payout yourself

Pass your own idempotency key and keep it. Reusing it later can't create a second payout:

```ts
await daya.transfers.create({ ...params }, { idempotencyKey: 'payout-invoice-1042' });
```

Daya keeps keys for 24 hours, so a retry after that may create a new payout.

### Webhooks

```ts
import express from 'express';
import { constructEvent, memoryDeduper } from 'daya-sdk-unofficial';

const isDuplicate = memoryDeduper(); // use Redis or your database in production

app.post('/webhooks/daya', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const event = await constructEvent(req.body, req.header('x-daya-signature'), process.env.DAYA_WEBHOOK_SECRET!, {
      isDuplicate,
    });
    if (event.event === 'deposit.completed') {
      // credit the customer
    }
    res.sendStatus(200);
  } catch {
    res.status(401).json({ error: 'Invalid signature' });
  }
});
```

**About duplicates:** Daya retries failed deliveries (up to ten attempts within 24 hours) and recommends using the event `id` to skip ones you've already handled. Passing `isDuplicate` does that for you. Since the signature covers only the body, you can also set `maxAgeSeconds` to reject old events. The `timestamp` field sits inside the signed body, so keep it above 24 hours to allow for Daya's retries.

### Sandbox testing

```ts
// Pretend a customer paid into a funding account, and pick the outcome
await daya.sandbox.createDeposit({ funding_account_id: account.id!, scenario: 'COMPLETED' });
```

In sandbox, ordinary USDC/USDT flows only work on `ETHEREUM`.

---

## What's covered

| Area | Methods |
|---|---|
| Rates, quotes, fees | `rates.get`, `quotes.create`, `fees.get` |
| Chains | `chains.list`, `chains.supports` |
| Banks | `banks.list`, `banks.resolve` |
| Customers | `create`, `list`, `get`, `update`, `balances`, `virtualAccounts` |
| Funding accounts | `create`, `list`, `get`, `disable`, `updateSettlementDestination` |
| Deposits | `list`, `get` |
| Recipients | `create`, `list`, `get`, `delete` |
| Transfers | `create`, `list`, `get`, `usdPayoutRails` |
| USD/EUR virtual accounts | `create`, `list`, `get`, `listDeposits`, `getDeposit` |
| Merchant | `balance`, `transferBalance`, `listBalanceTransfers`, `funding`, `updateNgnSettlementDestination`, `createWithdrawal`, `listWithdrawals`, `getWithdrawal` |
| Bridges | `create`, `list`, `get`, `listDeposits` |
| Sandbox | `sandbox.createDeposit` |
| Webhooks | `verifySignature`, `constructEvent`, `computeSignature`, `memoryDeduper` |

Not included yet: KYC submission (tier 1/2, hosted sessions, business verification), document upload, information requests (RFIs), the legacy onramp/offramp/payout endpoints, and the separate Pro, Coins and Stocks APIs.

---

## MCP server

### Set up

Add this to your AI tool's MCP settings (Claude Desktop, Claude Code, Cursor and others use the same shape):

```json
{
  "mcpServers": {
    "daya": {
      "command": "npx",
      "args": ["-y", "-p", "github:Olalolo22/daya-sdk-unofficial", "daya-mcp"],
      "env": {
        "DAYA_API_KEY": "daya_sk_test_...",
        "DAYA_ENVIRONMENT": "sandbox"
      }
    }
  }
}
```

If you're running from a clone instead: `npm install && npm run build`, then point `command` at `node` with `args: ["/path/to/dist/src/mcp/bin.js"]`.

### Safety switches

Payments are real money, so the defaults are cautious:

| Setting | Default | What it does |
|---|---|---|
| `DAYA_ENVIRONMENT` | `sandbox` | `production` only when you say so |
| `DAYA_MCP_ALLOW_WRITES` | off | Read-only until set to `true`. Adds the tools that create customers, funding accounts and transfers, and the sandbox deposit simulator |
| `DAYA_MCP_ALLOW_PRODUCTION_WRITES` | off | In production, write tools stay off unless this is also `true` |
| `DAYA_WEBHOOK_SECRET` | — | Enables the local webhook-checking tool |

Every write tool returns the idempotency key it used, so the assistant can retry without creating a duplicate.

### Tools

**Read-only (always on):** `daya_get_rate`, `daya_preview_quote`, `daya_get_fees`, `daya_list_supported_chains`, `daya_list_banks` (with name search), `daya_resolve_bank_account`, `daya_list_customers`, `daya_get_customer`, `daya_list_funding_accounts`, `daya_get_funding_account`, `daya_list_deposits`, `daya_get_deposit`, `daya_list_transfers`, `daya_get_transfer`, `daya_list_recipients`, `daya_get_merchant_balance`, `daya_list_withdrawals`, `daya_list_virtual_accounts`, `daya_verify_webhook`

**Writes (only when enabled):** `daya_create_customer`, `daya_create_funding_account`, `daya_create_transfer`, `daya_simulate_sandbox_deposit` (sandbox only)

### Things to ask your assistant

- "What's the USDT sell rate right now, and what would 250 USDT on Tron pay out in naira after fees?"
- "Show me deposits that need review from the last 7 days."
- "Create a sandbox customer, give them a USDC address on Ethereum, then simulate a completed deposit."

---

## Development

```bash
npm install
npm test        # builds, then runs the test suite
```

The tests check that every SDK method and every MCP tool calls the right endpoint (against Daya's published API file), that retries reuse idempotency keys, that writes without a key are never retried, that webhook signatures match Daya's documented recipe, and that the MCP server speaks the protocol correctly over stdio.

## License

MIT. "Daya" is a trademark of its owner; this project is not endorsed by Daya.

[![M8ven Score](https://m8ven.ai/badge/mcp/olalolo22-daya-sdk-unofficial-qad664?v=633ac227021871fe4e3f8b7000d80b3f)](https://m8ven.ai/mcp/olalolo22-daya-sdk-unofficial-qad664?s=readme)
