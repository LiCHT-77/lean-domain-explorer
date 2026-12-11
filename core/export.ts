import type { DeclNode } from './types'
import { TONE, edgeSummary, type Tone } from './kinds'
import type { View } from './view'

export interface DiagramOptions {
  /** Draw a box per module around the declarations it declares. */
  grouped: boolean
  /** Label each edge with the dependency kinds it carries. */
  labels: boolean
}

const TONE_FILL: Record<Tone, string> = {
  type: '#1f3a5f',
  value: '#1f4f3a',
  rule: '#4f3a1f',
  proof: '#3a1f4f',
  generated: '#333842',
}

export function toMermaid(view: View, options: DiagramOptions): string {
  const name = handles(view.nodes)
  const lines = ['flowchart LR']
  let box = 0
  for (const [module, nodes] of groups(view.nodes, options.grouped)) {
    const indent = module === null ? '  ' : '    '
    if (module !== null) {
      lines.push(`  subgraph box${box}[${quoteMermaid(module)}]`, '    direction LR')
      box += 1
    }
    for (const node of nodes)
      lines.push(`${indent}${name.get(node.id) as string}[${quoteMermaid(label(node))}]:::${TONE[node.kind]}`)
    if (module !== null) lines.push('  end')
  }
  for (const edge of view.edges) {
    const arrow = options.labels ? `-- ${quoteMermaid(edgeSummary(edge.kinds))} -->` : '-->'
    lines.push(`  ${name.get(edge.source) as string} ${arrow} ${name.get(edge.target) as string}`)
  }
  for (const [tone, fill] of Object.entries(TONE_FILL))
    lines.push(`  classDef ${tone} fill:${fill},stroke:#8b93a7,color:#e8ecf4;`)
  return `${lines.join('\n')}\n`
}

export function toDot(view: View, options: DiagramOptions): string {
  const lines = [
    'digraph domain {',
    '  rankdir=LR;',
    '  node [shape=box, style="rounded,filled", fontname="Inter", fontcolor="#e8ecf4", color="#8b93a7"];',
    '  edge [color="#8b93a7"];',
  ]
  for (const [module, nodes] of groups(view.nodes, options.grouped)) {
    const indent = module === null ? '  ' : '    '
    if (module !== null)
      lines.push(`  subgraph ${quoteDot(`cluster_${module}`)} {`, `    label=${quoteDot(module)};`, '    color="#5a6177";')
    for (const node of nodes)
      lines.push(
        `${indent}${quoteDot(node.id)} [label=${quoteDot(label(node))}, fillcolor=${quoteDot(TONE_FILL[TONE[node.kind]])}];`,
      )
    if (module !== null) lines.push('  }')
  }
  for (const edge of view.edges) {
    const attributes = options.labels ? ` [label=${quoteDot(edgeSummary(edge.kinds))}]` : ''
    lines.push(`  ${quoteDot(edge.source)} -> ${quoteDot(edge.target)}${attributes};`)
  }
  lines.push('}')
  return `${lines.join('\n')}\n`
}

function groups(
  nodes: ReadonlyArray<DeclNode>,
  grouped: boolean,
): ReadonlyArray<readonly [string | null, ReadonlyArray<DeclNode>]> {
  if (!grouped) return [[null, nodes]]
  const byModule = new Map<string, Array<DeclNode>>()
  for (const node of nodes) {
    const bucket = byModule.get(node.module)
    if (bucket === undefined) byModule.set(node.module, [node])
    else bucket.push(node)
  }
  return [...byModule].sort(([a], [b]) => (a < b ? -1 : 1))
}

function label(node: DeclNode): string {
  return `${node.name}\n${node.kind}`
}

function handles(nodes: ReadonlyArray<DeclNode>): ReadonlyMap<string, string> {
  return new Map(nodes.map((node, at) => [node.id, `n${at}`]))
}

function quoteMermaid(text: string): string {
  return `"${text.replaceAll('"', '#quot;').replaceAll('\n', '<br/>')}"`
}

function quoteDot(text: string): string {
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`
}
