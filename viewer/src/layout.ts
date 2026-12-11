import dagre from '@dagrejs/dagre'
import type { DeclNode } from '../../core/types'
import type { View, ViewEdge } from '../../core/view'

const NODE_HEIGHT = 56
const NODE_MIN_WIDTH = 150
const NODE_MAX_WIDTH = 280
/** Width of one character of the node label at the size the node draws it. */
const CHARACTER_WIDTH = 7.1
const NODE_PADDING = 28

const RANK_SEPARATION = 44
const NODE_SEPARATION = 20
const GROUP_PADDING = 18
const GROUP_HEADER = 28
const GROUP_GAP = 36
/** Wider than tall, so a graph fills a landscape pane instead of a ribbon. */
const TARGET_ASPECT = 1.7

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface GroupBox extends Box {
  id: string
  label: string
  count: number
}

export interface Layout {
  nodes: ReadonlyMap<string, Box>
  groups: ReadonlyArray<GroupBox>
  width: number
  height: number
}

interface Block {
  id: string
  placed: Map<string, Box>
  box: Box
}

function nodeWidth(node: DeclNode): number {
  const label = Math.max(node.name.length, node.kind.length + 2)
  return Math.min(NODE_MAX_WIDTH, Math.max(NODE_MIN_WIDTH, label * CHARACTER_WIDTH + NODE_PADDING))
}

function bounds(boxes: Iterable<Box>): Box {
  let width = 0
  let height = 0
  for (const box of boxes) {
    width = Math.max(width, box.x + box.width)
    height = Math.max(height, box.y + box.height)
  }
  return { x: 0, y: 0, width, height }
}

function shift(placed: Map<string, Box>, dx: number, dy: number): void {
  for (const [id, box] of placed) placed.set(id, { ...box, x: box.x + dx, y: box.y + dy })
}

function origin(placed: Map<string, Box>): void {
  const left = Math.min(...[...placed.values()].map((box) => box.x))
  const top = Math.min(...[...placed.values()].map((box) => box.y))
  shift(placed, -left, -top)
}

/** How wide the content may run before it is wrapped, from the area it needs. */
function budget(sizes: ReadonlyArray<Box>): number {
  const area = sizes.reduce(
    (sum, box) => sum + (box.width + NODE_SEPARATION) * (box.height + RANK_SEPARATION),
    0,
  )
  return Math.max(Math.sqrt(area * TARGET_ASPECT), ...sizes.map((box) => box.width))
}

/**
 * Wrap the layers that outgrew the width budget onto further rows, and bring
 * every layer back to a common centre. Dagre is free to put a hundred
 * siblings on one rank, which is what turns a large graph into a ribbon.
 */
function wrapLayers(placed: Map<string, Box>, limit: number): void {
  const drawn = bounds(placed.values())
  if (drawn.width <= limit) return

  const layers = new Map<number, Array<[string, Box]>>()
  for (const entry of placed) {
    const layer = layers.get(entry[1].y)
    if (layer === undefined) layers.set(entry[1].y, [entry])
    else layer.push(entry)
  }

  let offset = 0
  for (const y of [...layers.keys()].sort((a, b) => a - b)) {
    const layer = (layers.get(y) as Array<[string, Box]>).sort((a, b) => a[1].x - b[1].x)

    const rows: Array<Array<[string, Box]>> = [[]]
    let used = 0
    for (const entry of layer) {
      const row = rows[rows.length - 1] as Array<[string, Box]>
      if (row.length > 0 && used + entry[1].width > limit) {
        rows.push([entry])
        used = entry[1].width + NODE_SEPARATION
      } else {
        row.push(entry)
        used += entry[1].width + NODE_SEPARATION
      }
    }

    rows.forEach((row, index) => {
      const width = row.reduce((sum, [, box]) => sum + box.width + NODE_SEPARATION, -NODE_SEPARATION)
      let x = (limit - width) / 2
      for (const [id, box] of row) {
        placed.set(id, { ...box, x, y: y + offset + index * (box.height + NODE_SEPARATION) })
        x += box.width + NODE_SEPARATION
      }
    })
    offset += (rows.length - 1) * (NODE_HEIGHT + NODE_SEPARATION)
  }
}

