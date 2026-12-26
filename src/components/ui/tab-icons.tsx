'use client'

import { useId } from 'react'

/**
 * Íconos de las pestañas principales (Por Pago y Por Hora): dibujos a color con
 * luz y sombra, para que se vean como objetos y no como trazos. Se pintan dentro
 * de la ficha de `AppTabContent`, que les da el tamaño.
 */

/** Ids de los degradados, únicos en la página aunque el mismo ícono salga dos veces */
function useGradients() {
  const base = useId().replace(/[^\w-]/g, '')
  const id = (name: string) => `${base}-${name}`
  return { id, url: (name: string) => `url(#${id(name)})` }
}

/** Sombra en el piso, la misma luz para todos */
function Floor({ cx = 24, cy = 44.4, rx }: { cx?: number; cy?: number; rx: number }) {
  return <ellipse cx={cx} cy={cy} rx={rx} ry="2" fill="#0F172A" opacity=".13" />
}

/** Trabajos: maletín de cuero */
export function TabBriefcase() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('leather')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#D99A5B" />
          <stop offset="1" stopColor="#8A5226" />
        </linearGradient>
        <linearGradient id={id('lock')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FDE68A" />
          <stop offset="1" stopColor="#C98E17" />
        </linearGradient>
      </defs>
      <Floor cy={43.6} rx={17} />
      <path d="M17.5 15v-3.6A3.9 3.9 0 0 1 21.4 7.5h5.2a3.9 3.9 0 0 1 3.9 3.9V15h-3.2v-3.2a1.1 1.1 0 0 0-1.1-1.1h-4.4a1.1 1.1 0 0 0-1.1 1.1V15z" fill="#5A3215" />
      <rect x="5" y="14" width="38" height="27.5" rx="5.5" fill={url('leather')} />
      <rect x="12" y="14" width="3.2" height="27.5" fill="#6F3D17" opacity=".35" />
      <rect x="32.8" y="14" width="3.2" height="27.5" fill="#6F3D17" opacity=".35" />
      <path d="M5.4 24h37.2" stroke="#5E3313" strokeWidth="1.4" opacity=".5" />
      <path d="M10 15.4h28a4.3 4.3 0 0 1 4.2 3.4c-10 1.6-26.4 1.6-36.4 0A4.3 4.3 0 0 1 10 15.4z" fill="#FFF" opacity=".3" />
      <rect x="20" y="20.6" width="8" height="7.2" rx="1.9" fill={url('lock')} stroke="#9A6A0F" strokeWidth=".8" />
      <rect x="22.4" y="23.3" width="3.2" height="1.7" rx=".85" fill="#7C530A" />
    </svg>
  )
}

/** Cobros: reloj de arena (lo que falta que paguen) */
export function TabHourglass() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('wood')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#BC7B3F" />
          <stop offset="1" stopColor="#76421A" />
        </linearGradient>
        <linearGradient id={id('sand')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FCD34D" />
          <stop offset="1" stopColor="#E0960B" />
        </linearGradient>
        <linearGradient id={id('glass')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#F0F9FF" />
          <stop offset="1" stopColor="#BAE6FD" />
        </linearGradient>
      </defs>
      <Floor rx={14} />
      <rect x="11.2" y="8" width="2.8" height="32" rx="1.4" fill="#8B5328" />
      <rect x="34" y="8" width="2.8" height="32" rx="1.4" fill="#8B5328" />
      <path d="M15.6 10h16.8c0 7.6-5.3 9.7-6.9 14 1.6 4.3 6.9 6.4 6.9 14H15.6c0-7.6 5.3-9.7 6.9-14-1.6-4.3-6.9-6.4-6.9-14z" fill={url('glass')} fillOpacity=".9" stroke="#7DD3FC" strokeWidth="1" />
      <path d="M18.2 14.6h11.6c-1 3.5-4.1 5.5-5.8 8.6-1.7-3.1-4.8-5.1-5.8-8.6z" fill={url('sand')} />
      <path d="M24 23.6v9.6" stroke="#EBA514" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M16.8 38c1.6-4 4.3-5.5 7.2-5.5s5.6 1.5 7.2 5.5z" fill={url('sand')} />
      <path d="M18.1 12.6c.3 3.1 1.8 5 3.3 6.5M18.5 35.6c.5-2.3 1.5-3.9 2.9-5.1" stroke="#FFF" strokeWidth="1.3" strokeLinecap="round" fill="none" opacity=".9" />
      <rect x="8.5" y="5.5" width="31" height="5.2" rx="2.6" fill={url('wood')} />
      <rect x="8.5" y="37.3" width="31" height="5.2" rx="2.6" fill={url('wood')} />
      <path d="M11 6.8h26M11 38.6h26" stroke="#FFF" strokeOpacity=".35" strokeWidth="1" strokeLinecap="round" />
    </svg>
  )
}

