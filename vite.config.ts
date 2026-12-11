import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative base so the same build works on a GitHub Pages project site
// (user.github.io/retwin/) or a custom domain without changes.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { host: true },
  build: { chunkSizeWarningLimit: 1500 },
})
