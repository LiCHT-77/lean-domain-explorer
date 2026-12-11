import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright-core'
import { afterAll, describe, expect, it } from 'vitest'
import { startServer, viewerDirectory, type RunningServer } from '../cli/serve'
import { repoRoot } from './graph'

/**
 * The browser half of `ldx dev`: that the viewer finds the server, opens a
 * declaration in the configured editor, and takes a re-extracted graph without
 * the reader losing their place. Skipped where no browser will start.
 *
 *   LDX_CHROME=/path/to/chrome   use that browser
 *   LDX_SKIP_BROWSER=1           skip even if one would start
 */
async function openBrowser(): Promise<Browser | null> {
  if (process.env['LDX_SKIP_BROWSER'] === '1') return null
  const given = process.env['LDX_CHROME']
  for (const options of given === undefined ? [{}, { channel: 'chrome' }] : [{ executablePath: given }]) {
    try {
      return await chromium.launch(options)
    } catch {
      continue
    }
  }
  return null
}

const browser = await openBrowser()
const scratch = mkdtempSync(join(tmpdir(), 'ldx-browser-'))
const openedLog = join(scratch, 'opened.txt')
const graphFile = join(scratch, 'graph.json')
let server: RunningServer | null = null

if (browser !== null) {
  const editor = join(scratch, 'editor.sh')
  writeFileSync(editor, `#!/bin/sh\necho "$@" > ${openedLog}\n`, { mode: 0o755 })
  copyFileSync(resolve(repoRoot, '.ldx/graph.json'), graphFile)
  server = await startServer({
    viewer: viewerDirectory(),
    graph: graphFile,
    project: resolve(repoRoot, 'fixtures'),
    host: '127.0.0.1',
    port: 0,
    editor,
    live: true,
    note: () => {},
  })
}

afterAll(async () => {
  await server?.close()
  await browser?.close()
})

async function settles<T>(read: () => Promise<T>, expected: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const value = await read()
    if (expected(value)) return value
    await new Promise((wait) => setTimeout(wait, 100))
  }
  return read()
}

const says = (locator: Locator) => settles(() => locator.textContent(), (text) => text !== null)

async function open(search = ''): Promise<{ page: Page; failures: ReadonlyArray<string> }> {
  const context = await (browser as Browser).newContext({ viewport: { width: 1500, height: 950 } })
  const page = await context.newPage()
  const failures: Array<string> = []
  page.on('pageerror', (cause) => failures.push(String(cause)))
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text())
  })
  await page.goto(`${(server as RunningServer).url}${search}`, { waitUntil: 'networkidle' })
  await page.locator('.react-flow__node-declaration').first().waitFor()
  return { page, failures }
}

describe.skipIf(browser === null)('ldx dev in a browser', () => {
  it('draws the extracted graph with no console error', async () => {
    const { page, failures } = await open()
    expect(await page.locator('.react-flow__node-declaration').count()).toBeGreaterThan(3)
    expect(await says(page.locator('.explorer-header h1'))).toBe('Fixture')
    expect(failures).toEqual([])
    await page.close()
  })

  it('opens the selected declaration in the configured editor, at its line', async () => {
    writeFileSync(openedLog, '')
    const { page, failures } = await open('?focus=Fixture.Order&sel=Fixture.Order')
    const button = page.locator('.source-where button')
    await button.waitFor()
    await button.click()
    expect(await says(page.locator('.flash'))).toContain('opened Fixture/Order.lean:21')
    const logged = await settles(
      async () => readFileSync(openedLog, 'utf8').trim(),
      (text) => text !== '',
    )
    expect(logged).toBe(`+21 ${resolve(repoRoot, 'fixtures/Fixture/Order.lean')}`)
    expect(failures).toEqual([])
    await page.close()
  })

  it('opens the selection with E as well', async () => {
    writeFileSync(openedLog, '')
    const { page } = await open('?focus=Fixture.Stock&sel=Fixture.Stock')
    await page.locator('.source-where').waitFor()
    await page.keyboard.press('e')
    const logged = await settles(
      async () => readFileSync(openedLog, 'utf8'),
      (text) => text.includes('Inventory'),
    )
    expect(logged).toContain('fixtures/Fixture/Inventory.lean')
    await page.close()
  })

  it('lists every shortcut and the matching command behind ?', async () => {
    const { page, failures } = await open()
    await page.keyboard.press('?')
    const help = page.locator('.palette.help')
    await help.waitFor()
    const text = (await help.textContent()) ?? ''
    expect(text).toContain('jump to a declaration')
    expect(text).toContain('ldx report --write')
    await page.keyboard.press('Escape')
    expect(await settles(() => help.count(), (count) => count === 0)).toBe(0)
    expect(failures).toEqual([])
    await page.close()
  })

  it('takes a re-extracted graph without losing the view', async () => {
    const { page, failures } = await open('?focus=Fixture.Order&sel=Fixture.Order&depth=1')
    const nodes = page.locator('.react-flow__node-declaration')
    const before = await nodes.count()
    expect(await says(page.locator('.detail-header h2'))).toBe('Fixture.Order')

    const extracted = JSON.parse(readFileSync(graphFile, 'utf8')) as {
      nodes: Array<Record<string, unknown>>
      edges: Array<Record<string, unknown>>
    }
    const template = extracted.nodes.find((node) => node['id'] === 'Fixture.OrderLine') as Record<
      string,
      unknown
    >
    extracted.nodes.push({ ...template, id: 'Fixture.Discount', name: 'Discount' })
    extracted.edges.push({
      source: 'Fixture.Order',
      target: 'Fixture.Discount',
      kind: 'type_dependency',
    })
    writeFileSync(graphFile, JSON.stringify(extracted))
    ;(server as RunningServer).reload()

    expect(await says(page.locator('.flash'))).toContain('re-extracted')
    expect(await settles(() => nodes.count(), (count) => count === before + 1)).toBe(before + 1)
    expect(await says(page.locator('.detail-header h2'))).toBe('Fixture.Order')
    expect(new URL(page.url()).searchParams.get('focus')).toBe('Fixture.Order')
    expect(failures).toEqual([])
    await page.close()
  })
})
