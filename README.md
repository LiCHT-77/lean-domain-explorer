# lean-domain-explorer

Extract the domain model of a Lean 4 project from the compiled environment, review it as a diff, enforce rules about it in CI, and explore it in a browser.

```sh
cd my-lean-project
npx lean-domain-explorer          # extract, then open the explorer
```

Lean already knows what every declaration is and what it depends on. This reads that out of the
environment and gives it to the three readers who need it: a person exploring the model, a reviewer
on a pull request, and the CI job that has to say no.

## What it gives you

**A report you commit.** `ldx report --write` writes a line-oriented snapshot of the domain
surface: every declaration grouped by module, with its signature, the shape of each type, and its
dependencies one per line. Commit it, and every pull request that changes the model shows it as a
diff a reviewer can read — the pattern [API Extractor](https://api-extractor.com/) uses for
TypeScript APIs. It deliberately leaves out the Lean version, the source digests and everything
inside a proof, because a report that churns stops being read.

**Rules that fail the build.** `ldx check` validates the model against the rules in
`ldx.config.json`: no axioms, no module cycles, this module must not reach that one, every type
must have a theorem about it. It exits 1 with the Lean file and line, or writes GitHub annotations
with `--output github`.

**One command for the inner loop.** `ldx dev` serves the explorer, re-extracts when a `.lean` file
changes, and pushes the new graph into the open page without losing your place. Click a
declaration, press <kbd>E</kbd>, and it opens in `$EDITOR` at the right line.

**Answers in the terminal.** `ldx show`, `ldx deps`, `ldx path`, `ldx stats`, `ldx list` — with
`--output json` on all of them.

**The graph for your agent.** `ldx mcp` serves the model over MCP on stdio, so a coding agent can
ask what a declaration is and what changing it would reach instead of grepping for it.

## Getting started

```sh
cd my-lean-project
npx lean-domain-explorer init --ci github   # ldx.config.json and a workflow
npx lean-domain-explorer extract            # .ldx/graph.json
npx lean-domain-explorer report --write     # the report to commit
npx lean-domain-explorer                    # explore it
```

`init` infers the root module from your `lakefile`. Nothing else is configured.

The extractor is a Lean program. It is built once per toolchain in
`~/.cache/lean-domain-explorer/`, against the `lean-toolchain` of the project being extracted, and
then run with `lake env` — so your `lakefile` does not have to know this tool exists. The only
prerequisite is a working `lake` on `PATH`.

## Commands

| | |
|---|---|
| `ldx dev [declaration]` | Serve the explorer, watch the sources, open in your editor |
| `ldx extract` | Build `.ldx/graph.json` from the Lean environment |
| `ldx report` | The committed snapshot: `--write`, or `--check` to fail on a stale one |
| `ldx check` | Run the rules and the report check; exits 1 on a finding |
| `ldx diff <before> [after]` | What changed between two graphs; `--output markdown` for a comment |
| `ldx show <declaration>` | Signature, fields, Lean source, dependencies both ways |
| `ldx deps <declaration>` | Everything it reaches, or `--direction upstream` to find the blast radius |
| `ldx path <from> <to>` | The shortest dependency path |
| `ldx stats` | Kinds, modules, what is most depended on, orphans, axioms |
| `ldx list` | The declarations, filtered by kind, module or name |
| `ldx export` | A Mermaid or Graphviz diagram of any view |
| `ldx build` | A static explorer you can publish |
| `ldx mcp` | Serve the model to a coding agent over MCP |
| `ldx schema` | The machine-readable description of all of the above |

Every command takes `--output auto|text|json|ndjson|markdown|mermaid|dot|github`, writes data to
stdout and everything else to stderr, and exits with a code from one table: 2 usage, 3 no graph,
4 no such declaration, 5 no Lean toolchain, and 1 when it found what it looks for, which is not an
error. `ldx schema` publishes the whole contract; it conforms to
[The CLI Spec 0.3](https://clispec.dev/).

## Configuration

`ldx.config.json`, at the root of the project:

```json
{
  "rootModule": "MyProject",
  "graph": ".ldx/graph.json",
  "report": "docs/domain-surface.md",
  "rules": [
    {
      "name": "no-axioms",
      "type": "forbidden-declaration",
      "comment": "An axiom is an assumption nothing checks any more.",
      "where": { "kind": ["axiom"] }
    },
    {
      "name": "no-module-cycles",
      "type": "forbidden-cycle",
      "scope": "module"
    },
    {
      "name": "payment-does-not-move-stock",
      "type": "forbidden-dependency",
      "from": { "module": "^MyProject\\.Payment$" },
      "to": { "module": "^MyProject\\.Inventory$" }
    },
    {
      "name": "types-have-laws",
      "type": "required-dependent",
      "severity": "warn",
      "from": { "kind": ["structure", "inductive"] },
      "to": { "kind": ["theorem"] },
      "transitive": true
    }
  ]
}
```

A rule is one of four shapes: `forbidden-declaration` (nothing may match this), `forbidden-dependency`
(this must not reach that), `forbidden-cycle` (`module` or `declaration` scope), and
`required-dependent` (everything matching this needs something matching that pointing at it).
`from`, `to` and `where` select declarations by `id` and `module` (unanchored regular expressions),
`kind`, and optionally `generated` or `external`. `severity` is `error` (the default), `warn` or
`info`; `ldx check --fail-on warn` decides what exits 1.

Set `"report": false` to keep no committed report and have `ldx check` run only the rules.

## What the model is

The graph holds one node per declaration Lean has, and one edge per dependency it records, split by
where the dependency came from: a type, a value, a theorem's statement, a theorem's proof, a
structure field, a constructor.

Everything the tool shows by default is the *domain surface*: the declarations a reader is meant to
see, with proof bodies and Lean's generated declarations folded away. A `structure S` makes Lean
generate `S.mk`, `S.field`, `S.rec` and a dozen more, and a definition that uses `S` refers to
those rather than to `S` — so each one stands for the declaration it was generated for, and a
dependency on `S.mk` appears as a dependency on `S`, once. `ldx list --generated` and the
explorer's *Everything* mode show the rest.

## Developing this tool

```sh
nix develop            # Lean 4 and Node
npm install
npm run check          # extraction, types, tests, the oracle gap check, rules, viewer build
npm run dev            # the viewer against .ldx/graph.json, with Vite reloading
npm run shots          # drive the viewer in a real browser
```

`core/` is pure and shared by the CLI and the viewer. `cli/` is the boundary: argument parsing,
output formats, exit codes. `viewer/` is React. `extractor/` is the Lean program. `fixtures/` is a
small Lean project with an order, inventory and payment model to extract from, and
`fixtures/domain-surface.md` is this tool's own committed report of it.

The extractor's declaration walk is adapted from [LeanAtlas](https://github.com/Sorbonne-Paris-Nord-University/LeanAtlas);
see `extractor/LICENSE.lean-atlas`.
