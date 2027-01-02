const CACHE_NAME = 'meditron-v4';
const STATIC_CACHE = 'meditron-static-v1';
// Capturas que llegan por el menú «Compartir» del teléfono (por ejemplo la del
// trabajo en Driver Anywhere): se guardan aquí hasta que Por Pago las abre
// (src/hooks/useSharedCaptures.ts)
const SHARE_CACHE = 'meditron-share';
const SHARE_MAX_FILES = 10;
// El idioma de la app (Configuración → Idioma): la app lo deja aquí para que
// los avisos lleguen en inglés con la app cerrada (src/lib/preferences.ts)
const PREFS_CACHE = 'meditron-prefs';
const LANG_URL = '/prefs/lang';

// Assets estáticos que se cachean durante instalación
const urlsToCache = [
  '/manifest.json',
  '/icons/icon-192.png'
];

// Install event - cache minimal assets
globalThis.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(urlsToCache))
  );
  globalThis.skipWaiting();
});

// Activate event - clean ALL old caches immediately
globalThis.addEventListener('activate', (event) => {
  const cacheWhitelist = new Set([CACHE_NAME, STATIC_CACHE, SHARE_CACHE, PREFS_CACHE]);
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (!cacheWhitelist.has(cacheName)) {
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
  globalThis.clients.claim();
});

// Fetch event - estrategia inteligente según tipo de recurso
globalThis.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Lo compartido desde otra app (share_target del manifest): se guarda y se abre Por Pago
  if (event.request.method === 'POST' && url.pathname === '/share-target') {
    event.respondWith(receiveShare(event.request));
    return;
  }
  
  // La API va directo a la red: sin respondWith el navegador no espera al worker
  if (url.pathname.startsWith('/api/')) return;
  
  // Cache-first para assets estáticos (imágenes, fuentes)
  if (event.request.destination === 'image' || 
      event.request.destination === 'font' ||
      url.pathname.match(/\.(png|jpg|jpeg|svg|gif|webp|woff2?)$/)) {
    event.respondWith(
      caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(event.request).then((response) => {
          if (response.ok) {
            const responseClone = response.clone();
            caches.open(STATIC_CACHE).then((cache) => {
              cache.put(event.request, responseClone);
            });
          }
          return response;
        });
      })
    );
    return;
  }
  
  // Network-first para Next.js y HTML
  event.respondWith(
    fetch(event.request)
      .then((response) => response)
      .catch(() => caches.match(event.request))
  );
});

/**
 * Guarda las imágenes compartidas (las de antes se borran) y abre Por Pago con
 * `?shared=` y cuántas llegaron. Si algo falla igual se abre, con 0: ahí se
 * puede elegir la captura a mano.
 */
async function receiveShare(request) {
  let count = 0;
  try {
    const form = await request.formData();
    const files = form.getAll('photos')
      .filter((file) => file && typeof file === 'object' && file.size > 0 && (!file.type || file.type.startsWith('image/')))
      .slice(0, SHARE_MAX_FILES);
    const cache = await caches.open(SHARE_CACHE);
    for (const key of await cache.keys()) await cache.delete(key);
    for (const [index, file] of files.entries()) {
      await cache.put(`/share-target/photo-${index}`, new Response(file, {
        headers: {
          'Content-Type': file.type || 'image/jpeg',
          'X-File-Name': encodeURIComponent(file.name || `captura-${index + 1}.jpg`),
        },
      }));
    }
    count = files.length;
  } catch (error) {
    console.error('No se pudo recibir lo compartido:', error);
  }
  return Response.redirect(new URL(`/dashboard/payment?shared=${count}`, globalThis.location.origin).href, 303);
}