/**
 * One block: layered where there are dependencies, a grid where there are
 * none, wrapped where a layer runs wider than the block should be.
 */
function layoutBlock(
  nodes: ReadonlyArray<DeclNode>,
  edges: ReadonlyArray<ViewEdge>,
): Omit<Block, 'id'> {
  const limit = budget(
    nodes.map((node) => ({ x: 0, y: 0, width: nodeWidth(node), height: NODE_HEIGHT })),
  )
  const connected = new Set(edges.flatMap((edge) => [edge.source, edge.target]))
  const placed = new Map<string, Box>()

  const layered = nodes.filter((node) => connected.has(node.id))
  if (layered.length > 0) {
    const graph = new dagre.graphlib.Graph()
    graph.setGraph({ rankdir: 'TB', ranksep: RANK_SEPARATION, nodesep: NODE_SEPARATION })
    graph.setDefaultEdgeLabel(() => ({}))
    for (const node of layered) {
      graph.setNode(node.id, { width: nodeWidth(node), height: NODE_HEIGHT })
    }
    for (const edge of edges) graph.setEdge(edge.source, edge.target)
    dagre.layout(graph)
    for (const node of layered) {
      const placement = graph.node(node.id)
      const width = nodeWidth(node)
      placed.set(node.id, {
        x: placement.x - width / 2,
        y: placement.y - NODE_HEIGHT / 2,
        width,
        height: NODE_HEIGHT,
      })
    }
    wrapLayers(placed, limit)
    origin(placed)
  }

  const loose = nodes.filter((node) => !connected.has(node.id))
  if (loose.length > 0) {
    const cell = Math.max(...loose.map(nodeWidth)) + NODE_SEPARATION
    const columns = Math.max(1, Math.floor(limit / cell))
    const top = placed.size === 0 ? 0 : bounds(placed.values()).height + RANK_SEPARATION
    loose.forEach((node, index) => {
      placed.set(node.id, {
        x: (index % columns) * cell,
        y: top + Math.floor(index / columns) * (NODE_HEIGHT + NODE_SEPARATION),
        width: nodeWidth(node),
        height: NODE_HEIGHT,
      })
    })
  }

  return { placed, box: bounds(placed.values()) }
}

/** Shelf packing, tallest first, onto a strip as wide as the target aspect wants. */
function pack(boxes: ReadonlyArray<Box>): ReadonlyArray<Box> {
  const area = boxes.reduce((sum, box) => sum + (box.width + GROUP_GAP) * (box.height + GROUP_GAP), 0)
  const strip = Math.max(Math.sqrt(area * TARGET_ASPECT), ...boxes.map((box) => box.width))
  const order = boxes
    .map((box, index) => ({ box, index }))
    .sort((a, b) => b.box.height - a.box.height)

  const packed: Array<Box> = boxes.map((box) => ({ ...box }))
  let x = 0
  let y = 0
  let shelf = 0
  for (const { box, index } of order) {
    if (x > 0 && x + box.width > strip) {
      x = 0
      y += shelf + GROUP_GAP
      shelf = 0
    }
    packed[index] = { ...box, x, y }
    x += box.width + GROUP_GAP
    shelf = Math.max(shelf, box.height)
  }
  return packed
}

function componentsOf(
  ids: ReadonlyArray<string>,
  edges: ReadonlyArray<ViewEdge>,
): ReadonlyArray<Array<string>> {
  const parent = new Map(ids.map((id) => [id, id]))
  const root = (id: string): string => {
    let current = id
    while (parent.get(current) !== current) current = parent.get(current) as string
    return current
  }
  for (const edge of edges) {
    if (!parent.has(edge.source) || !parent.has(edge.target)) continue
    parent.set(root(edge.source), root(edge.target))
  }
  const grouped = new Map<string, Array<string>>()
  for (const id of ids) {
    const key = root(id)
    const bucket = grouped.get(key)
    if (bucket === undefined) grouped.set(key, [id])
    else bucket.push(id)
  }
  return [...grouped.values()].sort((a, b) => b.length - a.length)
}

/**
 * Blocks flow left to right while the declarations inside them flow top to
 * bottom, which keeps the whole drawing landscape.
 */
