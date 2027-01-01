/** Asks the real MCP server for a tool, as someone who has turned access on, over the same table as the web API. */
import { createMcp } from '../../src/mcp/server';
import type { setupApi } from './api';
import { ruled } from './aws-rule';

export type Api = ReturnType<typeof setupApi>;

export async function callTool<Body = Record<string, unknown>>(api: Api, name: string, args: object = {}, { as = 'u1', access = 'read' } = {}) {
  await api.db.putItem({ pk: `AISET#${as}`, sk: 'ACCESS', access });
  const { open, denied } = ruled(api.db, () => api.clock.now, api.fetchImpl);
  const request = new Request('https://api.surftracker.example.com/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const text = await (await createMcp(open)(request, { sub: as, clientId: 'test' })).text();
  const { result } = JSON.parse(text.startsWith('event:') ? text.split('\ndata: ')[1]! : text) as { result: { content: { text: string }[]; isError?: boolean } };
  const reply = result.content[0]!.text;
  return { text: reply, body: JSON.parse(reply) as Body, isError: result.isError === true, denied };
}
