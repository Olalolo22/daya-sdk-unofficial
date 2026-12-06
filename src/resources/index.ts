import type { RequestOptions } from '../http.js';
import type {
  Bank,
  Bridge,
  BridgeDeposit,
  CreateBridgeParams,
  CreateCustomerParams,
  CreateFundingAccountParams,
  CreateQuoteParams,
  CreateRecipientParams,
  CreateSandboxDepositParams,
  CreateTransferParams,
  CreateVirtualAccountParams,
  CreateWithdrawalParams,
  Customer,
  CustomerBalance,
  Deposit,
  Fees,
  FundingAccount,
  GetRateParams,
  ListCustomersParams,
  ListDepositsParams,
  ListFundingAccountsParams,
  ListTransfersParams,
  MerchantBalance,
  MerchantBalanceTransfer,
  MerchantFunding,
  Page,
  PageParams,
  Quote,
  Rate,
  Recipient,
  ResolveBankAccountParams,
  ResolvedBankAccount,
  SandboxDepositResult,
  SettlementDestination,
  SupportedChain,
  Transfer,
  UpdateCustomerParams,
  VirtualAccount,
  Withdrawal,
} from '../types.js';
import { DayaConfigError } from '../errors.js';
import { Resource, assertDecimal, requireId, toQuery } from './base.js';

export class Rates extends Resource {
  /** GET /v1/rates — a firm FX rate snapshot. */
  async get(params: GetRateParams, options?: RequestOptions): Promise<Rate> {
    return this.http.call({
      method: 'GET',
      path: '/v1/rates',
      query: { from: params.from ?? 'NGN', to: params.to, side: params.side },
      options,
    });
  }
}

export class Quotes extends Resource {
  /** POST /v1/quotes — preview an onramp/offramp payout. Read-only; nothing is locked. */
  async create(params: CreateQuoteParams, options?: RequestOptions): Promise<Quote> {
    const maxDecimals = params.source_currency === 'NGN' ? 2 : 6;
    assertDecimal('source_amount', params.source_amount, maxDecimals);
    if (params.developer_fee) assertDecimal('developer_fee.percentage', params.developer_fee.percentage, 4);
    const isNgn = (c: string) => c === 'NGN';
    if (isNgn(params.source_currency) === isNgn(params.destination_currency)) {
      throw new DayaConfigError('One side of a quote must be NGN and the other USDC or USDT');
    }
    return this.http.call({ method: 'POST', path: '/v1/quotes', body: params, safeToRetry: true, options });
  }
}

export class FeesResource extends Resource {
  /** GET /v1/fees — your merchant's fee schedule. Percentages are percent values, not bps. */
  async get(options?: RequestOptions): Promise<Fees> {
    return this.http.call({ method: 'GET', path: '/v1/fees', options });
  }
}

export class Chains extends Resource {
  /** GET /v1/supported-chains — public, live chain/token matrix. Prefer this over hard-coding. */
  async list(options?: RequestOptions): Promise<{ data: SupportedChain[] }> {
    return this.http.call({ method: 'GET', path: '/v1/supported-chains', noAuth: true, options });
  }

  /** Convenience: can this asset be deposited / withdrawn on this chain right now? */
  async supports(chain: string, asset: string, direction: 'deposit' | 'withdraw', options?: RequestOptions): Promise<boolean> {
    const { data } = await this.list(options);
    const entry = data.find((c) => c.chain?.toUpperCase() === chain.toUpperCase());
    const token = entry?.tokens?.find((t) => t.symbol?.toUpperCase() === asset.toUpperCase());
    if (!token) return false;
    return direction === 'deposit' ? token.deposit_enabled === true : token.withdraw_enabled === true;
  }
}

export class Banks extends Resource {
  /** GET /v1/banks — Nigerian banks and their codes. */
  async list(options?: RequestOptions): Promise<{ data: Bank[] }> {
    return this.http.call({ method: 'GET', path: '/v1/banks', options });
  }

