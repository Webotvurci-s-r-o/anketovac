// MCP přes stdio: `npm run mcp`. ANKETOVAC_URL / ANKETOVAC_TOKEN, jinak http://localhost:PORT a ADMIN_TOKEN z .env v repu.
// Pozor: na stdout smí jít jen protokol MCP, logy výhradně na stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AnketovacClient } from './client.ts';
import { resolveConnection } from './connection.ts';
import { registerTools } from './tools.ts';

const conn = resolveConnection();
if (!conn.token) console.error('Anketovač MCP: chybí admin token (ANKETOVAC_TOKEN nebo ADMIN_TOKEN v .env) — nástroje budou vracet 401.');

const server = new McpServer({ name: 'anketovac', version: '0.1.0' });
registerTools(server, new AnketovacClient(conn));
await server.connect(new StdioServerTransport());
console.error(`Anketovač MCP (stdio) připojen na ${conn.baseUrl}`);