function arrange(
  blocks: ReadonlyArray<Block>,
  edges: ReadonlyArray<ViewEdge>,
): ReadonlyMap<string, Box> {
  const boxes = new Map(blocks.map((block) => [block.id, block.box]))
  const parts = componentsOf(
    blocks.map((block) => block.id),
    edges,
  ).map((ids) => {
    const graph = new dagre.graphlib.Graph()
    graph.setGraph({ rankdir: 'LR', ranksep: GROUP_GAP, nodesep: GROUP_GAP })
    graph.setDefaultEdgeLabel(() => ({}))
    const inside = new Set(ids)
    for (const id of ids) graph.setNode(id, { ...(boxes.get(id) as Box) })
    for (const edge of edges) {
      if (inside.has(edge.source) && inside.has(edge.target)) graph.setEdge(edge.source, edge.target)
    }
    dagre.layout(graph)
    const placed = new Map<string, Box>(
      ids.map((id) => {
        const box = boxes.get(id) as Box
        const placement = graph.node(id)
        return [id, { ...box, x: placement.x - box.width / 2, y: placement.y - box.height / 2 }]
      }),
    )
    origin(placed)
    return placed
  })

  const packed = pack(parts.map((placed) => bounds(placed.values())))
  const target = new Map<string, Box>()
  parts.forEach((placed, index) => {
    const at = packed[index] as Box
    shift(placed, at.x, at.y)
    for (const entry of placed) target.set(entry[0], entry[1])
  })
  return target
}

function byModule(nodes: ReadonlyArray<DeclNode>): ReadonlyArray<[string, Array<DeclNode>]> {
  const grouped = new Map<string, Array<DeclNode>>()
  for (const node of nodes) {
    const bucket = grouped.get(node.module)
    if (bucket === undefined) grouped.set(node.module, [node])
    else bucket.push(node)
  }
  return [...grouped.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
}

/** The declarations of one module, inside the box that will be drawn around them. */
function moduleBlock(module: string, nodes: ReadonlyArray<DeclNode>, edges: ReadonlyArray<ViewEdge>): Block {
  const block = layoutBlock(nodes, edges)
  shift(block.placed, GROUP_PADDING, GROUP_HEADER)
  return {
    id: module,
    placed: block.placed,
    box: {
      x: 0,
      y: 0,
      width: block.box.width + GROUP_PADDING * 2,
      height: block.box.height + GROUP_PADDING + GROUP_HEADER,
    },
  }
}

/**
 * Top-down placement: a declaration sits above what it depends on. Grouped by
 * module, the modules themselves are placed by their dependencies.
 */
export function layout(view: View, grouped: boolean): Layout {
  if (view.nodes.length === 0) return { nodes: new Map(), groups: [], width: 0, height: 0 }

  const modules = byModule(view.nodes)
  const byModules = grouped && modules.length > 1
  const moduleOf = new Map(view.nodes.map((node) => [node.id, node.module]))

  const blocks = byModules
    ? modules.map(([module, nodes]) =>
        moduleBlock(
          module,
          nodes,
          view.edges.filter(
            (edge) =>
              moduleOf.get(edge.source) === module && moduleOf.get(edge.target) === module,
          ),
        ),
      )
    : componentsOf(
        view.nodes.map((node) => node.id),
        view.edges,
      ).map((ids, index) => {
        const inside = new Set(ids)
        return {
          ...layoutBlock(
            view.nodes.filter((node) => inside.has(node.id)),
            view.edges.filter((edge) => inside.has(edge.source)),
          ),
          id: String(index),
        }
      })

  const between = !byModules
    ? []
    : view.edges
        .map((edge) => ({
          source: moduleOf.get(edge.source) as string,
          target: moduleOf.get(edge.target) as string,
          kinds: edge.kinds,
        }))
        .filter((edge) => edge.source !== edge.target)

  const boxes = arrange(blocks, between)
  const placed = new Map<string, Box>()
  const groups: Array<GroupBox> = []
  for (const block of blocks) {
    const box = boxes.get(block.id) as Box
    shift(block.placed, box.x, box.y)
    for (const entry of block.placed) placed.set(entry[0], entry[1])
    if (byModules) {
      groups.push({ ...box, id: block.id, label: block.id, count: block.placed.size })
    }
  }

  const box = bounds([...placed.values(), ...groups])
  return { nodes: placed, groups, width: box.width, height: box.height }
}