/** Resumen: barras en tres dimensiones */
export function TabChart() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('blue')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#60A5FA" />
          <stop offset="1" stopColor="#2563EB" />
        </linearGradient>
        <linearGradient id={id('teal')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#2DD4BF" />
          <stop offset="1" stopColor="#0D9488" />
        </linearGradient>
        <linearGradient id={id('violet')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#A78BFA" />
          <stop offset="1" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <Floor cy={43.6} rx={18} />
      <rect x="4" y="39.2" width="40" height="3" rx="1.5" fill="#CBD5E1" />
      <path d="M8 27h8.5l3-2.4h-8.5z" fill="#BFDBFE" />
      <path d="M16.5 27l3-2.4v14.6l-3 .2z" fill="#1D4ED8" />
      <rect x="8" y="27" width="8.5" height="12.4" fill={url('blue')} />
      <path d="M19.6 18h8.5l3-2.4h-8.5z" fill="#99F6E4" />
      <path d="M28.1 18l3-2.4v23.6l-3 .2z" fill="#0F766E" />
      <rect x="19.6" y="18" width="8.5" height="21.4" fill={url('teal')} />
      <path d="M31.2 9h8.5l3-2.4h-8.5z" fill="#DDD6FE" />
      <path d="M39.7 9l3-2.4v32.6l-3 .2z" fill="#5B21B6" />
      <rect x="31.2" y="9" width="8.5" height="30.4" fill={url('violet')} />
      <path d="M9.4 28.5v9.4M21 19.5v18.4M32.6 10.5v27.4" stroke="#FFF" strokeWidth="1.3" strokeLinecap="round" opacity=".45" />
    </svg>
  )
}

/** Buscar: lupa de vidrio con mango */
export function TabSearch() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id('lens')} cx=".35" cy=".3" r=".85">
          <stop offset="0" stopColor="#F0F9FF" />
          <stop offset=".6" stopColor="#BAE6FD" />
          <stop offset="1" stopColor="#7DD3FC" />
        </radialGradient>
        <linearGradient id={id('rim')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F8FAFC" />
          <stop offset=".5" stopColor="#94A3B8" />
          <stop offset="1" stopColor="#475569" />
        </linearGradient>
        <linearGradient id={id('handle')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#475569" />
          <stop offset="1" stopColor="#0F172A" />
        </linearGradient>
      </defs>
      <Floor cx={26} cy={44} rx={15} />
      <path d="M31.5 31.5l9.5 9.5" stroke={url('handle')} strokeWidth="7" strokeLinecap="round" />
      <path d="M29.6 29.6l3.4 3.4" stroke="#CBD5E1" strokeWidth="5.6" />
      <circle cx="20.5" cy="20.5" r="13.2" fill={url('lens')} stroke={url('rim')} strokeWidth="3.6" />
      <path d="M12.6 18.2a8.8 8.8 0 0 1 6-6.1" stroke="#FFF" strokeWidth="2.3" strokeLinecap="round" fill="none" />
      <circle cx="13.3" cy="22.4" r="1.15" fill="#FFF" opacity=".9" />
    </svg>
  )
}

