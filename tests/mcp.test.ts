import { execFileSync, spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../cli/project'
import { handle, MCP_TOOL_NAMES } from '../cli/mcp'
import { repoRoot } from './graph'

const config = loadConfig(repoRoot)
const call = (name: string, args: Record<string, unknown> = {}) => {
  const answer = handle(config, 'tools/call', { name, arguments: args }) as {
    isError?: boolean
    content: ReadonlyArray<{ text: string }>
  }
  const text = answer.content[0]?.text ?? ''
  return {
    failed: answer.isError === true,
    text,
    body: answer.isError === true ? null : JSON.parse(text),
  }
}

describe('the MCP server', () => {
  it('introduces itself with what to call first', () => {
    const answer = handle(config, 'initialize', {}) as {
      protocolVersion: string
      capabilities: { tools: unknown }
      instructions: string
    }
    expect(answer.protocolVersion).toBe('2025-06-18')
    expect(answer.capabilities.tools).toEqual({})
    expect(answer.instructions).toContain('domain_report')
  })

  it('says nothing back to a notification', () => {
    expect(handle(config, 'notifications/initialized', {})).toBeUndefined()
  })

  it('lists one tool per question an agent asks about a domain model', () => {
    const answer = handle(config, 'tools/list', {}) as {
      tools: ReadonlyArray<{ name: string; description: string; inputSchema: unknown }>
    }
    expect(answer.tools.map((tool) => tool.name)).toEqual([...MCP_TOOL_NAMES])
    for (const tool of answer.tools) {
      expect(tool.description.length).toBeGreaterThan(40)
      expect(tool.inputSchema).toMatchObject({ type: 'object' })
    }
  })

  it('answers every tool from the extracted graph', () => {
    expect(call('domain_stats').body).toMatchObject({ project: 'Fixture', declarations: 29 })
    expect(call('domain_list', { kind: ['structure'] }).body).toMatchObject({ total: 6 })
    expect(call('domain_show', { declaration: 'Fixture.Order' }).body).toMatchObject({
      kind: 'structure',
      module: 'Fixture.Order',
    })
    expect(call('domain_dependencies', { declaration: 'Fixture.Quantity', direction: 'upstream' }).body)
      .toMatchObject({ declaration: 'Fixture.Quantity' })
    expect(call('domain_path', { from: 'Fixture.Order', to: 'Fixture.Quantity' }).body).toEqual({
      path: ['Fixture.Order', 'Fixture.OrderLine', 'Fixture.Quantity'],
    })
    expect(call('domain_check').body).toMatchObject({ rules: 4, ok: false })
    expect(call('domain_report').body.report).toContain('# Domain surface: Fixture')
    expect(call('domain_diagram', { focus: 'Fixture.Order', depth: 1 }).body.mermaid).toContain(
      'flowchart LR',
    )
  })

  it('keeps a page small enough for a context window', () => {
    expect(call('domain_list', { limit: 5 }).body).toMatchObject({ total: 29, truncated: true })
    expect(call('domain_list', { limit: 5 }).body.items.length).toBe(5)
  })

  it('reports a tool failure in the result, with what to call instead', () => {
    const answer = call('domain_show', { declaration: 'Fixture.Ordeer' })
    expect(answer.failed).toBe(true)
    expect(answer.text).toContain('no declaration named "Fixture.Ordeer"')
    expect(answer.text).toContain('domain_list')
    expect(call('domain_show', { declaration: 'order' }).text).toContain('Did you mean Fixture.Order')
  })

  it('refuses a tool and a method it does not have', () => {
    expect(() => handle(config, 'tools/call', { name: 'rm_rf' })).toThrow('no tool named "rm_rf"')
    expect(() => handle(config, 'nonsense', {})).toThrow('unsupported method "nonsense"')
  })
})

describe('over stdio', () => {
  beforeAll(() => {
    execFileSync('node', ['scripts/build-cli.mjs'], { cwd: repoRoot, stdio: 'pipe' })
  }, 60_000)

  it('answers one JSON object per line and exits when stdin closes', async () => {
    const child = spawn('node', [resolve(repoRoot, 'bin/ldx.mjs'), 'mcp'], { cwd: repoRoot })
    const replies: Array<{ id: number | null; result?: unknown; error?: { code: number } }> = []
    let buffer = ''
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) if (line.trim() !== '') replies.push(JSON.parse(line))
    })

    for (const request of [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'domain_stats', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'nonsense' },
    ])
      child.stdin.write(`${JSON.stringify(request)}\n`)
    child.stdin.write('not json\n')
    child.stdin.end()
    const code = await new Promise<number>((settle) => child.on('exit', (status) => settle(status ?? -1)))

    const answered = (id: number | null) => replies.find((reply) => reply.id === id)
    expect(code).toBe(0)
    expect(replies.map((reply) => reply.id)).toEqual([1, 2, 3, 4, null])
    expect(answered(3)?.result).toMatchObject({ content: [{ type: 'text' }] })
    expect(answered(4)?.error?.code).toBe(-32601)
    expect(answered(null)?.error?.code).toBe(-32700)
  }, 30_000)
})
