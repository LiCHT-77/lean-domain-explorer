import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'viewer',
  // Relative, so `ldx build` can be published under any path prefix.
  base: './',
  publicDir: '../.ldx',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, copyPublicDir: false },
})
