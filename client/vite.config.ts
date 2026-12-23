import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const { PORT = '3000' } = loadEnv(mode, process.cwd(), 'PORT')
  if (!/^[1-9]\d{0,4}$/.test(PORT) || Number(PORT) > 65535) throw new Error('Invalid PORT')
  const target = 'http://127.0.0.1:' + PORT
  const proxy = { '/api': { target }, '/ws': { target, ws: true } }
  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      strictPort: true,
      proxy,
      fs: {
        allow: ['./', '../node_modules/', '../shared/dist/'].map((path) =>
          fileURLToPath(new URL(path, import.meta.url)),
        ),
      },
    },
    preview: { host: '127.0.0.1', strictPort: true, proxy },
  }
})
