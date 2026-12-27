import { defineConfig, loadEnv, type Plugin } from 'vite'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Hash the bytes the browser will actually receive, including Vite's final HTML.
function offlineShell(): Plugin {
  return {
    name: 'offline-shell',
    apply: 'build',
    enforce: 'post',
    writeBundle({ dir }, bundle) {
      if (!dir) throw new Error('Missing client output directory')
      const files = ['index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png']
      for (const name of Object.keys(bundle).sort()) {
        if (/^assets\/[\w.-]+\.(js|css|woff2|png|svg|webp)$/.test(name)) files.push(name)
      }
      const assets: Record<string, string> = {}
      for (const name of files) {
        const hash = createHash('sha256')
          .update(readFileSync(join(dir, name)))
          .digest('base64')
        assets['/' + name] = 'sha256-' + hash
      }
      const source = readFileSync(new URL('./worker.js', import.meta.url), 'utf8')
      const version = createHash('sha256')
        .update(source)
        .update(JSON.stringify(assets))
        .digest('hex')
      writeFileSync(
        join(dir, 'sw.js'),
        `const release = ${JSON.stringify({ version, assets })}\n${source}`,
      )
    },
  }
}

export default defineConfig(({ mode }) => {
  const { PORT = '3000' } = loadEnv(mode, process.cwd(), 'PORT')
  if (!/^[1-9]\d{0,4}$/.test(PORT) || Number(PORT) > 65535) throw new Error('Invalid PORT')
  const target = 'http://127.0.0.1:' + PORT
  const proxy = { '/api': { target }, '/ws': { target, ws: true } }
  return {
    plugins: [react(), tailwindcss(), offlineShell()],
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
