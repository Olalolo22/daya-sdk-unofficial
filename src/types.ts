/**
 * Types for the Daya Business API.
 *
 * Derived from Daya's public docs (docs.daya.co) and the published Swagger 2.0 file at
 * https://docs.daya.co/api-reference/openapi.json. Field names are kept exactly as the API
 * sends them (snake_case) so nothing is lost in translation.
 *
 * Money amounts are decimal STRINGS. Daya rejects JSON numbers and exponent notation for
 * amounts such as `source_amount`, so the SDK never turns them into floats.
 */

/** A positive decimal written as a string, e.g. "150000.00" or "100.000000". */
export type DecimalString = string;
/** An RFC 3339 / ISO 8601 timestamp string. */
export type Timestamp = string;

export type Environment = 'sandbox' | 'production';

export type Stablecoin = 'USDC' | 'USDT';

/**
 * Chain identifiers. The settlement enums in Daya's spec list 8 chains, while the Supported
 * Chains page also lists SUI, TEMPO and OPTIMISM. We accept any string so the SDK keeps working
 * as Daya adds networks; call `client.chains.list()` for the live matrix.
 */
export type Chain =
  | 'APTOS'
  | 'BASE'
  | 'BSC'
  | 'CELO'
  | 'ETHEREUM'
  | 'OPTIMISM'
  | 'POLYGON'
  | 'SOLANA'
  | 'SUI'
  | 'TEMPO'
  | 'TRON'
  | (string & {});

// ---------- Shared ----------

export interface PageParams {
  /** Page number, starting at 1. */
  page?: number;
  /** Results per page. Limits vary by endpoint (e.g. transfers max 100, deposits max 200). */
  limit?: number;
}

export interface Page<T> {
  data: T[];
  limit?: number;
  page?: number;
  total?: number;
  total_pages?: number;
}

export interface FeeAmount {
  amount?: DecimalString;
  currency?: string;
}

export interface DeveloperFee {
  /** Percentage as a decimal string, 0 to 50, up to 4 decimal places. */
  percentage: DecimalString;
}

// ---------- Rates, quotes, fees, chains ----------

export interface GetRateParams {
  /** Source currency. Daya currently only allows NGN. */
  from?: 'NGN';
  to: 'USDC' | 'USDT' | 'USD';
  /** BUY = merchant buys crypto, SELL = merchant sells crypto. */
  side: 'BUY' | 'SELL';
}

export interface Rate {
  rate_id: string;
  from: string;
  to: string;
  side: 'BUY' | 'SELL';
  /** The docs page types this as a number; the Swagger file types it as a string. */
  rate: number | string;
  inverse_rate?: number | string;
  fee_bps?: number;
  min_deposit_ngn?: number | string;
  created_at?: Timestamp;
  expires_at: Timestamp;
}

export interface CreateQuoteParams {
  source_currency: 'NGN' | Stablecoin;
  destination_currency: 'NGN' | Stablecoin;
  source_amount: DecimalString;
  chain: Chain;
  destination_address?: string;
  developer_fee?: DeveloperFee;
}

export interface QuoteFee {
  type?: 'DEPOSIT' | 'CRYPTO_PAYOUT' | 'BANK_PAYOUT' | 'DEVELOPER';
  amount?: DecimalString;
  currency?: string;
}

export interface Quote {
  source_currency?: string;
  source_amount?: DecimalString;
  destination_currency?: string;
  destination_amount?: DecimalString;
  chain?: Chain;
  side?: 'BUY' | 'SELL';
  rate?: DecimalString;
  rate_unit?: 'NGN_PER_USD';
  rate_id?: string;
  fees?: QuoteFee[];
  /** Always true: quotes are previews and the payout is not locked. */
  is_estimate?: boolean;
  expires_at?: Timestamp;
}

export interface Fees {
  ngn?: {
    deposit_fee_percent?: DecimalString;
    deposit_fee_cap?: FeeAmount;
    transfer_fee_percent?: DecimalString;
    transfer_fee_cap?: FeeAmount;
    low_value_transfer_fee?: FeeAmount;
    low_value_transfer_threshold?: FeeAmount;
    minimum_transfer_amount?: FeeAmount;
  };
  usd_virtual_account?: { deposit_fee_percent?: DecimalString };
  usd_transfers?: { fee_percent?: DecimalString };
  crypto_withdrawals?: {
    default_fee?: FeeAmount;
    ethereum_fee?: FeeAmount;
    tron_fee?: FeeAmount;
  };
}

