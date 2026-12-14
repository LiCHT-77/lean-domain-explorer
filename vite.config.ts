import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const graphFile = fileURLToPath(new URL('.generated/graph.json', import.meta.url))

/** publicDir is outside the module graph, so a re-extraction reaches the page only from here. */
const reloadOnExtract: Plugin = {
  name: 'ldx-reload-on-extract',
  configureServer(server) {
    server.watcher.add(graphFile)
    server.watcher.on('change', (file) => {
      if (file === graphFile) server.ws.send({ type: 'full-reload' })
    })
  },
}

export default defineConfig({
  root: 'viewer',
  publicDir: '../.generated',
  plugins: [react(), reloadOnExtract],
  build: { outDir: '../dist', emptyOutDir: true },
})
