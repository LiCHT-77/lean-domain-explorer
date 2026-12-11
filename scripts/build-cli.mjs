// Bundle the CLI to bin/ldx.mjs with no runtime dependencies, so `npx` costs
// one download and the Lean toolchain is the only thing a user has to install.
import { build } from 'esbuild'
import { readFileSync, chmodSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))

await build({
  entryPoints: ['cli/bin.ts'],
  outfile: 'bin/ldx.mjs',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  minify: false,
  banner: { js: '#!/usr/bin/env node' },
  define: { __LDX_VERSION__: JSON.stringify(version) },
  logLevel: 'info',
})
chmodSync('bin/ldx.mjs', 0o755)
