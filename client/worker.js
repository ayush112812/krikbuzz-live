/* global release, self, caches, fetch, URL */
// The build supplies the exact public paths and subresource integrity values.
const prefix = 'krikbuzz-shell-'
const name = prefix + release.version

async function install() {
  const responses = await Promise.all(
    Object.entries(release.assets).map(async ([path, integrity]) => {
      const response = await fetch(path, {
        integrity,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      })
      const html = response.headers.get('content-type')?.startsWith('text/html')
      if (response.status !== 200 || html !== (path === '/index.html'))
        throw new Error('Invalid shell asset')
      return [path, response]
    }),
  )
  const cache = await caches.open(name)
  try {
    for (const [path, response] of responses) await cache.put(path, response)
  } catch (error) {
    await caches.delete(name)
    throw error
  }
}

self.addEventListener('install', (event) => event.waitUntil(install()))

// Wait for the old worker's last tab to close before retiring its hashed assets.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key !== name && /^krikbuzz-shell-[a-f0-9]{64}$/.test(key)) await caches.delete(key)
      }
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('authorization')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  let path = url.pathname
  if (request.mode === 'navigate') {
    if (!['/', '/index.html', '/match/demo'].includes(path)) return
    path = '/index.html'
  } else if (url.search || path === '/index.html' || !Object.hasOwn(release.assets, path)) return
  event.respondWith(
    caches
      .match(path, { cacheName: name })
      .catch(() => undefined)
      .then((hit) => hit ?? fetch(request)),
  )
})
