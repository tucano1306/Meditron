/**
 * Íconos de las pestañas principales (Por Pago y Por Hora): dibujos de línea,
 * limpios (estilo «Fintech moderna»). Toman el color de su ficha
 * (`AppTabContent`), que también les da el tamaño.
 */

import type { ReactNode } from 'react'

function Line({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  )
}

/** Trabajos: maletín */
export function TabBriefcase() {
  return (
    <Line>
      <rect x="3" y="7" width="18" height="13" rx="2.5" />
      <path d="M8 7V5.5A2.5 2.5 0 0 1 10.5 3h3A2.5 2.5 0 0 1 16 5.5V7" />
      <path d="M3 13h18" />
    </Line>
  )
}

/** Cobros: reloj de arena (lo que falta que paguen) */
export function TabHourglass() {
  return (
    <Line>
      <path d="M5 22h14M5 2h14" />
      <path d="M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22" />
      <path d="M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4a2 2 0 0 0 .6-1.4V2" />
    </Line>
  )
}

/** Resumen: barras */
export function TabChart() {
  return (
    <Line>
      <path d="M3 3v18h18" />
      <path d="M7.5 16v-5M12 16V8M16.5 16v-3" />
    </Line>
  )
}

/** Buscar: lupa */
export function TabSearch() {
  return (
    <Line>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Line>
  )
}

/** Gasolina: surtidor */
export function TabFuel() {
  return (
    <Line>
      <path d="M3 22h12M4 9h10" />
      <path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18" />
      <path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9.8a2 2 0 0 0-.6-1.4L18 5" />
    </Line>
  )
}

/** Gastos: recibo */
export function TabReceipt() {
  return (
    <Line>
      <path d="M5 2v20l2.3-1.5L9.7 22l2.3-1.5 2.3 1.5 2.4-1.5L19 22V2l-2.3 1.5L14.3 2 12 3.5 9.7 2 7.3 3.5Z" />
      <path d="M9 9h6M9 13h6" />
    </Line>
  )
}

/** Propinas: monedas */
export function TabTips() {
  return (
    <Line>
      <circle cx="9" cy="9" r="6" />
      <path d="M18.1 10.4A6 6 0 1 1 10.3 18" />
      <path d="M8 7h1v4" />
    </Line>
  )
}

/** Hoy (Por Hora): reloj */
export function TabClock() {
  return (
    <Line>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Line>
  )
}

/** Semanas (Por Hora): calendario */
export function TabCalendar() {
  return (
    <Line>
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M8 3v4M16 3v4M3 10h18" />
      <path d="M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01" />
    </Line>
  )
}

/** Agregar (Por Hora): más */
export function TabPlus() {
  return (
    <Line>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v8M8 12h8" />
    </Line>
  )
}

/** Calculadora (Por Hora) */
export function TabCalculator() {
  return (
    <Line>
      <rect x="5" y="2.5" width="14" height="19" rx="2.5" />
      <path d="M8.5 6.5h7" />
      <path d="M8.5 11h.01M12 11h.01M15.5 11h.01M8.5 14.5h.01M12 14.5h.01M15.5 14.5h.01M8.5 18h.01M12 18h.01M15.5 18h.01" />
    </Line>
  )
}
