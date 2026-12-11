import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DeclNode, DepEdge, DomainGraph } from '../core/types'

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

/** A graph the fixtures cannot produce: a cycle, a layering breach, an orphan. */
export function makeGraph(
  nodes: ReadonlyArray<Partial<DeclNode> & { id: string }>,
  edges: ReadonlyArray<Partial<DepEdge> & { source: string; target: string }>,
): DomainGraph {
  const built = nodes.map((node) => ({
    name: node.id.split('.').pop() as string,
    kind: 'definition' as const,
    namespace: node.id.split('.').slice(0, -1).join('.'),
    module: 'M',
    signature: `${node.id} : Unit`,
    isInternal: false,
    isExternal: false,
    parent: null,
    source: { path: 'M.lean', lineStart: 1, lineEnd: 1, text: node.id },
    fields: [],
    constructors: [],
    ...node,
  }))
  return {
    schemaVersion: 1,
    leanVersion: '4.35.0',
    projectName: 'Synthetic',
    rootModule: 'M',
    modules: [...new Set(built.map((node) => node.module))].sort(),
    sourceDigest: '0',
    sourceFiles: [{ path: 'M.lean', digest: '0' }],
    nodes: built,
    edges: edges.map((edge) => ({ kind: 'value_dependency' as const, ...edge })),
  }
}
