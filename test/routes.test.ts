import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DayaClient } from '../src/index.js';
import { makeClient } from './helpers.js';

/** Every SDK method must hit the method + path listed in Daya's published spec. */
const ROUTES: Array<[string, (c: DayaClient) => Promise<unknown>, string, string, boolean?]> = [
  ['rates.get', (c) => c.rates.get({ to: 'USDT', side: 'SELL' }), 'GET', '/v1/rates'],
  ['quotes.create', (c) => c.quotes.create({ source_currency: 'NGN', destination_currency: 'USDC', source_amount: '150000.00', chain: 'BASE' }), 'POST', '/v1/quotes'],
  ['fees.get', (c) => c.fees.get(), 'GET', '/v1/fees'],
  ['chains.list', (c) => c.chains.list(), 'GET', '/v1/supported-chains'],
  ['banks.list', (c) => c.banks.list(), 'GET', '/v1/banks'],
  ['banks.resolve', (c) => c.banks.resolve({ account_number: '0123456789', bank_code: '044' }), 'POST', '/v1/banks/resolve'],
  ['customers.create', (c) => c.customers.create({ email: 'a@b.co' }), 'POST', '/v1/customers'],
  ['customers.list', (c) => c.customers.list(), 'GET', '/v1/customers'],
  ['customers.get', (c) => c.customers.get('c 1'), 'GET', '/v1/customers/c%201'],
  ['customers.update', (c) => c.customers.update('c1', { first_name: 'Ada' }), 'PATCH', '/v1/customers/c1'],
  ['customers.balances', (c) => c.customers.balances('c1'), 'GET', '/v1/customers/c1/balances'],
  ['customers.virtualAccounts', (c) => c.customers.virtualAccounts('c1'), 'GET', '/v1/customers/c1/virtual-accounts'],
  ['fundingAccounts.create', (c) => c.fundingAccounts.create({ type: 'TEMPORARY', rail: 'NGN_VIRTUAL_ACCOUNT', currency: 'NGN', amount: 50000, customer: { customer_id: 'c1' }, settlement_destination: { type: 'NGN_BALANCE' } }), 'POST', '/v1/funding-accounts', true],
  ['fundingAccounts.list', (c) => c.fundingAccounts.list({ limit: 10 }), 'GET', '/v1/funding-accounts'],
  ['fundingAccounts.get', (c) => c.fundingAccounts.get('fa1'), 'GET', '/v1/funding-accounts/fa1'],
  ['fundingAccounts.disable', (c) => c.fundingAccounts.disable('fa1'), 'POST', '/v1/funding-accounts/fa1/disable'],
  ['fundingAccounts.updateSettlementDestination', (c) => c.fundingAccounts.updateSettlementDestination('fa1', { type: 'INTERNAL_BALANCE' }), 'PATCH', '/v1/funding-accounts/fa1/settlement-destination'],
  ['deposits.list', (c) => c.deposits.list({ status: 'COMPLETED' }), 'GET', '/v1/deposits'],
  ['deposits.get', (c) => c.deposits.get('d1'), 'GET', '/v1/deposits/d1'],
  ['recipients.create', (c) => c.recipients.create({ type: 'BANK_ACCOUNT', bank_account: { account_number: '0123456789', bank_code: '044' } }), 'POST', '/v1/recipients'],
  ['recipients.list', (c) => c.recipients.list(), 'GET', '/v1/recipients'],
  ['recipients.get', (c) => c.recipients.get('r1'), 'GET', '/v1/recipients/r1'],
  ['recipients.delete', (c) => c.recipients.delete('r1'), 'DELETE', '/v1/recipients/r1'],
  ['transfers.create', (c) => c.transfers.create({ amount: '1000', currency: 'NGN', reference: 'x', recipient_id: 'r1' }), 'POST', '/v1/transfers', true],
  ['transfers.list', (c) => c.transfers.list(), 'GET', '/v1/transfers'],
  ['transfers.get', (c) => c.transfers.get('t1'), 'GET', '/v1/transfers/t1'],
  ['transfers.usdPayoutRails', (c) => c.transfers.usdPayoutRails(), 'GET', '/v1/supported-usd-payout-rails'],
  ['virtualAccounts.create', (c) => c.virtualAccounts.create({ customer_id: 'c1', currency: 'USD' }), 'POST', '/v1/virtual-accounts'],
  ['virtualAccounts.list', (c) => c.virtualAccounts.list(), 'GET', '/v1/virtual-accounts'],
  ['virtualAccounts.get', (c) => c.virtualAccounts.get('va1'), 'GET', '/v1/virtual-accounts/va1'],
  ['virtualAccounts.listDeposits', (c) => c.virtualAccounts.listDeposits(), 'GET', '/v1/virtual-account-deposits'],
  ['virtualAccounts.getDeposit', (c) => c.virtualAccounts.getDeposit('vd1'), 'GET', '/v1/virtual-account-deposits/vd1'],
  ['merchant.balance', (c) => c.merchant.balance(), 'GET', '/v1/merchant/balance'],
  ['merchant.transferBalance', (c) => c.merchant.transferBalance('25.00'), 'POST', '/v1/merchant/balance/transfer'],
  ['merchant.listBalanceTransfers', (c) => c.merchant.listBalanceTransfers(), 'GET', '/v1/merchant/balance/transfers'],
  ['merchant.funding', (c) => c.merchant.funding(), 'GET', '/v1/merchant/funding'],
  ['merchant.updateNgnSettlementDestination', (c) => c.merchant.updateNgnSettlementDestination('NGN_BALANCE'), 'PATCH', '/v1/merchant/funding/settlement-destination'],
  ['merchant.createWithdrawal', (c) => c.merchant.createWithdrawal({ chain: 'SOLANA', token: 'USDC', destination_address: 'So1', amount: '5' }), 'POST', '/v1/merchant/withdrawals', true],
  ['merchant.listWithdrawals', (c) => c.merchant.listWithdrawals(), 'GET', '/v1/merchant/withdrawals'],
  ['merchant.getWithdrawal', (c) => c.merchant.getWithdrawal('w1'), 'GET', '/v1/merchant/withdrawals/w1'],
  ['bridges.create', (c) => c.bridges.create({ type: 'X', asset: 'USDT', deposit_chain: 'POLYGON', destination_chain: 'SOLANA', destination_address: 'a', refund_address: 'b' }), 'POST', '/v1/bridges', true],
  ['bridges.list', (c) => c.bridges.list(), 'GET', '/v1/bridges'],
  ['bridges.get', (c) => c.bridges.get('b1'), 'GET', '/v1/bridges/b1'],
  ['bridges.listDeposits', (c) => c.bridges.listDeposits('b1'), 'GET', '/v1/bridges/b1/deposits'],
  ['sandbox.createDeposit', (c) => c.sandbox.createDeposit({ funding_account_id: 'fa1', scenario: 'COMPLETED' }), 'POST', '/v1/sandbox/deposits'],
];

describe('routes match the published spec', () => {
  for (const [name, call, method, path, needsKey] of ROUTES) {
    it(`${name} -> ${method} ${path}`, async () => {
      const { client, calls } = makeClient([{ body: { data: [] } }]);
      await call(client);
      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.method, method);
      assert.equal(new URL(calls[0]!.url).pathname, path);
      if (needsKey) assert.ok(calls[0]!.headers['X-Idempotency-Key'], 'create endpoint must send X-Idempotency-Key');
    });
  }
});
