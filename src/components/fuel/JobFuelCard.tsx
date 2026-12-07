'use client'

import { Fuel } from 'lucide-react'
import { gallonsLabel, tipsParam } from '@/lib/fuel'
import { basisLabel, type JobFuel, type JobFuelResult, type TankFill } from '@/lib/fuel-tanks'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { useTipsView } from '@/hooks/useTipsView'
import { useFetchData } from '../payment/data'
import { PAY_ACCENT } from '../payment/shared'
import { SubsidyCompare } from './SubsidyCompare'

// Cuánto se llevó la gasolina de lo que ganaste en un trabajo (de tanque lleno
// a tanque lleno; ver la pestaña Gasolina), restando lo que la compañía te paga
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

export function JobFuelCard({ kind, jobId }: { readonly kind: 'payment' | 'hourly'; readonly jobId: string }) {
  return <JobFuelView data={useJobFuel(kind, jobId)} />
}

export function JobFuelView({ data }: { readonly data: JobFuelResult | null }) {
  if (!data?.usesVehicle) return null

  const { fuel, cycle, jobs } = data
  if (!fuel) {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-[rgba(55,53,47,0.09)] px-4 py-3 text-[12px] text-[#787774]">
        <Fuel className="mt-0.5 h-4 w-4 flex-shrink-0" style={{ color: PAY_ACCENT }} />
        <span>
          {cycle
            ? 'La gasolina de este trabajo se calcula cuando llenes el tanque o marques la aguja al echar.'
            : 'Anota en Gasolina cada vez que eches gasolina y aquí verás cuánto se llevó la gasolina de este trabajo.'}
        </span>
      </div>
    )
  }

  let detail: string
  if (fuel.estimated && cycle && cycle.to === null && cycle.endedAt !== null) detail = `Estimado con lo que gastó el tanque anterior${cycle.vehicle?.name ? ` del ${cycle.vehicle.name}` : ''}: no se volvió a llenar antes de cambiar de vehículo.`
  else if (fuel.estimated && cycle && cycle.to === null) detail = 'Estimado con lo que gastó el tanque anterior; se calcula cuando llenes el tanque o marques la aguja.'
  else if (fuel.estimated) detail = 'Estimado: es de antes del primer llenado que anotaste.'
  else detail = `Tanque del ${day(cycle!.from)} al ${day(cycle!.to!)}: ${fuel.gauge ? '≈ ' : ''}${formatCurrency(cycle!.cost)} entre ${jobs} ${jobs === 1 ? 'trabajo' : 'trabajos'}, ${basisLabel(fuel.basis)}.${fuel.gauge ? ' Medido con la aguja: es aproximado.' : ''}`
  const approx = fuel.estimated || fuel.gauge ? '≈ ' : ''
  // Con lo que la compañía paga para gasolina: sin y con ese subsidio, lado a lado
  const subsidized = fuel.fuelBack > 0

  return (
    <div className="rounded-xl border border-[rgba(55,53,47,0.09)] px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#37352f]">
          <Fuel className="h-4 w-4" style={{ color: PAY_ACCENT }} /> Gasolina
          {fuel.estimated && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">ESTIMADO</span>}
        </span>
        {subsidized ? (
          fuel.gallons !== null && <span className="text-[12px] tabular-nums text-[#787774]">{gallonsLabel(fuel.gallons)}</span>
        ) : (
          <span className="text-[17px] font-bold tabular-nums text-[#37352f]">{approx}{formatCurrency(fuel.net)}</span>
        )}
      </div>
      {subsidized ? (
        <div className="mt-2">
          <SubsidyCompare cost={fuel.cost} net={fuel.net} estimated={fuel.estimated || fuel.gauge} />
        </div>
      ) : (
        <div className="mt-0.5 text-[12px] tabular-nums text-[#787774]">
          {fuel.share === null ? 'Este trabajo no tiene ganancia anotada' : <><b className={fuel.share > 30 ? 'text-red-600' : 'text-[#37352f]'}>{fuel.share}%</b> de lo que ganaste</>}
          {fuel.gallons !== null && ` · ${gallonsLabel(fuel.gallons)}`}
        </div>
      )}
      <p className="mt-1 text-[11px] text-[#9b9a97]">{detail}</p>
    </div>
  )
}

/**
 * Lo que queda de lo ganado (`earned`, como se ve arriba) después de la gasolina
 * del trabajo. Lo que la compañía paga para gasolina ya viene en lo ganado, así
 * que se resta la gasolina entera: es lo mismo que lo ganado sin ese pago menos
 * el gasto real.
 */
export function JobFuelLeft({ data, earned }: { readonly data: JobFuelResult | null; readonly earned: number }) {
  const fuel: JobFuel | null = data?.usesVehicle ? data.fuel : null
  if (!fuel) return null
  const approx = fuel.estimated || fuel.gauge ? '≈ ' : ''
  const left =Math.round((earned - fuel.cost) * 100) / 100
  const payer = fuel.job.companyName ?? 'La compañía'

  let back = ''
  if (fuel.job.fuelBack > fuel.fuelBack) back = ` ${payer} te paga toda esa gasolina en el pago (Fuel Surcharge y TMP Fuel).`
  else if (fuel.fuelBack > 0) back = ` De esa gasolina, ${payer} te paga ${formatCurrency(fuel.fuelBack)} en el pago (Fuel Surcharge y TMP Fuel): te cuesta ${approx}${formatCurrency(fuel.net)}.`

  return (
    <div className="mt-3 border-t border-[rgba(55,53,47,0.08)] pt-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#37352f]">
          <Fuel className="h-3.5 w-3.5 self-center" style={{ color: PAY_ACCENT }} /> Te queda después de gasolina
        </span>
        <span className={`text-[18px] font-bold tabular-nums ${left < 0 ? 'text-red-600' : 'text-[#37352f]'}`}>{approx}{formatCurrency(left)}</span>
      </div>
      <p className="mt-0.5 text-[11px] text-[#787774] tabular-nums">
        {formatCurrency(earned)} − {approx}{formatCurrency(fuel.cost)} de gasolina.{back}
      </p>
    </div>
  )
}