export interface SupportedChainToken {
  symbol?: string;
  display_name?: string;
  icon?: string;
  decimals?: number;
  contract_address?: string;
  deposit_enabled?: boolean;
  withdraw_enabled?: boolean;
}

export interface SupportedChain {
  chain?: Chain;
  display_name?: string;
  chain_id?: number;
  icon?: string;
  tokens?: SupportedChainToken[];
}

// ---------- Banks ----------

export interface Bank {
  code?: string;
  name?: string;
}

export interface ResolveBankAccountParams {
  account_number: string;
  bank_code: string;
}

export interface ResolvedBankAccount {
  account_number?: string;
  account_name?: string;
}

// ---------- Customers ----------

export interface CreateCustomerParams {
  email: string;
  first_name?: string;
  last_name?: string;
}

export type UpdateCustomerParams = Partial<CreateCustomerParams>;

export interface CustomerCapability {
  name?: string;
  status?: string;
  guidance?: string;
  rejection_reasons?: string[];
  requested_information?: string[];
}

export interface Customer {
  id?: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  is_verified?: boolean;
  tier_1_kyc_complete?: boolean;
  tier_2_kyc_complete?: boolean;
  capabilities?: CustomerCapability[];
  rejection_reasons?: unknown;
  paystack_funding_account_readiness?: {
    status?: 'READY' | 'REQUIRES_INFORMATION';
    missing_fields?: string[];
    account_number_last4?: string;
    bank_code?: string;
    updated_at?: Timestamp;
  };
  created_at?: Timestamp;
  updated_at?: Timestamp;
}

export interface CustomerBalance {
  customer_id?: string;
  currency?: string;
  available?: DecimalString;
  pending?: DecimalString;
  locked?: DecimalString;
}

export interface ListCustomersParams extends PageParams {
  [filter: string]: string | number | boolean | undefined;
}

// ---------- Funding accounts ----------

export type FundingAccountType = 'TEMPORARY' | 'PERMANENT';
export type FundingAccountRail = 'NGN_VIRTUAL_ACCOUNT' | 'CRYPTO_ADDRESS';
export type SettlementDestinationType =
  | 'INTERNAL_BALANCE'
  | 'NGN_BALANCE'
  | 'CUSTOMER_NGN_BALANCE'
  | 'ONCHAIN'
  | 'NGN_PAYOUT';

export interface BankDestination {
  account_number: string;
  bank_code: string;
  account_name?: string;
}

export interface SettlementDestination {
  type: SettlementDestinationType;
  destination_address?: string;
  destination_asset?: Stablecoin;
  destination_chain?: Chain;
  destination_bank?: BankDestination;
  rate_id?: string;
}

export interface CreateFundingAccountParams {
  type: FundingAccountType;
  rail: FundingAccountRail;
  customer: { customer_id: string };
  settlement_destination: SettlementDestination;
  /** Required ("NGN") for NGN_VIRTUAL_ACCOUNT. Omit for crypto. */
  currency?: 'NGN';
  /** Required for CRYPTO_ADDRESS. */
  asset?: Stablecoin;
  /** Required for CRYPTO_ADDRESS. Sandbox only supports ETHEREUM. */
  chain?: Chain;
  /** Integer. Required for temporary NGN accounts; not allowed on permanent accounts. */
  amount?: number;
  developer_fee?: DeveloperFee;
}

export interface FundingAccountInstruction {
  type?: string;
  status?: string;
  provider?: string;
  currency?: string;
  chain?: Chain;
  address?: string;
  account_name?: string;
  account_number?: string;
  bank_code?: string;
  bank_name?: string;
  expires_at?: Timestamp;
  required_fields?: string[];
  failure?: { code?: string; message?: string };
  provider_availability?: { status?: string; message?: string };
}

