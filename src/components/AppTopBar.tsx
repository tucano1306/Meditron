'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ArrowLeft, Clock, DollarSign, Settings } from 'lucide-react'
import { PAY_ACCENT } from './payment/shared'
import { AppUpdateNotice } from './AppUpdateNotice'

// Barra de arriba de la app: el logo (lleva al inicio), el interruptor entre
// Por Hora y Por Pago, y el botón de Configuración.

export type AppMode = 'hourly' | 'payment'

const MODE_STORAGE_KEY = 'meditron_mode'
const HOME = '/mode-select'
interface ModeOption {
  value: AppMode
  label: string
  href: string
  /** Degradado de la píldora y el brillo de su sombra */
  gradient: string
  glow: string
  icon: typeof Clock
}

const MODES: readonly ModeOption[] = [
  {
    value: 'hourly', label: 'Por Hora', href: HOME, icon: Clock,
    gradient: 'linear-gradient(135deg, #5c5850 0%, #37352f 55%, #22211d 100%)', glow: 'rgba(34,33,29,0.45)',
  },
  {
    value: 'payment', label: 'Por Pago', href: '/dashboard/payment', icon: DollarSign,
    gradient: `linear-gradient(135deg, #5aa0f2 0%, ${PAY_ACCENT} 55%, #1d58a8 100%)`, glow: 'rgba(46,117,204,0.55)',
  },
]
/** Lo que tarda la píldora en deslizarse antes de cambiar de pantalla */
const SLIDE_MS = 220

// Configuración vuelve a la pantalla desde la que se abrió (no al historial, que
// puede dar vueltas entre Configuración y Empresa)
const SETTINGS_RETURN_KEY = 'meditron_settings_from'
const RETURN_SCREENS = new Set([HOME, '/dashboard/hourly', '/dashboard/payment'])

/** Enlace a Configuración que recuerda desde qué pantalla se abrió */
function settingsHref(pathname: string | null): string {
  return pathname && RETURN_SCREENS.has(pathname) ? `/settings?from=${encodeURIComponent(pathname)}` : '/settings'
}

function originParam(): string | null {
  const from = new URLSearchParams(globalThis.location?.search ?? '').get('from')
  return from && RETURN_SCREENS.has(from) ? from : null
}

/** Guarda la pantalla de origen al abrir Configuración (sigue valiendo al volver de Empresa) */
export function rememberSettingsOrigin(): void {
  const from = originParam()
  if (!from) return
  try { sessionStorage.setItem(SETTINGS_RETURN_KEY, from) } catch { /* sin almacenamiento */ }
}

/** Pantalla a la que vuelve Configuración: la de origen o, si no se sabe, el inicio */
export function settingsReturnPath(): string {
  const from = originParam()
  if (from) return from
  try {
    const saved = sessionStorage.getItem(SETTINGS_RETURN_KEY)
    if (saved && RETURN_SCREENS.has(saved)) return saved
  } catch { /* sin almacenamiento */ }
  return HOME
}

interface ModeSwitchProps {
  readonly active: AppMode
}

