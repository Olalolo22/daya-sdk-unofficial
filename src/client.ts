import { DayaConfigError } from './errors.js';
import { HttpClient } from './http.js';
import {
  Banks,
  Bridges,
  Chains,
  Customers,
  Deposits,
  FeesResource,
  FundingAccounts,
  Merchant,
  Quotes,
  Rates,
  Recipients,
  Sandbox,
  Transfers,
  VirtualAccounts,
} from './resources/index.js';
import type { Environment } from './types.js';

export const VERSION = '0.1.0';

export const BASE_URLS: Record<Environment, string> = {
  sandbox: 'https://api.sandbox.daya.co',
  production: 'https://api.daya.co',
};

export interface DayaClientOptions {
  /** Your Daya API key. Defaults to the DAYA_API_KEY environment variable. */
  apiKey?: string;
  /** Defaults to "sandbox" so nothing touches real money unless you ask for it. */
  environment?: Environment;
  /** Override the base URL (e.g. a proxy or mock server). */
  baseUrl?: string;
  /** Automatic retries for safe requests. Default 2. */
  maxRetries?: number;
  /** Per-request timeout. Default 30 000 ms. */
  timeoutMs?: number;
  /** Starting delay between retries. Default 500 ms, doubling each time. */
  retryBaseDelayMs?: number;
  /** Bring your own fetch (tests, older runtimes). */
  fetch?: typeof fetch;
}

/**
 * Daya keys say which environment they belong to (`daya_sk_test_` vs `daya_sk_live_`, plus the
 * older `daya_stg_` / `daya_prd_`). Daya rejects cross-environment calls anyway; we catch it
 * up front with a clearer message.
 */
export function environmentForKey(apiKey: string): Environment | undefined {
  if (apiKey.startsWith('daya_sk_test_') || apiKey.startsWith('daya_stg_')) return 'sandbox';
  if (apiKey.startsWith('daya_sk_live_') || apiKey.startsWith('daya_prd_')) return 'production';
  return undefined;
}

export class DayaClient {
  readonly environment: Environment;
  readonly baseUrl: string;

  readonly rates: Rates;
  readonly quotes: Quotes;
  readonly fees: FeesResource;
  readonly chains: Chains;
  readonly banks: Banks;
  readonly customers: Customers;
  readonly fundingAccounts: FundingAccounts;
  readonly deposits: Deposits;
  readonly recipients: Recipients;
  readonly transfers: Transfers;
  readonly virtualAccounts: VirtualAccounts;
  readonly merchant: Merchant;
  readonly bridges: Bridges;
  readonly sandbox: Sandbox;

  constructor(options: DayaClientOptions = {}) {
    const apiKey = options.apiKey ?? process.env['DAYA_API_KEY'];
    if (!apiKey) {
      throw new DayaConfigError('Missing API key. Pass { apiKey } or set DAYA_API_KEY.');
    }
    this.environment = options.environment ?? 'sandbox';
    const keyEnv = environmentForKey(apiKey);
    if (keyEnv && keyEnv !== this.environment) {
      throw new DayaConfigError(
        `This looks like a ${keyEnv} key but the client is set to ${this.environment}. ` +
          `Daya keeps the two environments fully separate.`,
      );
    }
    this.baseUrl = (options.baseUrl ?? BASE_URLS[this.environment]).replace(/\/+$/, '');

    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
      throw new DayaConfigError('No fetch implementation found. Use Node 18+ or pass { fetch }.');
    }

    const http = new HttpClient({
      apiKey,
      baseUrl: this.baseUrl,
      fetch: fetchImpl,
      maxRetries: options.maxRetries ?? 2,
      timeoutMs: options.timeoutMs ?? 30_000,
      retryBaseDelayMs: options.retryBaseDelayMs ?? 500,
      userAgent: `daya-sdk-unofficial/${VERSION}`,
    });

    this.rates = new Rates(http);
    this.quotes = new Quotes(http);
    this.fees = new FeesResource(http);
    this.chains = new Chains(http);
    this.banks = new Banks(http);
    this.customers = new Customers(http);
    this.fundingAccounts = new FundingAccounts(http);
    this.deposits = new Deposits(http);
    this.recipients = new Recipients(http);
    this.transfers = new Transfers(http);
    this.virtualAccounts = new VirtualAccounts(http);
    this.merchant = new Merchant(http);
    this.bridges = new Bridges(http);
    this.sandbox = new Sandbox(http, () => this.environment === 'sandbox');
  }
}
