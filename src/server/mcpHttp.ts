// MCP přes Streamable HTTP na /mcp běžící aplikace (admin Bearer token). Bezstavový režim: nový McpServer na každý požadavek.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { AnketovacClient } from '../mcp/client.ts';
import { registerTools } from '../mcp/tools.ts';
import { isAdmin } from './routes/auth.ts';
import type { AppContext } from './routes/context.ts';

export function registerMcp(app: FastifyInstance, ctx: AppContext): void {
  // Rozběhlé long-polly (wait_for_state) se při vypnutí serveru přeruší, ať `close()` nečeká na timeout.
  const shutdown = new AbortController();
  app.addHook('preClose', async () => shutdown.abort());

  const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: '/mcp',
    // Autorizace v onRequest: před načtením a parsováním těla (až 8 MB), ať anonymní provoz nic nestojí.
    onRequest: async (req, reply) => {
      if (!isAdmin(ctx, req)) {
        return reply.code(401).header('www-authenticate', 'Bearer').send({ error: { code: 'UNAUTHORIZED', message: 'MCP chce admin token (Authorization: Bearer <ADMIN_TOKEN>).' } });
      }
    },
    handler: async (req, reply) => {
      if (req.method !== 'POST') {
        return reply.code(405).header('allow', 'POST').send(rpcError(-32000, 'Server běží bezstavově — používej POST.'));
      }
      // Odpojení MCP klienta zruší i interní REST požadavky jeho nástrojů (jinak by opuštěné wait_for_state drželo spojení).
      const disconnected = new AbortController();
      const client = new AnketovacClient({
        baseUrl: `http://127.0.0.1:${ctx.getPort()}`,
        token: ctx.adminToken,
        signal: AbortSignal.any([shutdown.signal, disconnected.signal]),
      });
      const server = new McpServer({ name: 'anketovac', version: ctx.version });
      registerTools(server, client);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      reply.hijack();
      reply.raw.on('close', () => {
        disconnected.abort();
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req.raw, reply.raw, req.body);
      } catch (err) {
        req.log.error(err);
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify(rpcError(-32603, 'Interní chyba MCP serveru.')));
        }
      }
    },
  });
}