/** Interruptor Por Hora ⇄ Por Pago: la píldora se desliza y cambia de modo */
export function ModeSwitch({ active }: ModeSwitchProps) {
  const router = useRouter()
  const [selected, setSelected] = useState<AppMode>(active)
  const index = MODES.findIndex(m => m.value === selected)

  useEffect(() => {
    for (const mode of MODES) if (mode.value !== active) router.prefetch(mode.href)
  }, [active, router])

  // Mientras se desliza, al tocar el que ya está elegido no pasa nada
  useEffect(() => {
    if (selected === active) return
    const href = MODES.find(m => m.value === selected)!.href
    const id = setTimeout(() => router.push(href), SLIDE_MS)
    return () => clearTimeout(id)
  }, [selected, active, router])

  const choose = (mode: AppMode) => {
    if (mode === selected) return
    try { localStorage.setItem(MODE_STORAGE_KEY, mode) } catch { /* sin almacenamiento */ }
    setSelected(mode)
  }

  return (
    // En teléfonos chicos se encoge para no tocar el logo ni Configuración
    <nav
      aria-label="Modo"
      className="h-11 w-[min(248px,calc(100vw-120px))] rounded-full bg-[rgba(55,53,47,0.06)] p-1 shadow-[inset_0_1px_2px_rgba(15,15,15,0.07)] ring-1 ring-[rgba(55,53,47,0.05)] sm:w-[272px]"
    >
      {/* Sin relleno adentro: la píldora mide exactamente media fila */}
      <div className="relative grid h-full grid-cols-2">
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-1/2 transition-transform duration-500 ease-[cubic-bezier(0.34,1.3,0.64,1)] motion-reduce:transition-none"
          style={{ transform: `translateX(${index * 100}%)` }}
        >
          {/* Un degradado por modo: se cruzan al cambiar */}
          {MODES.map(mode => (
            <span
              key={mode.value}
              className="absolute inset-0 rounded-full transition-opacity duration-300"
              style={{
                backgroundImage: mode.gradient,
                boxShadow: `0 6px 16px -6px ${mode.glow}, inset 0 1px 0 rgba(255,255,255,0.25)`,
                opacity: mode.value === selected ? 1 : 0,
              }}
            />
          ))}
        </span>
        {MODES.map(mode => {
          const Icon = mode.icon
          const on = mode.value === selected
          return (
            <button
              key={mode.value}
              type="button"
              onClick={() => choose(mode.value)}
              aria-current={mode.value === active ? 'page' : undefined}
              className={`relative z-10 flex min-w-0 items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-semibold leading-none tracking-tight transition-[color,transform] duration-300 active:scale-[0.96] touch-manipulation ${on ? 'text-white' : 'text-[#787774] hover:text-[#37352f]'}`}
            >
              <span
                className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full transition-colors duration-300 ${on ? 'bg-white/20' : 'bg-white shadow-sm ring-1 ring-[rgba(55,53,47,0.06)]'}`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={2.4} />
              </span>
              <span className="truncate">{mode.label}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}

interface AppTopBarProps {
  /** Modo de la pantalla; sin modo (como en Configuración) no sale el interruptor */
  readonly mode?: AppMode
  /** Fondo de la barra (el de la pantalla) */
  readonly surface?: 'white' | 'canvas'
  /** Título en el centro en vez del interruptor (pantallas como Configuración) */
  readonly title?: string
  /** Botón para volver, a la izquierda del logo */
  readonly onBack?: () => void
}

export function AppTopBar({ mode, surface = 'canvas', title, onBack }: AppTopBarProps) {
  const pathname = usePathname()
  const background = surface === 'white' ? 'bg-white/85' : 'bg-[#fbfbfa]/85'
  return (
    <header className={`sticky top-0 z-20 border-b border-[rgba(55,53,47,0.07)] ${background} backdrop-blur-md`}>
      {/* Tres columnas: las de los lados miden igual, así el centro queda centrado */}
      <div className="mx-auto grid max-w-3xl grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-2">
        <div className="-ml-1.5 flex items-center gap-0.5 justify-self-start">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Volver"
              title="Volver"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#37352f] transition-colors hover:bg-[rgba(55,53,47,0.08)] touch-manipulation"
            >
              <ArrowLeft className="h-[18px] w-[18px]" />
            </button>
          )}
          <Link
            href={HOME}
            aria-label="Inicio"
            title="Inicio"
            className="flex items-center gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-[rgba(55,53,47,0.08)] touch-manipulation"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#37352f] shadow-sm">
              <Clock className="h-4 w-4 text-white" />
            </span>
            <span className={`text-[15px] font-semibold tracking-tight text-[#37352f] ${title ? 'hidden md:inline' : 'hidden sm:inline'}`}>Meditron</span>
          </Link>
        </div>

        <div className="justify-self-center">
          {mode && <ModeSwitch active={mode} />}
          {title && (
            <h1 className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-[#37352f]">
              {title}
            </h1>
          )}
        </div>

        {title ? (
          // Ocupa el lugar del botón de Configuración
          <span aria-hidden className="h-9 w-9 justify-self-end" />
        ) : (
          <Link
            href={settingsHref(pathname)}
            aria-label="Configuración"
            title="Configuración"
            className="group -mr-1.5 flex h-9 w-9 items-center justify-center justify-self-end rounded-full text-[#787774] transition-colors hover:bg-[rgba(55,53,47,0.08)] hover:text-[#37352f] touch-manipulation"
          >
            <Settings className="h-[18px] w-[18px] transition-transform duration-500 group-hover:rotate-90" />
          </Link>
        )}
      </div>
      <AppUpdateNotice />
    </header>
  )
}
