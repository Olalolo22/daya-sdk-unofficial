#!/usr/bin/env node
/**
 * stdio entry point: one JSON-RPC message per line on stdin, responses on stdout.
 * Logs go to stderr so they never corrupt the protocol stream.
 */
import { createInterface } from 'node:readline';
import { DayaMcpServer, configFromEnv } from './server.js';

let server: DayaMcpServer;
try {
  server = new DayaMcpServer(configFromEnv());
} catch (err) {
  process.stderr.write(`[daya-mcp] ${(err as Error).message}\n`);
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Set<Promise<void>>();

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  const messages = Array.isArray(parsed) ? parsed : [parsed];
  for (const message of messages) {
    const task = server
      .handle(message)
      .then((response) => {
        if (response) send(response);
      })
      .finally(() => pending.delete(task));
    pending.add(task);
  }
});

rl.on('close', async () => {
  await Promise.allSettled([...pending]);
  process.exit(0);
});