/** Gasolina: bomba con su manguera y pantalla */
export function TabFuel() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('body')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#F87171" />
          <stop offset=".55" stopColor="#EF4444" />
          <stop offset="1" stopColor="#B91C1C" />
        </linearGradient>
        <linearGradient id={id('screen')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F0F9FF" />
          <stop offset="1" stopColor="#BAE6FD" />
        </linearGradient>
      </defs>
      <Floor cx={22} rx={16} />
      <path d="M28.5 24.5h3a3 3 0 0 1 3 3v8a2.6 2.6 0 0 0 5.2 0V18.6" stroke="#1F2937" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M35.9 10.6l4.8 3.7v5h-3.6v-3.2l-3-2.3z" fill="#374151" />
      <path d="M36.9 11.7l2.7 2.1" stroke="#9CA3AF" strokeWidth=".9" strokeLinecap="round" />
      <rect x="7.5" y="6.5" width="21.5" height="34.5" rx="4.6" fill={url('body')} />
      <path d="M12 7.6h12.5a3.6 3.6 0 0 1 3.5 2.8H8.5A3.6 3.6 0 0 1 12 7.6z" fill="#FFF" opacity=".28" />
      <rect x="11" y="11.2" width="14.5" height="9.8" rx="2.1" fill={url('screen')} stroke="#7F1D1D" strokeOpacity=".3" strokeWidth=".8" />
      <path d="M13.6 14.7h6.2M13.6 17.7h9.2" stroke="#0369A1" strokeWidth="1.4" strokeLinecap="round" opacity=".75" />
      <rect x="11.6" y="25" width="13.4" height="10.4" rx="1.9" fill="#7F1D1D" opacity=".3" />
      <rect x="9.3" y="12" width="1.6" height="26" rx=".8" fill="#FFF" opacity=".32" />
      <rect x="5.5" y="40" width="25.5" height="4.2" rx="1.7" fill="#475569" />
    </svg>
  )
}

/** Gastos: recibo de papel con su total */
export function TabReceipt() {
  const { id, url } = useGradients()
  // Papel con el borde de abajo cortado en dientes
  const paper = 'M12 5h24a2 2 0 0 1 2 2v33l-1.75 2-1.75-2-1.75 2-1.75-2-1.75 2-1.75-2-1.75 2-1.75-2-1.75 2-1.75-2-1.75 2-1.75-2-1.75 2-1.75-2-1.75 2-1.75-2V7a2 2 0 0 1 2-2z'
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('paper')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#ECF0F6" />
        </linearGradient>
        <linearGradient id={id('badge')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F472B6" />
          <stop offset="1" stopColor="#DB2777" />
        </linearGradient>
      </defs>
      <Floor cy={44.6} rx={14} />
      <path d={paper} fill="#64748B" opacity=".35" transform="translate(1.2 1.2)" />
      <path d={paper} fill={url('paper')} stroke="#CBD5E1" strokeWidth=".9" />
      <circle cx="24" cy="13" r="5.2" fill={url('badge')} />
      <path d="M25.9 11.1c-.4-.6-1.1-.9-1.9-.9-1.1 0-1.9.6-1.9 1.4 0 2.1 4 1.2 4 3.5 0 .9-.9 1.6-2.1 1.6-.9 0-1.7-.4-2.1-1.1M24 9.2v8" stroke="#FFF" strokeWidth="1.25" strokeLinecap="round" fill="none" />
      <path d="M15 22.5h11M15 26.5h18M15 30.5h8" stroke="#A8B3C4" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M15 35.2h18" stroke="#DB2777" strokeWidth="2.1" strokeLinecap="round" opacity=".9" />
    </svg>
  )
}

