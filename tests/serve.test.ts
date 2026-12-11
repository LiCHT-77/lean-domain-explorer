import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  editorCommand,
  findEditor,
  startServer,
  viewerDirectory,
  watchSources,
  type RunningServer,
} from '../cli/serve'
import { repoRoot } from './graph'

const viewer = viewerDirectory()
let running: RunningServer | null = null

afterEach(async () => {
  await running?.close()
  running = null
})

async function serve(options: { graph?: string; editor?: string | null; live?: boolean } = {}) {
  running = await startServer({
    viewer,
    graph: options.graph ?? resolve(repoRoot, '.ldx/graph.json'),
    project: resolve(repoRoot, 'fixtures'),
    host: '127.0.0.1',
    port: 0,
    editor: options.editor === undefined ? null : options.editor,
    live: options.live ?? true,
    note: () => {},
  })
  return running
}

describe('the dev server', () => {
  it('tells the viewer what it can do', async () => {
    const server = await serve({ editor: 'vim' })
    const info = (await (await fetch(`${server.url}__ldx/info`)).json()) as {
      project: string
      editor: boolean
      live: boolean
    }
    expect(info).toMatchObject({ project: 'fixtures', editor: true, live: true })
  })

  it('serves the graph fresh, so a re-extract is visible without a restart', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-serve-'))
    const graph = join(scratch, 'graph.json')
    writeFileSync(graph, '{"schemaVersion":1,"nodes":[]}')
    const server = await serve({ graph })
    expect((await (await fetch(`${server.url}graph.json`)).json()).nodes).toEqual([])
    writeFileSync(graph, '{"schemaVersion":1,"nodes":[{"id":"A"}]}')
    expect((await (await fetch(`${server.url}graph.json`)).json()).nodes.length).toBe(1)
  })

  it('answers 404 for a graph that is not there yet', async () => {
    const server = await serve({ graph: join(tmpdir(), 'ldx-absent.json') })
    const response = await fetch(`${server.url}graph.json`)
    expect(response.status).toBe(404)
  })

  it('serves the built viewer, and the app for any link into it', async () => {
    const server = await serve()
    const index = await fetch(server.url)
    expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await index.text()).toBe(readFileSync(join(viewer, 'index.html'), 'utf8'))

    const deep = await fetch(`${server.url}whatever?focus=Fixture.Order`)
    expect(deep.status).toBe(200)
    expect(deep.headers.get('content-type')).toBe('text/html; charset=utf-8')
  })

  it('does not serve a path that climbs out of the viewer', async () => {
    const server = await serve()
    const response = await fetch(`${server.url}..%2F..%2Fpackage.json`)
    expect(await response.text()).not.toContain('"name": "lean-domain-explorer"')
  })

  it('refuses to open an editor when none is configured', async () => {
    const server = await serve({ editor: null })
    const response = await fetch(`${server.url}__ldx/open?path=Fixture/Order.lean&line=21`)
    expect(response.status).toBe(400)
  })

  it('runs the configured editor on a file it can find, and not on one it cannot', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-editor-'))
    const log = join(scratch, 'opened.txt')
    const editor = join(scratch, 'editor.sh')
    writeFileSync(editor, `#!/bin/sh\necho "$@" > ${log}\n`, { mode: 0o755 })
    const server = await serve({ editor })

    expect((await fetch(`${server.url}__ldx/open?path=Fixture/Order.lean&line=21`)).status).toBe(200)
    await new Promise((settle) => setTimeout(settle, 400))
    expect(readFileSync(log, 'utf8').trim()).toBe(
      `+21 ${resolve(repoRoot, 'fixtures/Fixture/Order.lean')}`,
    )
    expect((await fetch(`${server.url}__ldx/open?path=nope.lean&line=1`)).status).toBe(404)
  })

  it('tells every listener when the graph has been re-extracted', async () => {
    const server = await serve()
    const response = await fetch(`${server.url}__ldx/events`)
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    expect(decoder.decode((await reader.read()).value)).toContain(': connected')
    server.reload()
    expect(decoder.decode((await reader.read()).value)).toContain('event: graph')
    await reader.cancel()
  })
})

describe('watchSources', () => {
  it('fires once for a burst of edits to the Lean sources', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-watch-'))
    const file = join(scratch, 'A.lean')
    writeFileSync(file, '-- one\n')
    let fired = 0
    const stop = watchSources([file], () => (fired += 1), 40)
    for (const line of ['two', 'three', 'four']) writeFileSync(file, `-- ${line}\n`)
    await new Promise((settle) => setTimeout(settle, 300))
    stop()
    expect(fired).toBe(1)
  })

  it('ignores a file that is not Lean', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-watch-'))
    writeFileSync(join(scratch, 'A.lean'), '')
    let fired = 0
    const stop = watchSources([join(scratch, 'A.lean')], () => (fired += 1), 40)
    writeFileSync(join(scratch, 'notes.md'), 'hello')
    await new Promise((settle) => setTimeout(settle, 250))
    stop()
    expect(fired).toBe(0)
  })
})

describe('editorCommand', () => {
  it('lands on the line in each editor family', () => {
    expect(editorCommand('code', '/a/b.lean', 7)).toEqual(['code', '--goto', '/a/b.lean:7'])
    expect(editorCommand('cursor', '/a/b.lean', 7)).toEqual(['cursor', '--goto', '/a/b.lean:7'])
    expect(editorCommand('/usr/bin/zed', '/a/b.lean', 7)).toEqual(['/usr/bin/zed', '/a/b.lean:7'])
    expect(editorCommand('hx', '/a/b.lean', 7)).toEqual(['hx', '/a/b.lean:7'])
    expect(editorCommand('idea', '/a/b.lean', 7)).toEqual(['idea', '--line', '7', '/a/b.lean'])
    expect(editorCommand('nvim', '/a/b.lean', 7)).toEqual(['nvim', '+7', '/a/b.lean'])
    expect(editorCommand('emacs -nw', '/a/b.lean', 7)).toEqual(['emacs', '-nw', '+7', '/a/b.lean'])
  })

  it('reads the editor from the first variable that is set', () => {
    expect(findEditor({ EDITOR: 'vim' })).toBe('vim')
    expect(findEditor({ EDITOR: 'vim', VISUAL: 'code' })).toBe('code')
    expect(findEditor({ EDITOR: 'vim', VISUAL: 'code', LDX_EDITOR: 'hx' })).toBe('hx')
    expect(findEditor({ EDITOR: '  ' })).toBeNull()
    expect(findEditor({})).toBeNull()
  })
})
