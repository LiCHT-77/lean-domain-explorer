const SHORTCUTS: ReadonlyArray<readonly [ReadonlyArray<string>, string]> = [
  [['/'], 'search the declarations'],
  [['⌘', 'K'], 'jump to a declaration'],
  [['F'], 'explore from the selection'],
  [['G'], 'module boxes on or off'],
  [['E'], 'open the selection in your editor'],
  [['Alt', '←'], 'back'],
  [['Esc'], 'clear the selection'],
  [['?'], 'this list'],
]

const COMMANDS: ReadonlyArray<readonly [string, string]> = [
  ['ldx show <decl>', 'the same detail in your terminal'],
  ['ldx deps <decl> --direction upstream', 'what a change would reach'],
  ['ldx report --write', 'write the report to commit and review'],
  ['ldx check', 'fail the build on a broken rule'],
  ['ldx export --focus <decl>', 'a Mermaid diagram of this view'],
]

export function Help({ onClose }: { onClose: () => void }) {
  return (
    <div className="palette-backdrop" onClick={onClose} role="presentation">
      <div
        className="palette help"
        role="dialog"
        aria-label="Keyboard shortcuts"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h2>Keyboard</h2>
        </header>
        <ul className="shortcuts">
          {SHORTCUTS.map(([keys, what]) => (
            <li key={what}>
              <span>
                {keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </span>
              <span className="meta">{what}</span>
            </li>
          ))}
        </ul>
        <header>
          <h2>From the terminal</h2>
        </header>
        <ul className="shortcuts">
          {COMMANDS.map(([command, what]) => (
            <li key={command}>
              <code>{command}</code>
              <span className="meta">{what}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
