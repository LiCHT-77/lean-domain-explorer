// Drive the viewer in a real browser and write .generated/shots/*.png.
//   npm run shots            uses the Chrome installed on this machine
//   LDX_CHROME=/path/to/bin  uses that browser instead
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'

const out = '.generated/shots'
mkdirSync(out, { recursive: true })

const server = await createServer({ configFile: 'vite.config.ts', server: { port: 5178 } })
await server.listen()
const base = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5178/'

const browser = await chromium.launch(
  process.env.LDX_CHROME === undefined
    ? { channel: 'chrome' }
    : { executablePath: process.env.LDX_CHROME },
)
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const failures = []
page.on('pageerror', (cause) => failures.push(String(cause)))
page.on('console', (message) => {
  if (message.type() === 'error') failures.push(message.text())
})

const shot = async (name) => {
  await page.waitForTimeout(900)
  await page.screenshot({ path: `${out}/${name}.png` })
  console.log(
    `${name.padEnd(16)} ${new URL(page.url()).search || '(opening view)'}  ` +
      `${await page.locator('.react-flow__node-declaration').count()} declarations drawn`,
  )
}

await page.goto(base, { waitUntil: 'networkidle' })
await shot('01-overview')

const stock = page.locator('.react-flow__node-declaration', { hasText: 'Stock' }).first()
await stock.click()
await shot('02-selected')

await stock.dblclick()
await shot('03-explored')

await page.locator('.graph-toolbar button.icon').click()
await shot('04-back')

await page.keyboard.press('Control+k')
await page.keyboard.type('transition')
await shot('05-palette')
await page.keyboard.press('Enter')
await shot('06-palette-result')

for (const [index, lens] of ['Structure', 'Behaviour', 'Rules', 'Everything'].entries()) {
  await page.locator('.explorer .modes button', { hasText: lens }).click()
  await shot(`0${7 + index}-${lens.toLowerCase()}`)
}
await page.locator('.explorer .modes button', { hasText: 'Domain' }).click()

await page.setViewportSize({ width: 390, height: 844 })
await shot('11-phone')

await browser.close()
await server.close()

if (failures.length > 0) {
  console.error(`the viewer logged ${failures.length} failures:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log(`screenshots in ${out}`)
