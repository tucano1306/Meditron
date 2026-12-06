'use client'

import { Fuel } from 'lucide-react'
import { gallonsLabel } from '@/lib/fuel'
import { basisLabel, type JobFuelResult, type TankFill } from '@/lib/fuel-tanks'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { useFetchData } from '../payment/data'
import { PAY_ACCENT } from '../payment/shared'

// Cuánto se llevó la gasolina de lo que ganaste en un trabajo (de tanque lleno
// a tanque lleno; ver la pestaña Gasolina), restando lo que la compañía te paga
// para la gasolina (Fuel Surcharge, TMP Fuel). Solo para quien maneja.

const day = (fill: TankFill) => formatKeyShort(fill.date)

export function JobFuelCard({ kind, jobId }: { readonly kind: 'payment' | 'hourly'; readonly jobId: string }) {
  const profile = useProfile()
  const drives = !profile || offersDrivingTools(profile.workType)
  const { data } = useFetchData<JobFuelResult>(drives ? `/api/fuel/tanks?kind=${kind}&job=${encodeURIComponent(jobId)}` : null)
  if (!data?.usesVehicle) return null

  const { fuel, cycle, jobs } = data
  if (!fuel) {
    return (
      <div className="flex items-start gap-2.5 rounded-xl border border-[rgba(55,53,47,0.09)] px-4 py-3 text-[12px] text-[#787774]">
        <Fuel className="mt-0.5 h-4 w-4 flex-shrink-0" style={{ color: PAY_ACCENT }} />
        <span>
          {cycle
            ? 'La gasolina de este trabajo se calcula cuando vuelvas a llenar el tanque.'
            : 'Anota en Gasolina cada vez que llenes el tanque y aquí verás cuánto se llevó la gasolina de este trabajo.'}
        </span>
      </div>
    )
  }

  let detail: string
  if (fuel.estimated && cycle && cycle.to === null) detail = `Estimado con el precio del tanque anterior; queda exacto cuando vuelvas a llenar.`
  else if (fuel.estimated) detail = 'Estimado: es de antes del primer tanque lleno que anotaste.'
  else detail = `Tanque del ${day(cycle!.from)} al ${day(cycle!.to!)}: ${formatCurrency(cycle!.cost)} entre ${jobs} ${jobs === 1 ? 'trabajo' : 'trabajos'}, ${basisLabel(fuel.basis)}.`
  const approx = fuel.estimated ? '≈ ' : ''
  const payer = fuel.job.companyName ?? 'La compañía'

  return (
    <div className="rounded-xl border border-[rgba(55,53,47,0.09)] px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#37352f]">
          <Fuel className="h-4 w-4" style={{ color: PAY_ACCENT }} /> {fuel.fuelBack > 0 ? 'Gasto real de gasolina' : 'Gasolina'}
          {fuel.estimated && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">ESTIMADO</span>}
        </span>
        <span className="text-[17px] font-bold tabular-nums text-[#37352f]">{approx}{formatCurrency(fuel.net)}</span>
      </div>
      <div className="mt-0.5 text-[12px] tabular-nums text-[#787774]">
        {fuel.share === null ? 'Este trabajo no tiene ganancia anotada' : <><b className={fuel.share > 30 ? 'text-red-600' : 'text-[#37352f]'}>{fuel.share}%</b> de lo que ganaste</>}
        {fuel.gallons !== null && ` · ${gallonsLabel(fuel.gallons)}`}
      </div>
      {/* Lo que la compañía paga para la gasolina: se resta del gasto, no cuenta como ganancia */}
      {fuel.fuelBack > 0 && (
        <div className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-[12px] tabular-nums text-emerald-900">
          Gasolina {approx}{formatCurrency(fuel.cost)} − {payer} te paga {formatCurrency(fuel.job.fuelBack)} para gasolina (Fuel Surcharge y TMP Fuel)
          {fuel.job.fuelBack > fuel.fuelBack && <span className="block text-emerald-800/80">Cubre toda la gasolina del trabajo; lo que sobra cuenta como ganancia.</span>}
        </div>
      )}
      <p className="mt-1 text-[11px] text-[#9b9a97]">{detail}</p>
    </div>
  )
}
