import { spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync, watch } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LdxError } from './errors'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
}

export interface ServerOptions {
  readonly viewer: string
  readonly graph: string
  readonly project: string
  readonly host: string
  readonly port: number
  readonly editor: string | null
  readonly live: boolean
  readonly note: (message: string) => void
}

export interface RunningServer {
  readonly url: string
  readonly reload: () => void
  readonly close: () => Promise<void>
}

export function viewerDirectory(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const candidate of [resolve(here, '..', 'dist'), resolve(here, '..', '..', 'dist')])
    if (existsSync(join(candidate, 'index.html'))) return candidate
  throw new LdxError(
    'io',
    'the built viewer is missing from this install',
    'Run `npm run build` in the lean-domain-explorer checkout.',
  )
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const clients = new Set<ServerResponse>()
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname === '/__ldx/info') {
      send(response, 200, TYPES['.json'] as string, {
        project: basename(options.project),
        graph: options.graph,
        editor: options.editor !== null,
        live: options.live,
      })
      return
    }
    if (url.pathname === '/__ldx/open') {
      openInEditor(options, url, response)
      return
    }
    if (url.pathname === '/__ldx/events') {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      response.write(': connected\n\n')
      clients.add(response)
      request.on('close', () => clients.delete(response))
      return
    }
    if (url.pathname === '/graph.json') {
      if (!existsSync(options.graph)) {
        send(response, 404, TYPES['.json'] as string, { error: `no graph at ${options.graph}` })
        return
      }
      response.writeHead(200, { 'content-type': TYPES['.json'] as string, 'cache-control': 'no-store' })
      response.end(readFileSync(options.graph))
      return
    }
    serveStatic(options.viewer, url.pathname, response)
  })

  await new Promise<void>((settle, fail) => {
    server.once('error', fail)
    server.listen(options.port, options.host, () => settle())
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : options.port
  const host = options.host === '0.0.0.0' || options.host === '::' ? 'localhost' : options.host

  return {
    url: `http://${host}:${port}/`,
    reload: () => {
      for (const client of clients) client.write('event: graph\ndata: {}\n\n')
    },
    close: () =>
      new Promise<void>((settle) => {
        for (const client of clients) client.end()
        server.close(() => settle())
      }),
  }
}

function serveStatic(root: string, pathname: string, response: ServerResponse): void {
  const requested = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '')
  const file = join(root, requested === '/' ? 'index.html' : requested)
  // A viewer link carries its state in the query string, so any unknown path is the app.
  const target = existsSync(file) && statSync(file).isFile() ? file : join(root, 'index.html')
  response.writeHead(200, {
    'content-type': TYPES[extname(target)] ?? 'application/octet-stream',
    'cache-control': target.includes('/assets/') ? 'max-age=31536000, immutable' : 'no-store',
  })
  response.end(readFileSync(target))
}

function openInEditor(options: ServerOptions, url: URL, response: ServerResponse): void {
  const path = url.searchParams.get('path')
  const line = Number(url.searchParams.get('line') ?? '1')
  if (options.editor === null || path === null) {
    send(response, 400, TYPES['.json'] as string, { error: 'no editor configured' })
    return
  }
  const absolute = resolve(options.project, path)
  if (!existsSync(absolute)) {
    send(response, 404, TYPES['.json'] as string, { error: `${absolute} does not exist` })
    return
  }
  const [command, ...args] = editorCommand(options.editor, absolute, Number.isInteger(line) ? line : 1)
  options.note(`opening ${path}:${line} in ${basename(options.editor)}`)
  spawn(command as string, args, { detached: true, stdio: 'ignore' }).unref()
  send(response, 200, TYPES['.json'] as string, { opened: path, line })
}

/**
 * How each editor is told to land on a line. The fallback is the vi family's
 * `+line file`, which the editors that do not understand it mostly tolerate.
 */
export function editorCommand(editor: string, file: string, line: number): ReadonlyArray<string> {
  const parts = editor.split(/\s+/).filter((part) => part !== '')
  const binary = basename(parts[0] as string).replace(/\.(exe|cmd)$/, '')
  const rest = parts.slice(1)
  if (/^(code|code-insiders|codium|cursor|windsurf|positron)$/.test(binary))
    return [parts[0] as string, ...rest, '--goto', `${file}:${line}`]
  if (/^(subl|sublime_text|zed|zeditor)$/.test(binary)) return [parts[0] as string, ...rest, `${file}:${line}`]
  if (/^(idea|webstorm|rustrover|clion|pycharm)$/.test(binary))
    return [parts[0] as string, ...rest, '--line', String(line), file]
  if (binary === 'hx' || binary === 'helix') return [parts[0] as string, ...rest, `${file}:${line}`]
  return [parts[0] as string, ...rest, `+${line}`, file]
}

export function findEditor(env: Record<string, string | undefined>): string | null {
  for (const name of ['LDX_EDITOR', 'VISUAL', 'EDITOR']) {
    const value = env[name]
    if (value !== undefined && value.trim() !== '') return value.trim()
  }
  return null
}

/**
 * Watches the Lean sources the graph was built from, plus the directories they
 * live in, so a file that is created later is noticed too.
 */
export function watchSources(
  files: ReadonlyArray<string>,
  changed: () => void,
  debounceMs = 150,
): () => void {
  const directories = [...new Set(files.map((file) => dirname(file)))].filter((directory) =>
    existsSync(directory),
  )
  let timer: ReturnType<typeof setTimeout> | null = null
  const watchers = directories.map((directory) =>
    watch(directory, { recursive: true }, (_event, name) => {
      if (name !== null && !name.endsWith('.lean')) return
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(changed, debounceMs)
    }),
  )
  return () => {
    if (timer !== null) clearTimeout(timer)
    for (const watcher of watchers) watcher.close()
  }
}

export function openBrowser(url: string): void {
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  spawn(command, [url], { detached: true, stdio: 'ignore' }).unref()
}

function send(response: ServerResponse, status: number, type: string, body: unknown): void {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

export type { IncomingMessage }
