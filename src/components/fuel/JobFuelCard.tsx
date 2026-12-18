'use client'

import { Fragment, useEffect, useRef, useState, type RefObject } from 'react'
import { Fuel } from 'lucide-react'
import { gallonsLabel, tipsParam } from '@/lib/fuel'
import { basisLabel, type JobFuel, type JobFuelResult, type TankFill } from '@/lib/fuel-tanks'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { useTipsView } from '@/hooks/useTipsView'
import { useFetchData } from '../payment/data'
import { FuelRace, raceDriveMs } from './FuelRace'
import { FUEL_BADGE, FUEL_ICON } from './theme'

// Lo que le queda al chofer de un trabajo después de la gasolina (de tanque
// lleno a tanque lleno; ver la pestaña Gasolina), con lo que la compañía paga
// para la gasolina (Fuel Surcharge, TMP Fuel). Solo para quien maneja.

const day = (fill: TankFill) => formatKeyShort(fill.date)

/**
 * La gasolina de un trabajo terminado. `version` cambia cuando cambia el pago
 * del trabajo (p. ej. la tarifa), para volver a pedirla.
 */
export function useJobFuel(kind: 'payment' | 'hourly', jobId: string, version = ''): JobFuelResult | null {
  const profile = useProfile()
  // Lo ganado sigue la vista "Con / Sin propina cash"
  const withTips = useTipsView() === 'with'
  const drives = !profile || offersDrivingTools(profile.workType)
  const url = drives
    ? `/api/fuel/tanks?kind=${kind}&job=${encodeURIComponent(jobId)}&${tipsParam(withTips)}${version ? `&v=${encodeURIComponent(version)}` : ''}`
    : null
  return useFetchData<JobFuelResult>(url).data
}

/** `version` cambia cuando cambia el pago o la propina del trabajo, para volver a pedirla */
export function JobFuelCard({ kind, jobId, version }: { readonly kind: 'payment' | 'hourly'; readonly jobId: string; readonly version?: string }) {
  return <JobFuelView data={useJobFuel(kind, jobId, version)} />
}

/** De dónde sale la gasolina del trabajo (qué tanque y cómo se repartió) */
function fuelDetail(fuel: JobFuel, data: Extract<JobFuelResult, { usesVehicle: true }>): string {
  const { cycle, jobs } = data
  if (fuel.estimated && cycle && cycle.to === null && cycle.endedAt !== null) return `Estimado con lo que gastó el tanque anterior${cycle.vehicle?.name ? ` del ${cycle.vehicle.name}` : ''}: no se volvió a llenar antes de cambiar de vehículo.`
  if (fuel.estimated && cycle && cycle.to === null) return 'Estimado con lo que gastó el tanque anterior; se calcula cuando llenes el tanque o marques la aguja.'
  if (fuel.estimated) return 'Estimado: es de antes del primer llenado que anotaste.'
  return `Tanque del ${day(cycle!.from)} al ${day(cycle!.to!)}: ${fuel.gauge ? '≈ ' : ''}${formatCurrency(cycle!.cost)} entre ${jobs} ${jobs === 1 ? 'trabajo' : 'trabajos'}, ${basisLabel(fuel.basis)}.${fuel.gauge ? ' Medido con la aguja: es aproximado.' : ''}`
}

const cents = (n: number) => Math.round(n * 100) / 100

/** Una fila del desglose: lo que es a la izquierda y el monto a la derecha */
function Row({ label, amount, strong = false, tone = 'text-ink' }: {
  readonly label: string
  readonly amount: string
  readonly strong?: boolean
  readonly tone?: string
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px] tabular-nums">
      <span className={`min-w-0 truncate text-ink ${strong ? 'font-semibold' : ''}`}>{label}</span>
      <span className={`flex-shrink-0 ${strong ? 'font-bold' : 'font-medium'} ${tone}`}>{amount}</span>
    </div>
  )
}

/** Cada cuánto se enciende la siguiente palabra del karaoke */
const KARAOKE_WORD_MS = 90
/** Espera antes de la primera palabra, cuando la sección ya se ve */
const KARAOKE_START_MS = 250

const wordsOf = (text: string) => text.split(' ')

/**
 * Cuándo empieza cada parte del karaoke: una detrás de la otra. Un texto se
 * enciende palabra por palabra; un número es una pausa de esos ms (mientras
 * corre el carrito). Las partes en null no salen y no cuentan.
 */