  /** POST /v1/banks/resolve — look up the account name before paying out. */
  async resolve(params: ResolveBankAccountParams, options?: RequestOptions): Promise<ResolvedBankAccount> {
    return this.http.call({
      method: 'POST',
      path: '/v1/banks/resolve',
      body: params,
      unwrap: true,
      safeToRetry: true,
      options,
    });
  }
}

export class Customers extends Resource {
  async create(params: CreateCustomerParams, options?: RequestOptions): Promise<Customer> {
    if (!params.email) throw new DayaConfigError('email is required');
    return this.http.call({ method: 'POST', path: '/v1/customers', body: params, options });
  }

  async list(params?: ListCustomersParams, options?: RequestOptions): Promise<Page<Customer>> {
    return this.http.call({ method: 'GET', path: '/v1/customers', query: toQuery(params), options });
  }

  async get(id: string, options?: RequestOptions): Promise<Customer> {
    return this.http.call({ method: 'GET', path: `/v1/customers/${requireId('id', id)}`, options });
  }

  async update(id: string, params: UpdateCustomerParams, options?: RequestOptions): Promise<Customer> {
    return this.http.call({ method: 'PATCH', path: `/v1/customers/${requireId('id', id)}`, body: params, options });
  }

  async balances(id: string, options?: RequestOptions): Promise<{ data: CustomerBalance[] }> {
    return this.http.call({ method: 'GET', path: `/v1/customers/${requireId('id', id)}/balances`, options });
  }

  async virtualAccounts(id: string, options?: RequestOptions): Promise<Page<VirtualAccount>> {
    return this.http.call({ method: 'GET', path: `/v1/customers/${requireId('id', id)}/virtual-accounts`, options });
  }
}

export class FundingAccounts extends Resource {
  /**
   * POST /v1/funding-accounts — NGN virtual accounts (onramp) or stablecoin deposit addresses (offramp).
   * Requires an idempotency key; the SDK generates one if you don't pass `options.idempotencyKey`.
   */
  async create(params: CreateFundingAccountParams, options?: RequestOptions): Promise<FundingAccount> {
    validateFundingAccount(params);
    return this.http.call({ method: 'POST', path: '/v1/funding-accounts', body: params, idempotent: true, options });
  }

  async list(params?: ListFundingAccountsParams, options?: RequestOptions): Promise<Page<FundingAccount>> {
    return this.http.call({ method: 'GET', path: '/v1/funding-accounts', query: toQuery(params), options });
  }

  async get(id: string, options?: RequestOptions): Promise<FundingAccount> {
    return this.http.call({ method: 'GET', path: `/v1/funding-accounts/${requireId('id', id)}`, options });
  }

  async disable(id: string, options?: RequestOptions): Promise<FundingAccount> {
    return this.http.call({ method: 'POST', path: `/v1/funding-accounts/${requireId('id', id)}/disable`, options });
  }

  async updateSettlementDestination(
    id: string,
    destination: SettlementDestination,
    options?: RequestOptions,
  ): Promise<FundingAccount> {
    return this.http.call({
      method: 'PATCH',
      path: `/v1/funding-accounts/${requireId('id', id)}/settlement-destination`,
      body: destination,
      options,
    });
  }
}

/** Mirrors the valid combinations table on docs.daya.co/concepts/funding-accounts. */
const ALLOWED_DESTINATIONS: Record<string, string[]> = {
  'NGN_VIRTUAL_ACCOUNT:TEMPORARY': ['INTERNAL_BALANCE', 'NGN_BALANCE', 'ONCHAIN'],
  'NGN_VIRTUAL_ACCOUNT:PERMANENT': ['INTERNAL_BALANCE', 'NGN_BALANCE', 'CUSTOMER_NGN_BALANCE', 'ONCHAIN'],
  'CRYPTO_ADDRESS:TEMPORARY': ['INTERNAL_BALANCE', 'NGN_PAYOUT'],
  'CRYPTO_ADDRESS:PERMANENT': ['INTERNAL_BALANCE', 'CUSTOMER_NGN_BALANCE', 'NGN_PAYOUT'],
};

