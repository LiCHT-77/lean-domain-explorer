import { main } from './main'

const code = await main(
  process.argv.slice(2),
  { out: (chunk) => process.stdout.write(chunk), err: (chunk) => process.stderr.write(chunk) },
  process.env,
  process.cwd(),
  process.stdout.isTTY === true,
)
process.exitCode = code
