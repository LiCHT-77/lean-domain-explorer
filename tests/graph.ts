import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DomainGraph } from '../viewer/src/types'

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const graphPath = resolve(repoRoot, '.generated/graph.json')

export function loadGraph(): DomainGraph {
  try {
    return JSON.parse(readFileSync(graphPath, 'utf8')) as DomainGraph
  } catch (cause) {
    throw new Error(`${graphPath} is missing; run \`npm run extract\` first`, { cause })
  }
}

export function fixtureSource(relativePath: string): ReadonlyArray<string> {
  return readFileSync(resolve(repoRoot, 'fixtures', relativePath), 'utf8').split('\n')
}