export interface FundingAccount {
  id?: string;
  object?: string;
  type?: FundingAccountType;
  rail?: FundingAccountRail;
  status?: string;
  customer_id?: string;
  currency?: string;
  asset?: string;
  chain?: Chain;
  amount?: DecimalString;
  instructions?: FundingAccountInstruction[];
  settlement_destination?: Record<string, unknown>;
  developer_fee?: { percentage?: DecimalString };
  failure_code?: string;
  failure_message?: string;
  expires_at?: Timestamp;
  disabled_at?: Timestamp;
  created_at?: Timestamp;
  updated_at?: Timestamp;
}

export interface ListFundingAccountsParams extends PageParams {
  [filter: string]: string | number | boolean | undefined;
}

// ---------- Deposits ----------

export type DepositStatus =
  | 'PENDING'
  | 'RECEIVED'
  | 'PROCESSING'
  | 'REQUIRES_REVIEW'
  | 'COMPLETED'
  | 'FLAGGED'
  | 'FAILED'
  | 'REVERSED';

export interface ListDepositsParams extends PageParams {
  type?: 'NGN_DEPOSIT' | 'CRYPTO_DEPOSIT';
  status?: DepositStatus;
  /** Exact match, NGN deposits only. */
  payment_reference?: string;
  /** RFC 3339, inclusive. */
  from?: Timestamp;
  /** RFC 3339, exclusive. */
  to?: Timestamp;
  onramp_id?: string;
  offramp_id?: string;
}

export interface Deposit {
  id?: string;
  amount?: DecimalString;
  currency?: string;
  status?: DepositStatus | string;
  settlement_status?: string;
  tx_hash?: string;
  customer_amount?: { amount?: DecimalString; currency?: string };
  developer_fee?: { amount?: DecimalString; currency?: string; percentage?: DecimalString };
  fees?: { total_fee_usd?: DecimalString; deposit_fee?: FeeAmount; withdrawal_fee?: FeeAmount };
  refund?: {
    amount?: DecimalString;
    code?: string;
    currency?: string;
    reason?: string;
    reference?: string;
    refunded_at?: Timestamp;
  };
  sender?: { account_number?: string; bank_name?: string; name?: string };
  [field: string]: unknown;
}

// ---------- Recipients & transfers ----------

export interface RecipientAddress {
  street_line_1: string;
  street_line_2?: string;
  city: string;
  state?: string;
  postal_code: string;
  country: string;
}

export interface CryptoAddressInput {
  address: string;
  asset: string;
  chain: Chain;
}

export interface UsBankAccountInput {
  account_number: string;
  routing_number: string;
  account_owner_name: string;
  bank_name: string;
  account_type: 'checking' | 'savings';
  payout_scheme: 'ach' | 'wire' | 'rtp' | 'rtp_credit' | 'fednow' | 'ACH' | 'WIRE' | 'RTP' | 'RTP_CREDIT' | 'FEDNOW';
  address: RecipientAddress;
}

export interface SwiftBankAccountInput {
  account_country: string;
  account_owner_name: string;
  account_owner_type: 'individual' | 'business';
  iban: string;
  bic?: string;
  bank_name?: string;
  business_name?: string;
  first_name?: string;
  last_name?: string;
  category: 'client' | 'parent_company' | 'subsidiary' | 'supplier';
  short_business_description: string;
  purpose_of_funds: string[];
  address: RecipientAddress;
  bank_address: RecipientAddress;
}

export type DestinationType = 'BANK_ACCOUNT' | 'CRYPTO_ADDRESS' | 'US_BANK_ACCOUNT' | 'SWIFT_BANK_ACCOUNT';

export interface CreateRecipientParams {
  type: DestinationType | (string & {});
  customer_id?: string;
  bank_account?: BankDestination;
  crypto_address?: CryptoAddressInput;
  us_bank_account?: UsBankAccountInput;
  swift_bank_account?: SwiftBankAccountInput;
}

export interface Recipient {
  id?: string;
  type?: string;
  first_name?: string;
  last_name?: string;
  bank_account?: { account_name?: string; account_number_last4?: string; bank_code?: string; bank_name?: string };
  crypto_address?: { address?: string; asset?: string; chain?: Chain };
  us_bank_account?: Record<string, unknown>;
  swift_bank_account?: Record<string, unknown>;
  created_at?: Timestamp;
}

