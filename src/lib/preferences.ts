// Las preferencias de este teléfono: el modo (claro, oscuro o el del teléfono)
// y el idioma (español o inglés). Se guardan en el teléfono; el script de
// PREFERENCES_SCRIPT las aplica antes de que se pinte la app, para que no
// parpadee en el modo o el idioma equivocado.

export type ThemeChoice = 'light' | 'dark' | 'auto'
export type Lang = 'es' | 'en'

export const THEME_KEY = 'meditron-theme'
export const LANG_KEY = 'meditron-lang'

/** El color de la barra del teléfono en cada modo (el fondo de la app) */
export const THEME_COLORS = { light: '#f4f5fb', dark: '#0e0f17' } as const

/** Avisa a las pantallas abiertas que cambió una preferencia */
export const PREFS_EVENT = 'meditron-prefs'

/**
 * Corre en <head> antes de pintar: pone la clase .dark y el idioma en <html>.
 * En inglés esconde la app (no la presentación) hasta que esté traducida; si
 * algo fallara, el CSS la muestra igual a los pocos segundos.
 */
export const PREFERENCES_SCRIPT = `(function(){try{var d=document.documentElement,t=localStorage.getItem('${THEME_KEY}'),l=localStorage.getItem('${LANG_KEY}');var k=t==='dark'||(t==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);if(k)d.classList.add('dark');if(l==='en'){d.lang='en';d.classList.add('i18n-wait')}var c=k?'${THEME_COLORS.dark}':'${THEME_COLORS.light}',s=function(){var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',c)};s();document.addEventListener('DOMContentLoaded',s)}catch(e){}})()`

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function readTheme(): ThemeChoice {
  const value = storage()?.getItem(THEME_KEY)
  return value === 'dark' || value === 'auto' ? value : 'light'
}

export function readLang(): Lang {
  return storage()?.getItem(LANG_KEY) === 'en' ? 'en' : 'es'
}

const systemDark = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true

/** Si ahora se ve oscuro: elegido, o «Automático» con el teléfono en oscuro */
export function isDark(choice: ThemeChoice = readTheme()): boolean {
  return choice === 'dark' || (choice === 'auto' && systemDark())
}

/** Pone o quita el modo oscuro en la página y el color de la barra del teléfono */
export function applyTheme(choice: ThemeChoice = readTheme()): void {
  if (typeof document === 'undefined') return
  const dark = isDark(choice)
  document.documentElement.classList.toggle('dark', dark)
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
  }
  meta.content = dark ? THEME_COLORS.dark : THEME_COLORS.light
}

export function saveTheme(choice: ThemeChoice): void {
  storage()?.setItem(THEME_KEY, choice)
  applyTheme(choice)
  window.dispatchEvent(new CustomEvent(PREFS_EVENT))
}

// Donde el service worker lee el idioma de los avisos (public/sw.js)
const PREFS_CACHE = 'meditron-prefs'
const LANG_URL = '/prefs/lang'

/** Deja el idioma donde lo lee el service worker: así los avisos llegan en ese idioma con la app cerrada */
export function shareLangWithAlerts(lang: Lang): void {
  if (typeof caches === 'undefined') return
  caches.open(PREFS_CACHE)
    .then(cache => cache.put(LANG_URL, new Response(lang, { headers: { 'Content-Type': 'text/plain' } })))
    .catch(() => {})
}

export function saveLang(lang: Lang): void {
  storage()?.setItem(LANG_KEY, lang)
  window.dispatchEvent(new CustomEvent(PREFS_EVENT))
}

/** Avisa cuando cambia una preferencia, aquí o en otra pestaña de la app (para useSyncExternalStore) */
export function subscribePreferences(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key.startsWith('meditron-')) onChange() }
  window.addEventListener(PREFS_EVENT, onChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(PREFS_EVENT, onChange)
    window.removeEventListener('storage', onStorage)
  }
}