export function validateFundingAccount(p: CreateFundingAccountParams): void {
  if (!p.customer?.customer_id) throw new DayaConfigError('customer.customer_id is required');
  if (p.rail === 'NGN_VIRTUAL_ACCOUNT' && p.currency !== 'NGN') {
    throw new DayaConfigError('NGN_VIRTUAL_ACCOUNT funding accounts need currency: "NGN"');
  }
  if (p.rail === 'CRYPTO_ADDRESS' && (!p.asset || !p.chain)) {
    throw new DayaConfigError('CRYPTO_ADDRESS funding accounts need both asset and chain');
  }
  if (p.type === 'PERMANENT' && p.amount !== undefined) {
    throw new DayaConfigError('Permanent funding accounts do not accept amount');
  }
  if (p.type === 'TEMPORARY' && p.rail === 'NGN_VIRTUAL_ACCOUNT' && p.amount === undefined) {
    throw new DayaConfigError('Temporary NGN virtual accounts need an integer amount');
  }
  if (p.amount !== undefined && (!Number.isInteger(p.amount) || p.amount <= 0)) {
    throw new DayaConfigError('amount must be a positive integer for funding accounts');
  }
  const allowed = ALLOWED_DESTINATIONS[`${p.rail}:${p.type}`];
  if (allowed && !allowed.includes(p.settlement_destination?.type)) {
    throw new DayaConfigError(
      `settlement_destination.type "${p.settlement_destination?.type}" is not allowed for ${p.type} ${p.rail}. ` +
        `Allowed: ${allowed.join(', ')}`,
    );
  }
  if (p.settlement_destination?.type === 'NGN_PAYOUT' && !p.settlement_destination.destination_bank) {
    throw new DayaConfigError('NGN_PAYOUT needs settlement_destination.destination_bank (resolve the account first)');
  }
  if (p.developer_fee) assertDecimal('developer_fee.percentage', p.developer_fee.percentage, 4);
}

export class Deposits extends Resource {
  async list(params?: ListDepositsParams, options?: RequestOptions): Promise<Page<Deposit>> {
    return this.http.call({ method: 'GET', path: '/v1/deposits', query: toQuery(params), options });
  }

  async get(id: string, options?: RequestOptions): Promise<Deposit> {
    return this.http.call({ method: 'GET', path: `/v1/deposits/${requireId('id', id)}`, options });
  }
}

export class Recipients extends Resource {
  async create(params: CreateRecipientParams, options?: RequestOptions): Promise<Recipient> {
    return this.http.call({ method: 'POST', path: '/v1/recipients', body: params, unwrap: true, options });
  }

  async list(params?: PageParams, options?: RequestOptions): Promise<Page<Recipient>> {
    return this.http.call({ method: 'GET', path: '/v1/recipients', query: toQuery(params), options });
  }

  async get(id: string, options?: RequestOptions): Promise<Recipient> {
    return this.http.call({ method: 'GET', path: `/v1/recipients/${requireId('id', id)}`, unwrap: true, options });
  }

  async delete(id: string, options?: RequestOptions): Promise<unknown> {
    return this.http.call({ method: 'DELETE', path: `/v1/recipients/${requireId('id', id)}`, options });
  }
}

export class Transfers extends Resource {
  /**
   * POST /v1/transfers — send NGN, USD (ACH/wire/RTP) or SWIFT payouts.
   * Requires an idempotency key; the SDK generates one if you don't pass `options.idempotencyKey`.
   */
  async create(params: CreateTransferParams, options?: RequestOptions): Promise<Transfer> {
    assertDecimal('amount', params.amount);
    if (!params.reference) throw new DayaConfigError('reference is required');
    if (!params.recipient_id && !params.destination) {
      throw new DayaConfigError('Pass either recipient_id or an inline destination');
    }
    return this.http.call({ method: 'POST', path: '/v1/transfers', body: params, idempotent: true, options });
  }

