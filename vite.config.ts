import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'viewer',
  publicDir: '../.generated',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
})