export interface CreateTransferParams {
  amount: DecimalString;
  currency: string;
  /** Your own unique reference for this payout. */
  reference: string;
  /** Use a saved recipient... */
  recipient_id?: string;
  /** ...or send the destination inline. */
  destination?: {
    type: DestinationType;
    bank_account?: BankDestination;
    crypto_address?: CryptoAddressInput;
    us_bank_account?: UsBankAccountInput;
    swift_bank_account?: SwiftBankAccountInput;
  };
  debit_currency?: string;
  debit_scope?: string;
  memo?: string;
  on_behalf_of?: { customer_id: string };
}

export interface ListTransfersParams extends PageParams {
  status?: 'PROCESSING' | 'SETTLED' | 'FAILED';
  currency?: 'NGN' | 'USD' | 'SOL' | 'BNB' | (string & {});
}

export interface Transfer {
  id?: string;
  amount?: DecimalString;
  currency?: string;
  debit_amount?: DecimalString;
  debit_currency?: string;
  debit_scope?: string;
  fee?: DecimalString;
  rail?: string;
  reference?: string;
  memo?: string;
  status?: string;
  flag_reason?: string;
  rate?: { captured_at?: Timestamp; side?: string; value?: DecimalString };
  recipient?: Recipient;
  on_behalf_of?: { customer_id: string };
  settled_at?: Timestamp;
  reversed_at?: Timestamp;
  created_at?: Timestamp;
}

// ---------- Virtual accounts (USD / EUR) ----------

export interface CreateVirtualAccountParams {
  customer_id: string;
  currency?: 'USD' | 'EUR' | (string & {});
  developer_fee?: DeveloperFee;
}

export interface VirtualAccount {
  id?: string;
  customer_id?: string;
  merchant_id?: string;
  currency?: string;
  provider?: string;
  status?: string;
  deposit_instructions?: {
    account_type?: string;
    bank_account_number?: string;
    bank_routing_number?: string;
    bank_name?: string;
    bank_address?: string;
    bank_beneficiary_name?: string;
    bank_beneficiary_address?: string;
    iban?: string;
    bic?: string;
    deposit_message?: string;
    payment_rails?: string[];
  };
  developer_fee?: { percentage?: DecimalString };
  created_at?: Timestamp;
  updated_at?: Timestamp;
}

// ---------- Merchant balance, withdrawals, funding ----------

export interface MerchantBalance {
  collection_balance_usd?: DecimalString;
  withdrawal_balance_usd?: DecimalString;
  withdrawal_balance_ngn?: DecimalString;
  withdrawal_balance_sol?: DecimalString;
  withdrawal_balance_bnb?: DecimalString;
}

export interface MerchantBalanceTransfer {
  id?: string;
  amount_usd?: DecimalString;
  status?: string;
  failure_message?: string;
  collection_balance_before_usd?: DecimalString;
  collection_balance_after_usd?: DecimalString;
  withdrawal_balance_before_usd?: DecimalString;
  withdrawal_balance_after_usd?: DecimalString;
  created_at?: Timestamp;
  updated_at?: Timestamp;
}

export interface CreateWithdrawalParams {
  chain: Chain;
  token: string;
  destination_address: string;
  amount?: DecimalString;
  amount_usd?: DecimalString;
}

export interface Withdrawal {
  id?: string;
  status?: string;
  chain?: Chain;
  token?: string;
  asset?: string;
  amount?: DecimalString;
  amount_usd?: DecimalString;
  fee_usd?: DecimalString;
  destination_address?: string;
  tx_hash?: string;
  provider_tx_id?: string;
  failure_code?: string;
  failure_message?: string;
  submitted_at?: Timestamp;
  settled_at?: Timestamp;
  created_at?: Timestamp;
  updated_at?: Timestamp;
}