  async list(params?: ListTransfersParams, options?: RequestOptions): Promise<Page<Transfer>> {
    return this.http.call({ method: 'GET', path: '/v1/transfers', query: toQuery(params), options });
  }

  async get(id: string, options?: RequestOptions): Promise<Transfer> {
    return this.http.call({ method: 'GET', path: `/v1/transfers/${requireId('id', id)}`, options });
  }

  /** GET /v1/supported-usd-payout-rails — which USD rails (ACH, wire, RTP...) are enabled for you. */
  async usdPayoutRails(options?: RequestOptions): Promise<{ data: string[] }> {
    return this.http.call({ method: 'GET', path: '/v1/supported-usd-payout-rails', options });
  }
}

export class VirtualAccounts extends Resource {
  /** POST /v1/virtual-accounts — USD/EUR bank accounts for tier-2-verified customers. */
  async create(params: CreateVirtualAccountParams, options?: RequestOptions): Promise<VirtualAccount> {
    if (!params.customer_id) throw new DayaConfigError('customer_id is required');
    return this.http.call({ method: 'POST', path: '/v1/virtual-accounts', body: params, options });
  }

  async list(params?: PageParams, options?: RequestOptions): Promise<Page<VirtualAccount>> {
    return this.http.call({ method: 'GET', path: '/v1/virtual-accounts', query: toQuery(params), options });
  }

  async get(id: string, options?: RequestOptions): Promise<VirtualAccount> {
    return this.http.call({ method: 'GET', path: `/v1/virtual-accounts/${requireId('id', id)}`, options });
  }

  async listDeposits(params?: PageParams, options?: RequestOptions): Promise<Page<Deposit>> {
    return this.http.call({ method: 'GET', path: '/v1/virtual-account-deposits', query: toQuery(params), options });
  }

  async getDeposit(id: string, options?: RequestOptions): Promise<Deposit> {
    return this.http.call({ method: 'GET', path: `/v1/virtual-account-deposits/${requireId('id', id)}`, options });
  }
}

export class Merchant extends Resource {
  async balance(options?: RequestOptions): Promise<MerchantBalance> {
    return this.http.call({ method: 'GET', path: '/v1/merchant/balance', unwrap: true, options });
  }

  /** Move USD from your collection balance into your withdrawal balance. */
  async transferBalance(amountUsd: string, options?: RequestOptions): Promise<MerchantBalance> {
    assertDecimal('amount_usd', amountUsd);
    return this.http.call({
      method: 'POST',
      path: '/v1/merchant/balance/transfer',
      body: { amount_usd: amountUsd },
      unwrap: true,
      options,
    });
  }

  async listBalanceTransfers(params?: PageParams, options?: RequestOptions): Promise<Page<MerchantBalanceTransfer>> {
    return this.http.call({ method: 'GET', path: '/v1/merchant/balance/transfers', query: toQuery(params), options });
  }

  async funding(options?: RequestOptions): Promise<MerchantFunding> {
    return this.http.call({ method: 'GET', path: '/v1/merchant/funding', unwrap: true, options });
  }

  async updateNgnSettlementDestination(
    destination: 'USD_BALANCE' | 'NGN_BALANCE',
    options?: RequestOptions,
  ): Promise<MerchantFunding> {
    return this.http.call({
      method: 'PATCH',
      path: '/v1/merchant/funding/settlement-destination',
      body: { ngn_settlement_destination: destination },
      unwrap: true,
      options,
    });
  }

