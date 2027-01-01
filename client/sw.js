const CACHE = 'maximus-android-v161';
const OFFLINE_URL = '/offline.html';

// Shell assets to precache for fast Android / PWA launches
const PRECACHE = [
  OFFLINE_URL,
  '/',
  '/index.html',
  '/login.html',
  '/dashboard.html',
  '/network.html',
  '/files.html',
  '/files-dashboard.html',
  '/files-dashboard.css',
  '/files-dashboard.js',
  '/logs.html',
  '/terminal-clipboard.js',
  '/lib/page-cache.js',
  '/manifest.json',
  '/style.css',
  '/transitions.css',
  '/app.js',
  '/chat-parts.js',
  '/chat-parts.css',
  '/ai-connect.js',
  '/transitions.js',
  '/shared-sidebar.js',
  '/shared-sidebar.css',
  '/search.js',
  '/search.css',
  '/shared-nav.css',
  '/bottom-bar.js',
  '/bottom-bar.css',
  '/themes.js',
  '/system-cards.js',
  '/system-cards.css',
  '/dashboard-settings.js',
  '/dashboard-settings.css',
  '/optimize.js',
  '/optimize.css',
  '/startup.js',
  '/startup.css',
  '/projects-look.js',
  '/projects.js',
  '/projects.css',
  '/projects-work.css',
  '/tailscale.js',
  '/server-desktop.js',
  '/connection-meter.js',
  '/server-desktop.css',
  '/users.js',
  '/users.css',
  '/people.js',
  '/people.css',
  '/private-access.js',
  '/private-access.css',
  '/i18n.js',
  '/theme-list.js',
  '/update-banner.js', '/scrollbar.js',
  '/update-panel.js',
  '/update-panel.css',
  '/prefer-https.js',
  '/speech-dedupe.js',
  '/offline.html',
  '/install-android.html',
  '/install-cursor-agents.html',
  '/cursor-agents.html',
  '/cursor-agents.js',
  '/max-agents-term.js',
  '/lib/model-icons/opencode.svg',
  '/cursor-agents-manifest.json',
  '/cursor-agents-192.png',
  '/cursor-agents-512.png',
  '/cursor-agents-apple-touch.png',
  '/favicon.ico',
  '/favicon-32.png',
  '/icon-192.png',
  '/icon-512.png',
  '/logo.svg',
  '/apple-touch-icon.png',
  '/lib/highlight.min.js',
  '/lib/marked.min.js',
  '/lib/github-dark.min.css',
  '/lib/xterm.js',
  '/lib/xterm.css',
  '/lib/xterm-addon-fit.js',
  '/fonts/fonts.css',
];

function isApiOrAuth(url) {
  return url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/');
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/lib/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/vendor/') ||
    /\.(png|jpg|jpeg|gif|webp|svg|ico|woff2?|ttf|eot)$/i.test(url.pathname)
  );
}

function isAppShell(url) {
  return (
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/' ||
    url.pathname === '/manifest.json' ||
    url.pathname === '/cursor-agents-manifest.json'
  );
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        PRECACHE.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'no-cache' });
            if (res.ok) await cache.put(url, res.clone());
          } catch {
            // skip missing assets
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  const data = e.data;
  if (data === 'SKIP_WAITING' || data?.type === 'SKIP_WAITING') self.skipWaiting();
});

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((res) => {
      if (res && res.ok && request.method === 'GET') {
        cache.put(request, res.clone()).catch(() => {});
      }
      return res;
    })
    .catch(() => null);

  if (cached) {
    // Refresh in background
    networkPromise.catch(() => {});
    return cached;
  }

  const network = await networkPromise;
  if (network) return network;
  if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
    return cache.match(OFFLINE_URL);
  }
  return new Response('Offline', { status: 503 });
}

async function networkFirstShell(request) {
  const cache = await caches.open(CACHE);
  try {
    // Bypass HTTP cache so mobile PWAs always pull the latest HTML/JS/CSS when online
    const res = await fetch(request, { cache: 'no-cache' });
    if (res && res.ok && request.method === 'GET') {
      cache.put(request, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return cache.match(OFFLINE_URL);
  }
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Live data — never cache
  if (isApiOrAuth(url) || url.pathname.startsWith('/ws')) {
    e.respondWith(
      fetch(request).catch(
        () =>
          new Response(JSON.stringify({ error: 'You are offline' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          })
      )
    );
    return;
  }

  // Images/fonts/vendor — cache first, refresh in background (fast on mobile)
  if (isStaticAsset(url)) {
    e.respondWith(staleWhileRevalidate(request));
    return;
  }

  // HTML/JS/CSS/manifest — network first, fall back to cache (fresh when online, fast offline/retry)
  if (isAppShell(url) || request.mode === 'navigate') {
    e.respondWith(networkFirstShell(request));
    return;
  }

  e.respondWith(staleWhileRevalidate(request));
});

// ── Push (terminal done, etc.) ────────────────────────
self.addEventListener('push', (e) => {
  let data = {};
  try {
    data = e.data?.json?.() ?? {};
  } catch {
    try {
      const text = e.data?.text?.() || '';
      data = text ? { body: text } : {};
    } catch {
      data = {};
    }
  }
  const title = data.title || 'Max Agents';
  const body = data.body || '';
  const url = data.url || '/cursor-agents.html';
  const isAgent = data.type === 'cursor-agent-done' || String(url).includes('cursor-agents');
  // Dashboard / terminal / chat pushes stay silent — only Max Agents notifies.
  if (!isAgent) return;
  e.waitUntil(showAgentWhenAway(data, title, body, url));
});

async function agentsLooking() {
  const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return clientsArr.some((c) => c.url.includes('cursor-agents') && c.visibilityState === 'visible');
}

async function showAgentWhenAway(data, title, body, url) {
  await new Promise((r) => setTimeout(r, 4000));
  if (await agentsLooking()) return;
  const tag = `cursor-${data.messageId || data.chatId || 'agent'}`;
  await self.registration.showNotification(title, {
    body,
    icon: '/cursor-agents-192.png',
    badge: '/cursor-agents-192.png',
    tag,
    renotify: false,
    data: { url, chatId: data.chatId || null },
    vibrate: [140, 70, 140],
  });
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data?.url || '/dashboard.html';
  const chatId = e.notification.data?.chatId
    || new URL(target, self.location.origin).searchParams.get('chat');
  const preferAgents = /cursor-agents/.test(target);
  e.waitUntil(
    (async () => {
      const clientsArr = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (preferAgents) {
        const agents = clientsArr.find((c) => c.url.includes('cursor-agents'));
        if (agents) {
          await agents.focus();
          if (chatId) {
            try { agents.postMessage({ type: 'open-chat', chatId }); } catch {}
          }
          if ('navigate' in agents) {
            try { await agents.navigate(target); } catch {}
          }
          return;
        }
        await self.clients.openWindow(target);
        return;
      }
      for (const client of clientsArr) {
        const isDash = client.url.includes('/dashboard');
        if (!isDash && !client.url.includes(target)) continue;
        await client.focus();
        if ('navigate' in client) {
          try { await client.navigate(target); } catch {}
        }
        return;
      }
      await self.clients.openWindow(target);
    })()
  );
});