export interface MerchantFunding {
  id?: string;
  setup_status?: string;
  ngn_settlement_destination?: 'USD_BALANCE' | 'NGN_BALANCE';
  ngn_account?: { account_name?: string; account_number?: string; bank_code?: string; bank_name?: string };
  crypto_wallet?: { wallet_id?: string; addresses?: Array<{ address?: string; chain?: Chain }> };
}

// ---------- Bridges ----------

export interface CreateBridgeParams {
  type: string;
  asset: string;
  deposit_chain: Chain;
  destination_chain: Chain;
  destination_address: string;
  refund_address: string;
  amount?: DecimalString;
}

export interface Bridge {
  id: string;
  object: string;
  type: string;
  status: string;
  asset: string;
  amount?: DecimalString;
  deposit_chain: Chain;
  deposit_address: string;
  destination_chain: Chain;
  destination_address: string;
  refund_address: string;
  expires_at?: Timestamp;
  created_at: Timestamp;
}

export interface BridgeDeposit {
  id: string;
  object: string;
  bridge_id: string;
  status: string;
  asset: string;
  amount: DecimalString;
  fee: DecimalString;
  payout_amount: DecimalString;
  tx_hash: string;
  flag_code: string;
  flag_message: string;
  payout: { status: string; tx_hash: string; failure_code: string; failure_message: string };
  refund: { status: string; tx_hash: string; failure_code: string; failure_message: string };
  created_at: Timestamp;
}

// ---------- Sandbox ----------

export type SandboxScenario =
  | 'DEFAULT'
  | 'PROCESSING'
  | 'WAITING_FOR_LIQUIDITY'
  | 'COMPLETED'
  | 'REQUIRES_REVIEW'
  | 'FAILED'
  | 'UNCERTAIN_PAYOUT'
  | 'LATE'
  | 'WRONG_ASSET'
  | 'WRONG_CHAIN'
  | 'REFUNDED';

export interface CreateSandboxDepositParams {
  funding_account_scope?: 'CUSTOMER' | 'MERCHANT' | 'BRIDGE';
  funding_account_id?: string;
  bridge_id?: string;
  deposit_id?: string;
  currency?: 'USD' | 'NGN';
  amount?: DecimalString;
  asset?: Stablecoin;
  chain?: 'POLYGON' | 'BSC' | 'SOLANA' | 'APTOS';
  scenario?: SandboxScenario;
  payout_scenario?: 'DEFAULT' | 'PROCESSING' | 'SETTLED' | 'FAILED';
}

export interface SandboxDepositResult {
  deposit_id?: string;
  message?: string;
  status?: string;
  scenario?: string;
  payout_scenario?: string;
}

// ---------- Webhooks ----------

export type WebhookEventType =
  | 'deposit.activity_updated'
  | 'deposit.received'
  | 'deposit.processing'
  | 'deposit.requires_review'
  | 'deposit.completed'
  | 'deposit.failed'
  | 'deposit.reversed'
  | 'deposit.settled'
  | 'funding_account.created'
  | 'funding_account.active'
  | 'funding_account.updated'
  | 'funding_account.failed'
  | 'funding_account.disabled'
  | 'bridge.created'
  | 'bridge.expired'
  | 'bridge.deposit.received'
  | 'bridge.deposit.processing'
  | 'bridge.deposit.requires_review'
  | 'bridge.deposit.completed'
  | 'bridge.deposit.failed'
  | 'bridge.deposit.reversed'
  | 'transfer.created'
  | 'transfer.processing'
  | 'transfer.requires_review'
  | 'transfer.submitted'
  | 'transfer.completed'
  | 'transfer.failed'
  | 'transfer.reversed'
  | 'withdrawal.created'
  | 'withdrawal.submitted'
  | 'withdrawal.completed'
  | 'withdrawal.failed'
  | 'rfi.request_issued'
  | 'customer.verification.submitted'
  | 'customer.verification.approved'
  | 'customer.verification.information_requested'
  | 'customer.verification.rejected'
  | 'customer.bank_account_verification.succeeded'
  | 'customer.bank_account_verification.failed';

export interface WebhookEvent<T = Record<string, unknown>> {
  /** Unique event ID. Use it to ignore duplicate deliveries. */
  id: string;
  event: WebhookEventType | (string & {});
  timestamp: Timestamp;
  data: T;
}
