import { useEffect, useMemo, useRef, useState } from 'react'
import type { DomainGraph } from '../../../core/types'
import { TONE } from '../../../core/kinds'
import { searchNodes, type ViewOptions } from '../../../core/view'

interface Props {
  graph: DomainGraph
  options: ViewOptions
  onPick: (id: string) => void
  onClose: () => void
}

const LIMIT = 40

export function Palette({ graph, options, onPick, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  const matches = useMemo(
    () => searchNodes(graph, query, options).slice(0, LIMIT),
    [graph, query, options],
  )

  useEffect(() => input.current?.focus(), [])
  useEffect(() => setAt(0), [query])

  const move = (step: number) =>
    setAt((current) => Math.min(Math.max(current + step, 0), Math.max(matches.length - 1, 0)))

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div className="palette" role="dialog" onClick={(event) => event.stopPropagation()}>
        <input
          ref={input}
          type="search"
          placeholder="Jump to a declaration…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              move(1)
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              move(-1)
            } else if (event.key === 'Enter') {
              const picked = matches[at]
              if (picked !== undefined) onPick(picked.id)
            } else if (event.key === 'Escape') {
              onClose()
            }
          }}
        />
        <ul className="palette-results">
          {matches.map((node, index) => (
            <li key={node.id}>
              <button
                type="button"
                className={index === at ? 'active' : ''}
                onMouseEnter={() => setAt(index)}
                onClick={() => onPick(node.id)}
              >
                <span className="tag" data-tone={TONE[node.kind]}>
                  {node.kind}
                </span>
                <span className="declaration-id">{node.id}</span>
                <span className="meta">{node.module}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="meta">No declaration matches.</li>}
        </ul>
      </div>
    </div>
  )
}
