import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command, mode }) => {
  const demo = command === 'serve' && mode === 'figma-preview'
  const previewUrl = demo && process.env.FIGMA_PUBLIC_URL
  return {
    base: mode === 'github-pages' ? './' : '/',
    plugins: [react()],
    server: {
      port: 5173,
      ...(demo
        ? { allowedHosts: previewUrl ? [new URL(previewUrl).hostname] : [] }
        : { proxy: { '/api': 'http://localhost:8000' } }),
    },
  }
})