// ── Avisos de trabajos (Web Push, src/lib/push.ts) ───────────────────────────
// Llegan aunque la app esté cerrada: se muestran con el sonido y la vibración
// del teléfono. Si la app está abierta, se le pasa el aviso: pide Próximos otra
// vez y, a la vista, saca el pantallazo con el timbre (JobAlertScreen).
const ALERT_VIBRATION = [400, 150, 400, 150, 400];
// El botón debajo del aviso
const ALERT_ACTIONS = {
  job: 'Ver trabajo',
  time: 'Ver trabajo',
  cancel: 'Ver próximos',
  summary: 'Ver trabajos',
  test: 'Abrir Meditron',
  started: 'Ver trabajo',
  mail: 'Volver a conectar',
};
const ALERT_ACTIONS_EN = {
  job: 'See job',
  time: 'See job',
  cancel: 'See upcoming',
  summary: 'See jobs',
  test: 'Open Meditron',
  started: 'See job',
  mail: 'Connect again',
};

// Los avisos salen del servidor en español (src/lib/job-alerts.ts); con la app
// en inglés se cambian aquí. Lo que no se reconoce (lugares, compañías) queda igual.
const DAYS_EN = { dom: 'Sun', lun: 'Mon', mar: 'Tue', 'mié': 'Wed', jue: 'Thu', vie: 'Fri', 'sáb': 'Sat' };
const MONTHS_EN = { ene: 'Jan', feb: 'Feb', mar: 'Mar', abr: 'Apr', may: 'May', jun: 'Jun', jul: 'Jul', ago: 'Aug', sep: 'Sep', oct: 'Oct', nov: 'Nov', dic: 'Dec' };
const ALERT_EN = [
  [/^❌ Cancelaron el trabajo #(\S+)$/u, '❌ Job #$1 was canceled'],
  [/^▶️ Comenzó solo tu trabajo #(\S+)$/u, '▶️ Your job #$1 started automatically'],
  [/^Ya está en curso en Meditron$/u, "It's in progress in Meditron"],
  [/^🕒 Cambió la hora del trabajo #(\S+)$/u, "🕒 Job #$1's time changed"],
  [/^🔔 Así te avisa Meditron$/u, '🔔 This is how Meditron alerts you'],
  [/^⚠️ Tu (.+) se desconectó$/u, '⚠️ Your $1 was disconnected'],
  [/^Vuelve a dar permiso para que tus trabajos sigan entrando solos\.$/u, 'Give permission again so your jobs keep coming in on their own.'],
  [/^🔔 Nuevo trabajo/u, '🔔 New job'],
  [/^Cuando llegue un trabajo nuevo verás cuánto te toca, la hora y de dónde a dónde\.$/u, "When a new job arrives you'll see how much you get, the time and where from and to."],
  [/^Ábrelo en Próximos$/u, 'Open it in Upcoming'],
  [/^⭐⭐ Si es un cliente que ya llevaste, verás sus estrellas y su propina\.$/u, "⭐⭐ If it's a client you've driven before, you'll see their stars and tips."],
  [/\bCliente repetido: su viaje número (\d+) contigo\b/u, 'Repeat client: their trip number $1 with you'],
  [/\bTe dio propina 1 vez: /u, 'Tipped you once: '],
  [/\bTe dio propina (\d+) veces: /u, 'Tipped you $1 times: '],
  [/^⭐ Cliente repetido: #/u, '⭐ Repeat client: #'],
  [/^⭐ Clientes repetidos: #/u, '⭐ Repeat clients: #'],
  [/^Ya no tienes que hacerlo$/u, "You don't have to do it anymore"],
  [/^Era /u, 'It was '],
  [/^Ahora: /u, 'Now: '],
  [/^Antes: /u, 'Before: '],
  [/^Desde /u, 'From '],
  [/^A (?=\S)/u, 'To '],
  [/\bTe toca\b/u, 'You get'],
  [/\bsin hora\b/u, 'no time'],
  [/(^|[ ,])(\d+) trabajos? nuevos?\b/gu, (_, before, n) => `${before}${n} new ${n === '1' ? 'job' : 'jobs'}`],
  [/(^|[ ,])(\d+) con otra hora\b/gu, '$1$2 with a new time'],
  [/(^|[ ,])(\d+) cancelados?\b/gu, '$1$2 canceled'],
  [/(^|[ ,])(\d+) avisos de trabajos\b/gu, '$1$2 job alerts'],
  [/ y (?=\d)/gu, ' and '],
  [/(^|[ ·])[Hh]oy\b/gu, (_, before) => `${before}${before === '' ? 'Today' : 'today'}`],
  [/(^|[ ·])[Mm]añana\b/gu, (_, before) => `${before}${before === '' ? 'Tomorrow' : 'tomorrow'}`],
  [/(^|[ ·])[Aa]yer\b/gu, (_, before) => `${before}${before === '' ? 'Yesterday' : 'yesterday'}`],
  [/\b(dom|lun|mar|mié|jue|vie|sáb) (\d{1,2}) (ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\b/gu, (_, day, d, month) => `${DAYS_EN[day]}, ${MONTHS_EN[month]} ${d}`],
];

function alertInEnglish(text) {
  if (!text) return text;
  return String(text).split('\n').map((line) => {
    let out = line;
    for (const [rule, english] of ALERT_EN) out = out.replace(rule, english);
    return out;
  }).join('\n');
}

async function appLanguage() {
  try {
    const cache = await caches.open(PREFS_CACHE);
    const saved = await cache.match(LANG_URL);
    return saved ? (await saved.text()).trim() : 'es';
  } catch {
    return 'es';
  }
}

globalThis.addEventListener('push', (event) => {
  event.waitUntil(showJobAlert(event.data));
});

// Cuándo llegó el último aviso y cuánto tardó desde que salió del servidor: si
// el teléfono frena a Chrome con la app cerrada, el aviso llega recién al
// abrirla, y la app lo nota y explica cómo quitar el freno (src/lib/alert-delivery.ts)
const DELIVERY_URL = '/prefs/last-alert';

async function rememberDelivery(record) {
  try {
    const cache = await caches.open(PREFS_CACHE);
    await cache.put(DELIVERY_URL, new Response(JSON.stringify(record), { headers: { 'Content-Type': 'application/json' } }));
  } catch {
    // Sin caché: el aviso ya salió igual
  }
}

async function showJobAlert(message) {
  const receivedAt = Date.now();
  let alert = {};
  try {
    alert = message ? message.json() : {};
  } catch {
    alert = { body: message ? message.text() : '' };
  }
  const english = (await appLanguage()) === 'en';
  const say = (text) => (english ? alertInEnglish(text) : text);
  // Lo que muestra el pantallazo de la app (src/components/dispatch/JobAlertScreen.tsx)
  const shown = {
    kind: alert.kind || null,
    title: alert.title || 'Meditron',
    body: alert.body || '',
    tag: alert.tag || null,
    url: alert.url || '/dashboard/payment',
    card: alert.card || null,
  };
  await globalThis.registration.showNotification(say(alert.title) || 'Meditron', {
    body: say(alert.body) || '',
    icon: '/icons/icon-192.png',
    // El ícono chico de la barra del teléfono (blanco sobre transparente)
    badge: '/icons/badge-96.png',
    tag: alert.tag || undefined,
    // Uno nuevo del mismo trabajo vuelve a sonar
    renotify: Boolean(alert.tag),
    // El de un trabajo que empezó solo no hace falta tocarlo: se puede ir solo
    requireInteraction: alert.kind !== 'started',
    vibrate: ALERT_VIBRATION,
    timestamp: alert.timestamp || Date.now(),
    actions: [{ action: 'open', title: (english ? ALERT_ACTIONS_EN : ALERT_ACTIONS)[alert.kind] || (english ? 'Open Meditron' : 'Abrir Meditron') }],
    // Con el aviso completo: al tocarlo o al abrir la app sale su pantallazo
    data: { url: shown.url, kind: shown.kind, alert: shown },
  });
  const windows = await globalThis.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // Antes de avisarle a la app, que así ya lo encuentra anotado
  await rememberDelivery({
    kind: alert.kind || null,
    mailAt: Number(alert.mailAt) || null,
    sentAt: Number(alert.timestamp) || null,
    receivedAt,
    appOpen: windows.some((client) => client.visibilityState === 'visible'),
  });
  for (const client of windows) client.postMessage({ type: 'JOB_ALERT', kind: shown.kind, alert: shown });
}

// Al tocar el aviso o su botón: la app que ya está abierta o una nueva, en la
// pantalla del trabajo
globalThis.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/dashboard/payment', globalThis.location.origin);
  if (target.origin !== globalThis.location.origin) return;
  event.waitUntil(openApp(target, event.notification.data?.alert || null));
});

// El aviso que se tocó: la app lo saca en el pantallazo al abrirse (una app web
// no se puede abrir sola; al tocar el aviso, sí)
const OPENED_URL = '/prefs/opened-alert';

async function rememberOpened(alert) {
  if (!alert) return;
  try {
    const cache = await caches.open(PREFS_CACHE);
    await cache.put(OPENED_URL, new Response(JSON.stringify({ alert, openedAt: Date.now() }), { headers: { 'Content-Type': 'application/json' } }));
  } catch {
    // Sin caché: se abre igual, sin pantallazo
  }
}

async function openApp(target, alert) {
  await rememberOpened(alert);
  const windows = await globalThis.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const open = windows.find((client) => new URL(client.url).origin === target.origin);
  if (!open) {
    await globalThis.clients.openWindow(target.href);
    return;
  }
  // Si el teléfono no la deja traer al frente, igual se abre la pantalla del trabajo
  const focused = await open.focus().catch(() => open);
  // Con ?company= se abre otra vez, para que quede elegida la compañía del trabajo
  const navigate = (target.search || new URL(focused.url).pathname !== target.pathname) && 'navigate' in focused;
  const navigated = navigate ? await focused.navigate(target.href).then(() => true, () => false) : false;
  // La misma pantalla: el pantallazo sale sin recargarla
  if (!navigated && alert) focused.postMessage({ type: 'JOB_ALERT_OPENED', alert });
}

// El navegador cambió la suscripción (pasa poco): se renueva con la misma llave
// y se le avisa al servidor, que olvida la de antes
globalThis.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(renewSubscription(event));
});

async function renewSubscription(event) {
  const previous = event.oldSubscription;
  const key = previous?.options?.applicationServerKey;
  const subscription = event.newSubscription
    || (key ? await globalThis.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
  if (!subscription) return;
  await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: subscription.toJSON(), previous: previous?.endpoint ?? null }),
  }).catch(() => undefined);
}