function karaokeSchedule<K extends string>(parts: readonly (readonly [K, string | number | null])[]): Partial<Record<K, number>> {
  const starts: Partial<Record<K, number>> = {}
  let at = KARAOKE_START_MS
  for (const [key, part] of parts) {
    if (part === null) continue
    starts[key] = at
    at += typeof part === 'number' ? part : wordsOf(part).length * KARAOKE_WORD_MS
  }
  return starts
}

/** Texto que se enciende palabra por palabra desde `start` (ms) */
function Karaoke({ text, start = 0 }: { readonly text: string; readonly start?: number }) {
  return wordsOf(text).map((word, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className="animate-karaoke" style={{ animationDelay: `${start + i * KARAOKE_WORD_MS}ms` }}>{word}</span>
    </Fragment>
  ))
}

/** true desde que el elemento se ve en la pantalla (para empezar la animación ahí) */
function useSeen<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  // Sin IntersectionObserver (teléfonos muy viejos) se ve de una vez
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (seen || !el) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setSeen(true)
    }, { threshold: 0.35 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [seen])
  return [ref, seen]
}

/** Un color de la barra con lo que es y cuánto, encendiéndose desde `start` */
function Legend({ dot, label, amount, start = 0, amountStart = 0 }: {
  readonly dot: string
  readonly label: string
  readonly amount: string
  readonly start?: number
  readonly amountStart?: number
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="inline-flex min-w-0 items-center gap-2">
        <span className={`animate-karaoke h-2.5 w-2.5 flex-shrink-0 self-center rounded-full ${dot}`} style={{ animationDelay: `${start}ms` }} />
        <span className="min-w-0"><Karaoke text={label} start={start} /></span>
      </span>
      <span className="flex-shrink-0 font-bold"><Karaoke text={amount} start={amountStart} /></span>
    </div>
  )
}

/**
 * Quién pagó la gasolina del viaje: el Fuel Surcharge que viene dentro del
 * pago y, si no alcanzó, la ganancia del chofer (un gasto, no una pérdida).
 * Si sobró, lo que sobró se queda con él. Al verse, un carrito corre hasta
 * donde le alcanzó el Fuel Surcharge (la meta si lo pagó todo) y lo demás se
 * va leyendo como un karaoke, palabra por palabra.
 */
function FuelPaidBy({ cost, covered, fuelPay, pay, approx }: {
  readonly cost: number
  /** Lo que cubrió el Fuel Surcharge de la gasolina */
  readonly covered: number
  /** El Fuel Surcharge que viene en el pago */
  readonly fuelPay: number
  readonly pay: number
  readonly approx: string
}) {
  const [ref, seen] = useSeen<HTMLDivElement>()
  const mine = cents(cost - covered)
  const surplus = cents(fuelPay - covered)
  const arrives = mine <= 0
  const share = arrives ? 100 : Math.min(100, (covered / cost) * 100)
  const reach = Math.floor(share)

  const text = {
    title: '¿Quién pagó la gasolina?',
    cost: `${approx}${formatCurrency(cost)}`,
    goal: arrives
      ? '¡Llegó a la meta! El Fuel Surcharge pagó toda la gasolina.'
      : `El Fuel Surcharge alcanzó para ${reach > 0 ? `el ${reach}%` : 'menos del 1%'} del camino.`,
    surcharge: 'El Fuel Surcharge de tu pago',
    covered: formatCurrency(covered),
    mine: mine > 0 ? 'Salió de tu ganancia' : null,
    mineAmount: mine > 0 ? `${approx}${formatCurrency(mine)}` : null,
    surplus: surplus > 0 ? `Te sobraron ${formatCurrency(surplus)} del Fuel Surcharge: son tuyos.` : null,
    note: pay > 0 ? `El Fuel Surcharge (${formatCurrency(fuelPay)}) ya viene dentro del pago de ${formatCurrency(pay)}: no es dinero aparte.` : null,
  }
  const at = karaokeSchedule([
    ['title', text.title], ['cost', text.cost], ['race', raceDriveMs(share)], ['goal', text.goal],
    ['surcharge', text.surcharge], ['covered', text.covered],
    ['mine', text.mine], ['mineAmount', text.mineAmount], ['surplus', text.surplus], ['note', text.note],
  ])

  return (
    <div ref={ref} className={`mt-3 rounded-xl bg-ink/[0.03] px-3.5 py-3 text-[14px] text-ink tabular-nums ${seen ? '' : 'karaoke-wait'}`}>
      <div className="flex items-baseline justify-between gap-3 text-[15px] font-bold">
        <span><Karaoke text={text.title} start={at.title} /></span>
        <span className="flex-shrink-0"><Karaoke text={text.cost} start={at.cost} /></span>
      </div>
      <FuelRace share={share} arrives={arrives} start={at.race ?? KARAOKE_START_MS} />
      <p className={`mt-2 text-[13px] font-semibold leading-snug ${arrives ? 'text-emerald-700' : 'text-amber-700'}`}>
        <Karaoke text={text.goal} start={at.goal} />
      </p>
      <div className="mt-2 space-y-1.5 font-medium">
        <Legend dot="bg-brand" label={text.surcharge} amount={text.covered} start={at.surcharge} amountStart={at.covered} />
        {text.mine && text.mineAmount && (
          <Legend dot="bg-ink/[0.35]" label={text.mine} amount={text.mineAmount} start={at.mine} amountStart={at.mineAmount} />
        )}
      </div>
      {text.surplus && <p className="mt-2 font-semibold text-emerald-700"><Karaoke text={text.surplus} start={at.surplus} /></p>}
      {text.note && <p className="mt-2 text-[13px] leading-snug"><Karaoke text={text.note} start={at.note} /></p>}
    </div>
  )
}