/** Propinas: mano que recibe monedas */
export function TabTips() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('skin')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F7CFAA" />
          <stop offset="1" stopColor="#DB9A6B" />
        </linearGradient>
        <linearGradient id={id('cuff')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#34D399" />
          <stop offset="1" stopColor="#047857" />
        </linearGradient>
        <radialGradient id={id('coin')} cx=".35" cy=".3" r=".8">
          <stop offset="0" stopColor="#FEF3C7" />
          <stop offset=".45" stopColor="#FCD34D" />
          <stop offset="1" stopColor="#D97706" />
        </radialGradient>
      </defs>
      <Floor cx={26} cy={44.6} rx={15} />
      <circle cx="31.5" cy="12.4" r="7.4" fill="#B45309" />
      <circle cx="31.5" cy="11.2" r="7.4" fill={url('coin')} />
      <circle cx="31.5" cy="11.2" r="5.1" fill="none" stroke="#B45309" strokeOpacity=".5" strokeWidth=".9" />
      <path d="M33.1 9.5c-.3-.5-.9-.8-1.6-.8-.9 0-1.6.5-1.6 1.2 0 1.8 3.4 1 3.4 3 0 .8-.8 1.4-1.8 1.4-.8 0-1.5-.3-1.8-.9M31.5 7.8v6.8" stroke="#92400E" strokeWidth="1.1" strokeLinecap="round" fill="none" />
      <circle cx="16.5" cy="15.2" r="5.4" fill="#B45309" />
      <circle cx="16.5" cy="14.2" r="5.4" fill={url('coin')} />
      <circle cx="16.5" cy="14.2" r="3.6" fill="none" stroke="#B45309" strokeOpacity=".5" strokeWidth=".8" />
      <path d="M6 34L17.2 23.2C18 22.4 18.8 22 20 22H26A4 4 0 0 1 26 30H28.9L37.3 21A4 4 0 0 1 42.8 26.8L33.6 35.6C32.2 37.2 30.2 38 28 38H20C18.8 38 17.8 38.4 17.2 39.2L14 42Z" fill={url('skin')} stroke="#B9774A" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M21.5 30H26" stroke="#B9774A" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M19.5 24.2h5.5" stroke="#FFF" strokeOpacity=".45" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M2 38L6 34L14 42L10 46Z" fill={url('cuff')} />
    </svg>
  )
}

/** Hoy: despertador */
export function TabClock() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('body')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#38BDF8" />
          <stop offset="1" stopColor="#0369A1" />
        </linearGradient>
        <radialGradient id={id('face')} cx=".4" cy=".35" r=".75">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#E2E8F0" />
        </radialGradient>
      </defs>
      <Floor cy={44.6} rx={14} />
      <path d="M14.5 38.5l-3 4.5M33.5 38.5l3 4.5" stroke="#075985" strokeWidth="2.8" strokeLinecap="round" />
      <path d="M5.5 16.5A8.5 8.5 0 0 1 16.5 5.5Z" fill={url('body')} />
      <path d="M42.5 16.5A8.5 8.5 0 0 0 31.5 5.5Z" fill={url('body')} />
      <rect x="22.6" y="6.5" width="2.8" height="5" rx="1" fill="#075985" />
      <circle cx="24" cy="26" r="15.6" fill={url('body')} />
      <circle cx="24" cy="26" r="12.2" fill={url('face')} />
      <path d="M24 15.6v2.2M24 34.2v2.2M13.6 26h2.2M32.2 26h2.2" stroke="#475569" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M24 26l-4.6-3.4M24 26l6-4.6" stroke="#1E293B" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M24 26v7.4" stroke="#EF4444" strokeWidth="1.1" strokeLinecap="round" />
      <circle cx="24" cy="26" r="1.7" fill="#1E293B" />
      <path d="M13.8 20.4a11 11 0 0 1 7.7-6.5" stroke="#FFF" strokeWidth="1.7" strokeLinecap="round" fill="none" opacity=".75" />
    </svg>
  )
}