// Background sync for timer
globalThis.addEventListener('sync', (event) => {
  if (event.tag === 'timer-sync') {
    event.waitUntil(syncTimer());
  }
});

// Handle messages from the main app
globalThis.addEventListener('message', (event) => {
  if (event.data?.type === 'TIMER_START') {
    // Store timer start time
    globalThis.timerData = {
      startTime: event.data.startTime,
      isRunning: true
    };
  }
  
  if (event.data?.type === 'TIMER_STOP') {
    globalThis.timerData = {
      isRunning: false
    };
  }

  if (event.data?.type === 'SKIP_WAITING') {
    globalThis.skipWaiting();
  }
});

// Periodic background sync (if supported)
globalThis.addEventListener('periodicsync', (event) => {
  if (event.tag === 'timer-update') {
    event.waitUntil(updateTimerInBackground());
  }
});

async function syncTimer() {
  // Sync timer data with server
  try {
    const response = await fetch('/api/timer');
    const data = await response.json();
    
    // Notify all clients about the update
    const clients = await globalThis.clients.matchAll();
    clients.forEach(client => {
      client.postMessage({
        type: 'TIMER_SYNC',
        data: data
      });
    });
  } catch (error) {
    console.error('Error syncing timer:', error);
  }
}

async function updateTimerInBackground() {
  if (globalThis.timerData?.isRunning) {
    await syncTimer();
  }
}

// Keep alive mechanism
let keepAliveInterval;

globalThis.addEventListener('message', (event) => {
  if (event.data?.type === 'KEEP_ALIVE_START') {
    if (!keepAliveInterval) {
      keepAliveInterval = setInterval(() => {
        // Keep the service worker alive
        globalThis.clients.matchAll().then(clients => {
          clients.forEach(client => {
            client.postMessage({ type: 'KEEP_ALIVE_PING' });
          });
        });
      }, 20000); // Every 20 seconds
    }
  }
  
  if (event.data?.type === 'KEEP_ALIVE_STOP') {
    if (keepAliveInterval) {
      clearInterval(keepAliveInterval);
      keepAliveInterval = null;
    }
  }
});