/**
 * El trabajo con su gasolina, como una cuenta: el pago (+ la propina cash)
 * − la gasolina del viaje = lo que te queda. Abajo, quién pagó esa gasolina:
 * el Fuel Surcharge (TMP Fuel) que ya viene dentro del pago y, si no alcanzó,
 * la ganancia del chofer. `showLeft` en false (el pago del día va en otro
 * registro) muestra solo la gasolina.
 */
export function JobFuelView({ data, showLeft = true }: { readonly data: JobFuelResult | null; readonly showLeft?: boolean }) {
  if (!data?.usesVehicle) return null

  const { fuel, cycle } = data
  if (!fuel) {
    return (
      <div className="flex items-start gap-2.5 rounded-2xl border border-ink/[0.06] bg-white px-4 py-3 text-[12px] text-ink-2 shadow-sm">
        <Fuel className={`mt-0.5 h-4 w-4 flex-shrink-0 ${FUEL_ICON}`} />
        <span>
          {cycle
            ? 'La gasolina de este trabajo se calcula cuando llenes el tanque o marques la aguja al echar.'
            : 'Anota en Gasolina cada vez que eches gasolina y aquí verás cuánto se llevó la gasolina de este trabajo.'}
        </span>
      </div>
    )
  }

  const approx = fuel.estimated || fuel.gauge ? '≈ ' : ''
  const payer = fuel.job.companyName ?? 'la compañía'
  const tip = fuel.job.tip
  const pay = cents(fuel.job.earned - tip)
  // Lo que viene para gasolina dentro del pago
  const fuelPay = fuel.job.fuelBack
  const left = cents(pay - fuel.cost + tip)

  return (
    <div className="rounded-2xl border border-ink/[0.06] bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink">
          <span className={`h-8 w-8 ${FUEL_BADGE}`}><Fuel className="h-4 w-4" /></span>
          {showLeft ? 'Lo que te queda' : 'Gasolina'}
          {fuel.estimated && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">ESTIMADO</span>}
        </span>
        {fuel.gallons !== null && <span className="text-[12px] tabular-nums text-ink-2">{gallonsLabel(fuel.gallons)}</span>}
      </div>

      {/* La cuenta: pago (+ propina cash) − gasolina = lo que te queda */}
      <div className="space-y-1.5">
        {showLeft && <Row label={`Pago de ${payer}`} amount={formatCurrency(pay)} strong />}
        {showLeft && tip > 0 && <Row label="Propina cash" amount={`+${formatCurrency(tip)}`} tone="text-emerald-600" />}
        <Row label="Gasolina de este viaje" amount={`${approx}${showLeft ? '−' : ''}${formatCurrency(fuel.cost)}`} strong={!showLeft} />
      </div>

      {showLeft && (
        <div className={`mt-2.5 flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 ${left < 0 ? 'bg-red-50' : 'bg-emerald-50'}`}>
          <span className="text-[13px] font-semibold text-ink">Te queda después de gasolina</span>
          <span className={`flex-shrink-0 text-[20px] font-extrabold tabular-nums ${left < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{approx}{formatCurrency(left)}</span>
        </div>
      )}

      {fuelPay > 0 && <FuelPaidBy cost={fuel.cost} covered={fuel.fuelBack} fuelPay={fuelPay} pay={pay} approx={approx} />}
      <p className="mt-2 text-[11px] text-ink-3">{fuelDetail(fuel, data)}</p>
    </div>
  )
}