/** Semanas (o quincenas, meses): calendario de escritorio */
export function TabCalendar() {
  const { id, url } = useGradients()
  const days = [
    [10, 22], [17, 22], [24, 22], [31, 22],
    [10, 28.4], [24, 28.4], [31, 28.4],
    [10, 34.8], [17, 34.8], [24, 34.8],
  ]
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('head')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8B7CFF" />
          <stop offset="1" stopColor="#5B3DF5" />
        </linearGradient>
        <linearGradient id={id('page')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#ECF0F6" />
        </linearGradient>
      </defs>
      <Floor cy={44.6} rx={16} />
      <rect x="5.5" y="9" width="37" height="33.5" rx="5" fill={url('page')} stroke="#E2E8F0" strokeWidth=".8" />
      <path d="M10.5 9h27a5 5 0 0 1 5 5v4.6h-37V14a5 5 0 0 1 5-5z" fill={url('head')} />
      <path d="M9 10.4h30" stroke="#FFF" strokeOpacity=".35" strokeWidth="1" strokeLinecap="round" />
      <rect x="13.6" y="5" width="3.4" height="8.4" rx="1.7" fill="#E2E8F0" stroke="#64748B" strokeWidth=".8" />
      <rect x="31" y="5" width="3.4" height="8.4" rx="1.7" fill="#E2E8F0" stroke="#64748B" strokeWidth=".8" />
      {days.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="4" height="3.6" rx="1" fill="#CBD5E1" />)}
      {/* El día de hoy */}
      <rect x="16.4" y="27.8" width="5.2" height="4.8" rx="1.4" fill="#6D5CFF" />
    </svg>
  )
}

/** Agregar: botón redondo con el + */
export function TabPlus() {
  const { id, url } = useGradients()
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id('ball')} cx=".35" cy=".3" r=".85">
          <stop offset="0" stopColor="#6EE7B7" />
          <stop offset=".55" stopColor="#10B981" />
          <stop offset="1" stopColor="#047857" />
        </radialGradient>
      </defs>
      <ellipse cx="24" cy="44" rx="13" ry="2" fill="#0F172A" opacity=".15" />
      <circle cx="24" cy="23" r="17" fill={url('ball')} />
      <path d="M24 15v16M16 23h16" stroke="#065F46" strokeOpacity=".35" strokeWidth="5" strokeLinecap="round" transform="translate(0 1.2)" />
      <path d="M24 15v16M16 23h16" stroke="#FFF" strokeWidth="5" strokeLinecap="round" />
      <ellipse cx="17.5" cy="13" rx="7.5" ry="3.6" fill="#FFF" opacity=".35" transform="rotate(-28 17.5 13)" />
    </svg>
  )
}

/** Calc: calculadora */
export function TabCalculator() {
  const { id, url } = useGradients()
  const keys = [21, 27.4, 33.8].flatMap(y => [12.5, 18.5, 24.5].map(x => [x, y]))
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id('body')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#64748B" />
          <stop offset="1" stopColor="#1E293B" />
        </linearGradient>
        <linearGradient id={id('screen')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ECFDF5" />
          <stop offset="1" stopColor="#A7F3D0" />
        </linearGradient>
      </defs>
      <Floor cy={44.6} rx={13} />
      <rect x="9" y="4" width="30" height="39" rx="5" fill={url('body')} />
      <path d="M13 5.2h22a3.8 3.8 0 0 1 3.4 2.2H9.6A3.8 3.8 0 0 1 13 5.2z" fill="#FFF" opacity=".2" />
      <rect x="12.5" y="8.5" width="23" height="9" rx="2" fill={url('screen')} />
      <path d="M25.5 13h6.5" stroke="#065F46" strokeWidth="2.1" strokeLinecap="round" />
      {keys.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="5" height="4.4" rx="1.2" fill="#E2E8F0" />)}
      <rect x="30.5" y="21" width="5" height="10.8" rx="1.2" fill="#FB923C" />
      <rect x="30.5" y="33.8" width="5" height="4.4" rx="1.2" fill="#34D399" />
    </svg>
  )
}
