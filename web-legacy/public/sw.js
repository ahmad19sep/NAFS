/* NAFS service worker.
 *
 * Rules (do not loosen):
 *  - /api, /auth, Supabase and every other cross-origin or non-GET request is
 *    never touched: the worker does not call respondWith for them at all.
 *  - HTML is never cached. Navigations always go to the network; if that
 *    fails, a built-in offline page is shown. A deploy can therefore never be
 *    hidden behind a stale shell.
 *  - Only immutable build assets (/_next/static, content-hashed) are served
 *    cache-first. Icons and splash images are stale-while-revalidate.
 *  - skipWaiting + clients.claim: a new worker takes over immediately, and
 *    activate deletes every cache that is not the current version.
 */

const VERSION = 'v3'
const STATIC_CACHE = `nafs-static-${VERSION}`
const ASSET_CACHE = `nafs-assets-${VERSION}`
const KEEP = [STATIC_CACHE, ASSET_CACHE]
const STATIC_MAX_ENTRIES = 220

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(names.filter((n) => !KEEP.includes(n)).map((n) => caches.delete(n)))
      await self.clients.claim()
    })()
  )
})

// ---------- Fetch ----------

function isCacheable(response) {
  return response && response.status === 200 && response.type === 'basic'
}

// Old deploys leave their chunks behind; drop the oldest once past the cap.
async function trim(cacheName, max) {
  const cache = await caches.open(cacheName)
  const keys = await cache.keys()
  if (keys.length <= max) return
  await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)))
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (isCacheable(response)) {
    cache.put(request, response.clone()).then(() => trim(STATIC_CACHE, STATIC_MAX_ENTRIES)).catch(() => {})
  }
  return response
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(ASSET_CACHE)
  const hit = await cache.match(event.request)
  const refresh = fetch(event.request)
    .then((response) => {
      if (isCacheable(response)) cache.put(event.request, response.clone()).catch(() => {})
      return response
    })
  if (hit) {
    event.waitUntil(refresh.catch(() => {}))
    return hit
  }
  return refresh
}

async function navigate(request) {
  try {
    return await fetch(request)
  } catch (err) {
    return new Response(OFFLINE_HTML, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  let url
  try { url = new URL(request.url) } catch (e) { return }
  if (url.origin !== self.location.origin) return // Supabase, fonts, anything external

  const path = url.pathname
  if (path.startsWith('/api/') || path === '/api' || path.startsWith('/auth')) return

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request))
    return
  }

  if (path.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request))
    return
  }

  if (path.startsWith('/icons/') || path.startsWith('/splash/')) {
    event.respondWith(staleWhileRevalidate(event))
    return
  }
  // Everything else (RSC payloads, /_next/image, /_next/data, manifest):
  // straight to the network, untouched.
})

// ---------- Push notifications ----------

self.addEventListener('push', (event) => {
  if (!event.data) return
  let data
  try {
    data = event.data.json()
  } catch (e) {
    data = { title: 'NAFS', body: event.data.text() }
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'NAFS', {
      body: data.body,
      icon: data.icon || '/icons/icon-192.png',
      badge: data.badge || '/icons/icon-192.png',
      tag: data.tag,
      data: { url: data.url || '/' },
      requireInteraction: false,
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin)
  event.waitUntil(
    (async () => {
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      // Already on that screen: just bring it forward.
      for (const client of list) {
        if (client.url === target.href && 'focus' in client) return client.focus()
      }
      // Otherwise reuse the open app window rather than stacking a second one.
      for (const client of list) {
        if (new URL(client.url).origin !== target.origin || !('focus' in client)) continue
        try {
          await client.focus()
          if ('navigate' in client) return await client.navigate(target.href)
        } catch (e) {
          /* fall through to openWindow */
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target.href)
    })()
  )
})

// ---------- Offline page (inlined so it needs no request and no cache) ----------

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0B1A2B">
<title>NAFS — offline</title>
<style>
  *{box-sizing:border-box}
  html,body{height:100%;margin:0}
  body{
    background:#0B1A2B;color:#F1F5F9;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,system-ui,sans-serif;
    -webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent;
    -webkit-user-select:none;user-select:none;overscroll-behavior:none;
    display:flex;align-items:center;justify-content:center;
    padding:calc(env(safe-area-inset-top,0px) + 24px) 24px calc(env(safe-area-inset-bottom,0px) + 24px);
    background-image:
      radial-gradient(60% 40% at 85% -10%, rgba(201,162,39,.10), transparent 70%),
      radial-gradient(50% 35% at -10% 100%, rgba(15,76,92,.35), transparent 70%);
  }
  main{width:100%;max-width:340px;text-align:center}
  .mark{width:72px;height:72px;margin:0 auto 24px;border-radius:20px;display:flex;align-items:center;justify-content:center;
    background:linear-gradient(135deg,#0c2033,#0F4C5C);border:1px solid rgba(255,255,255,.1);
    box-shadow:0 12px 32px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.08)}
  h1{font-size:22px;line-height:1.2;margin:0 0 8px;font-weight:700;letter-spacing:-.02em}
  p{font-size:15px;line-height:1.55;margin:0 0 28px;color:#9AA9BD}
  button{
    appearance:none;-webkit-appearance:none;border:0;width:100%;min-height:52px;border-radius:16px;
    font:inherit;font-size:16px;font-weight:600;color:#0b1a2b;cursor:pointer;
    background:linear-gradient(180deg,#E0BC45,#C9A227);
    box-shadow:0 6px 18px rgba(201,162,39,.22), inset 0 1px 0 rgba(255,255,255,.35);
    transition:transform .12s ease, filter .15s ease;
  }
  button:active{transform:scale(.97);filter:brightness(.94)}
  button:focus-visible{outline:2px solid rgba(201,162,39,.75);outline-offset:3px}
  small{display:block;margin-top:16px;font-size:13px;color:#6F8198;min-height:18px}
  @media (prefers-reduced-motion: reduce){button{transition:none}}
</style>
</head>
<body>
<main>
  <div class="mark" aria-hidden="true">
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
      <path d="M20 8 31 20.5h-4.3L20 13.2l-6.7 7.3H9L20 8Z" fill="#E0BC45"/>
      <path d="M20 17.5 29 28h-4.2L20 22.7 15.2 28H11l9-10.5Z" fill="#C9A227" opacity=".6"/>
    </svg>
  </div>
  <h1>You are offline</h1>
  <p>NAFS needs a connection to load your day. Nothing you saved is lost. It will reload by itself once you are back online.</p>
  <button type="button" id="retry">Try again</button>
  <small id="status" role="status" aria-live="polite"></small>
</main>
<script>
  (function () {
    var status = document.getElementById('status');
    function reload() { status.textContent = 'Reconnecting...'; location.reload(); }
    document.getElementById('retry').addEventListener('click', reload);
    window.addEventListener('online', reload);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && navigator.onLine) reload();
    });
  })();
</script>
</body>
</html>`