  /**
   * POST /v1/merchant/withdrawals — withdraw on-chain. Note: this endpoint wraps its result in
   * `data`, but GET /v1/merchant/withdrawals/{id} does not. The SDK hides that difference.
   */
  async createWithdrawal(params: CreateWithdrawalParams, options?: RequestOptions): Promise<{ transaction_id?: string }> {
    assertDecimal('amount', params.amount);
    assertDecimal('amount_usd', params.amount_usd);
    return this.http.call({
      method: 'POST',
      path: '/v1/merchant/withdrawals',
      body: params,
      idempotent: true,
      unwrap: true,
      options,
    });
  }

  async listWithdrawals(params?: PageParams, options?: RequestOptions): Promise<Page<Withdrawal>> {
    return this.http.call({ method: 'GET', path: '/v1/merchant/withdrawals', query: toQuery(params), options });
  }

  async getWithdrawal(id: string, options?: RequestOptions): Promise<Withdrawal> {
    return this.http.call({ method: 'GET', path: `/v1/merchant/withdrawals/${requireId('id', id)}`, options });
  }
}

export class Bridges extends Resource {
  /** POST /v1/bridges — needs a key with the `withdraw` scope (`write` alone is not enough). */
  async create(params: CreateBridgeParams, options?: RequestOptions): Promise<Bridge> {
    assertDecimal('amount', params.amount, 6);
    return this.http.call({ method: 'POST', path: '/v1/bridges', body: params, idempotent: true, options });
  }

  async list(params?: PageParams, options?: RequestOptions): Promise<Page<Bridge>> {
    return this.http.call({ method: 'GET', path: '/v1/bridges', query: toQuery(params), options });
  }

  async get(id: string, options?: RequestOptions): Promise<Bridge> {
    return this.http.call({ method: 'GET', path: `/v1/bridges/${requireId('id', id)}`, options });
  }

  async listDeposits(id: string, params?: PageParams, options?: RequestOptions): Promise<Page<BridgeDeposit>> {
    return this.http.call({
      method: 'GET',
      path: `/v1/bridges/${requireId('id', id)}/deposits`,
      query: toQuery(params),
      options,
    });
  }
}

export class Sandbox extends Resource {
  constructor(
    http: ConstructorParameters<typeof Resource>[0],
    private readonly isSandbox: () => boolean,
  ) {
    super(http);
  }

  /**
   * POST /v1/sandbox/deposits — simulate a deposit. Sandbox only; the SDK refuses to send it
   * to production.
   */
  async createDeposit(params: CreateSandboxDepositParams, options?: RequestOptions): Promise<SandboxDepositResult> {
    if (!this.isSandbox()) throw new DayaConfigError('Sandbox deposits only work with environment: "sandbox"');
    const scope = params.funding_account_scope ?? 'CUSTOMER';
    if (scope === 'CUSTOMER') {
      if (!params.funding_account_id) throw new DayaConfigError('CUSTOMER scope needs funding_account_id');
      if (params.amount !== undefined || params.currency !== undefined) {
        throw new DayaConfigError('CUSTOMER scope does not accept amount or currency');
      }
    }
    if (scope === 'MERCHANT') {
      if (!params.funding_account_id) throw new DayaConfigError('MERCHANT scope needs funding_account_id');
      if (params.currency === 'NGN' && params.amount === undefined) {
        throw new DayaConfigError('MERCHANT NGN deposits need an amount');
      }
    }
    if (scope === 'BRIDGE') {
      if (!params.bridge_id) throw new DayaConfigError('BRIDGE scope needs bridge_id');
      if (params.funding_account_id) throw new DayaConfigError('BRIDGE scope does not accept funding_account_id');
    }
    const maxDecimals = params.currency === 'NGN' ? 2 : 6;
    assertDecimal('amount', params.amount, maxDecimals);
    // MERCHANT and BRIDGE-create need an idempotency key; sending one is harmless elsewhere.
    const idempotent = scope === 'MERCHANT' || (scope === 'BRIDGE' && !params.deposit_id);
    return this.http.call({ method: 'POST', path: '/v1/sandbox/deposits', body: params, idempotent, options });
  }
}
