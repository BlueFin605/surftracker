// The MCP server itself. Stateless: the SDK builds a new one for every request and discards it afterwards.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { Caller } from './auth';

/** Answers protocol 2026-07-28 and, through the SDK's stateless fallback, the 2025 versions. */
export function createMcp() {
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const server = new McpServer(
        { name: 'surftracker', version: '0.1.0' },
        {
          instructions: 'Surf Tracker, a surf log. It can only say who is signed in for now.',
          // The SDK offers this by default, and a client that listens would then hold the Lambda until it times out.
          capabilities: { tools: { listChanged: false } },
        },
      );
      // Temporary, to try sign-in: the real tools replace it.
      server.registerTool(
        'whoami',
        {
          title: 'Who am I',
          description: 'Returns the id of the signed-in Surf Tracker account. Reads nothing else.',
          inputSchema: z.strictObject({}),
          annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        },
        async () => ({ content: [{ type: 'text' as const, text: JSON.stringify({ userId: authInfo?.extra?.['sub'] }) }] }),
      );
      return server;
    },
    { responseMode: 'json', legacy: 'stateless' },
  );

  /** The token is never handed on: `token` is left empty on purpose. */
  return (request: Request, caller: Caller): Promise<Response> =>
    handler.fetch(request, { authInfo: { token: '', clientId: caller.clientId, scopes: [], extra: { sub: caller.sub } } });
}
