import { DayaClient } from '../client.js';
import { DayaApiError, DayaConfigError } from '../errors.js';
import { VERSION } from '../client.js';
import type { Environment } from '../types.js';
import { TOOLS, type ToolContext, type ToolDef } from './tools.js';
import { validate } from './validate.js';

/**
 * A minimal Model Context Protocol server (JSON-RPC 2.0) with no dependencies.
 * It implements initialize, ping, tools/list and tools/call, which is all a tools-only
 * server needs. Transport is handled separately (see bin.ts for stdio).
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

export interface ServerConfig {
  apiKey: string | undefined;
  environment: Environment;
  allowWrites: boolean;
  allowProductionWrites: boolean;
  webhookSecret: string | undefined;
  baseUrl?: string | undefined;
  /** For tests. */
  fetch?: typeof fetch;
  log?: (msg: string) => void;
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const truthy = (v: string | undefined) => v === '1' || v?.toLowerCase() === 'true';
  const rawEnv = (env['DAYA_ENVIRONMENT'] ?? 'sandbox').toLowerCase();
  if (rawEnv !== 'sandbox' && rawEnv !== 'production') {
    throw new DayaConfigError(`DAYA_ENVIRONMENT must be "sandbox" or "production", got "${rawEnv}"`);
  }
  return {
    apiKey: env['DAYA_API_KEY'],
    environment: rawEnv,
    allowWrites: truthy(env['DAYA_MCP_ALLOW_WRITES']),
    allowProductionWrites: truthy(env['DAYA_MCP_ALLOW_PRODUCTION_WRITES']),
    webhookSecret: env['DAYA_WEBHOOK_SECRET'],
    baseUrl: env['DAYA_BASE_URL'],
  };
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string; data?: unknown } };

export class DayaMcpServer {
  readonly tools: ToolDef[];
  private client: DayaClient | undefined;
  private readonly log: (msg: string) => void;

  constructor(private readonly config: ServerConfig) {
    this.log = config.log ?? ((msg) => process.stderr.write(`[daya-mcp] ${msg}\n`));
    const writesOn =
      config.allowWrites && (config.environment === 'sandbox' || config.allowProductionWrites);
    if (config.allowWrites && !writesOn) {
      this.log('Write tools stay OFF in production unless DAYA_MCP_ALLOW_PRODUCTION_WRITES=true is also set.');
    }
    this.tools = TOOLS.filter((t) => !t.write || writesOn).filter(
      // The sandbox simulator is pointless (and refused) in production.
      (t) => t.name !== 'daya_simulate_sandbox_deposit' || config.environment === 'sandbox',
    );
    this.log(
      `Ready: ${config.environment}, ${this.tools.length} tools, writes ${writesOn ? 'ON' : 'off'}` +
        (config.apiKey ? '' : ', no DAYA_API_KEY set (only local tools will work)'),
    );
  }

  private getClient(tool: ToolDef): DayaClient {
    if (!this.config.apiKey && !tool.local) {
      throw new DayaConfigError('DAYA_API_KEY is not set. Add it to this MCP server\'s environment.');
    }
    if (!this.config.apiKey) {
      // Public endpoints only; no key header is sent for them.
      return this.makeClient('public-endpoint-no-key');
    }
    this.client ??= this.makeClient(this.config.apiKey);
    return this.client;
  }

  private makeClient(apiKey: string): DayaClient {
    return new DayaClient({
      apiKey,
      environment: this.config.environment,
      ...(this.config.baseUrl ? { baseUrl: this.config.baseUrl } : {}),
      ...(this.config.fetch ? { fetch: this.config.fetch } : {}),
    });
  }

  /** Handle one parsed JSON-RPC message. Returns undefined for notifications. */
  async handle(message: unknown): Promise<JsonRpcResponse | undefined> {
    if (!message || typeof message !== 'object' || (message as JsonRpcRequest).jsonrpc !== '2.0') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const req = message as JsonRpcRequest;
    const isNotification = req.id === undefined;
    const id = req.id ?? null;

    try {
      const result = await this.dispatch(req);
      return isNotification ? undefined : { jsonrpc: '2.0', id, result };
    } catch (err) {
      if (isNotification) return undefined;
      if (err instanceof RpcError) return { jsonrpc: '2.0', id, error: { code: err.code, message: err.message } };
      return { jsonrpc: '2.0', id, error: { code: -32603, message: (err as Error).message ?? 'Internal error' } };
    }
  }

  private async dispatch(req: JsonRpcRequest): Promise<unknown> {
    switch (req.method) {
      case 'initialize': {
        const requested = req.params?.['protocolVersion'];
        const protocolVersion =
          typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
            ? requested
            : SUPPORTED_PROTOCOL_VERSIONS[0];
        return {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'daya-mcp-unofficial', title: 'Daya (unofficial)', version: VERSION },
          instructions:
            `Unofficial community MCP server for the Daya Business API (${this.config.environment}). ` +
            'Amounts are decimal strings. Preview with daya_preview_quote before moving money, and resolve bank accounts before payouts.',
        };
      }
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return {};
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: this.tools.map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: {
              title: t.title,
              readOnlyHint: !t.write,
              destructiveHint: t.write && t.name !== 'daya_simulate_sandbox_deposit',
              idempotentHint: !t.write,
              openWorldHint: !t.local || t.name === 'daya_list_supported_chains',
            },
          })),
        };
      case 'tools/call':
        return this.callTool(req.params ?? {});
      default:
        throw new RpcError(-32601, `Method not found: ${req.method}`);
    }
  }

  private async callTool(params: Record<string, unknown>) {
    const name = params['name'];
    const tool = this.tools.find((t) => t.name === name);
    if (!tool) {
      // A write tool that exists but is switched off gets a clear explanation.
      const hidden = TOOLS.find((t) => t.name === name);
      if (hidden) {
        return toolError(
          `${hidden.name} is disabled. Set DAYA_MCP_ALLOW_WRITES=true (and, for production, DAYA_MCP_ALLOW_PRODUCTION_WRITES=true).`,
        );
      }
      throw new RpcError(-32602, `Unknown tool: ${String(name)}`);
    }

    const args = (params['arguments'] ?? {}) as Record<string, unknown>;
    const problems = validate(tool.inputSchema, args);
    if (problems.length) return toolError(`Invalid arguments: ${problems.join('; ')}`);

    const ctx: ToolContext = { getClient: () => this.getClient(tool), webhookSecret: this.config.webhookSecret };
    try {
      const result = await tool.handler(args, ctx);
      return { content: [{ type: 'text', text: JSON.stringify(result ?? null, null, 2) }] };
    } catch (err) {
      if (err instanceof DayaApiError) {
        return toolError(
          JSON.stringify(
            { status: err.status, code: err.code, message: err.message, request_id: err.requestId, validation: err.validation },
            null,
            2,
          ),
        );
      }
      return toolError((err as Error).message ?? String(err));
    }
  }
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function toolError(text: string) {
  return { content: [{ type: 'text', text }], isError: true };
}
