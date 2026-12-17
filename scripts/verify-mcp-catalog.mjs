import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

// Supply a short-lived token through the environment. Never print it.
const token = process.env.NOVO_MCP_ACCESS_TOKEN
if (!token) {
  console.error('Set NOVO_MCP_ACCESS_TOKEN to a token you authorized.')
  process.exit(1)
}
const client = new Client({ name: 'novo-catalog-check', version: '1.0.0' })
try {
  await client.connect(new StreamableHTTPClientTransport(
    new URL('https://productivitynovo.vercel.app/api/mcp'),
    { requestInit: { headers: { Authorization: 'Bearer ' + token } } },
  ))
  const tools = []
  let cursor
  do {
    const page = await client.listTools(cursor ? { cursor } : {})
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor)
  const expected = ['read_objectives', 'read_recommendations', 'create_routine',
    'create_calendar_block', 'execute_day_plan', 'preview_planning_action']
  const missing = expected.filter(name => !tools.some(tool => tool.name === name))
  const unscoped = tools.filter(tool => !Array.isArray(tool._meta?.securitySchemes)).map(tool => tool.name)
  console.log(JSON.stringify({ server: client.getServerVersion(), count: tools.length, missing, unscoped }, null, 2))
  if (missing.length || unscoped.length) process.exitCode = 1
} catch {
  console.error('MCP catalog check failed. Check endpoint and token authorization.')
  process.exitCode = 1
} finally {
  await client.close().catch(() => {})
}
