'use client'

import { useEffect } from 'react'
import { applyTheme, readLang, readTheme, shareLangWithAlerts, subscribePreferences, type Lang } from '@/lib/preferences'

type EnglishLayer = typeof import('@/lib/i18n/dom')

/**
 * Mantiene al día el modo y el idioma de la app: lo que se elija en
 * Configuración y, en «Automático», cuando el teléfono pasa de claro a oscuro.
 * El inglés (la capa y su diccionario) solo se descarga si se eligió English.
 * El idioma también le llega al service worker, para los avisos de trabajos.
 */
export function PreferencesHost() {
  useEffect(() => {
    let wanted = false
    let layer: EnglishLayer | null = null
    let shared: Lang | null = null
    const syncLang = () => {
      const lang = readLang()
      if (lang !== shared) {
        shared = lang
        shareLangWithAlerts(lang)
      }
      const english = lang === 'en'
      if (english === wanted) return
      wanted = english
      if (!english) {
        layer?.stopEnglish()
        return
      }
      import('@/lib/i18n/dom')
        .then(loaded => {
          layer = loaded
          if (wanted) loaded.startEnglish()
        })
        // Sin la capa la app sigue en español, pero se ve
        .catch(() => document.documentElement.classList.remove('i18n-wait'))
    }
    syncLang()
    return subscribePreferences(syncLang)
  }, [])

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const sync = () => applyTheme(readTheme())
    sync()
    media?.addEventListener('change', sync)
    // Lo elegido en Configuración, aquí o en otra pestaña de la app
    const unsubscribe = subscribePreferences(sync)
    return () => {
      media?.removeEventListener('change', sync)
      unsubscribe()
    }
  }, [])
  return null
}
