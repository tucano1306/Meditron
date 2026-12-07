'use client'

import { formatCurrency } from '@/lib/utils'

// La gasolina sin y con lo que la compañía paga para ella (Fuel Surcharge, TMP
// Fuel), lado a lado. Solo las dos cifras: el usuario pidió quitar los % y la
// explicación de abajo porque confundían.

/** Nombres de las dos cifras (aquí, en cada tanque y en cada trabajo); los eligió el usuario */
export const WITHOUT_FUEL_PAY = 'Sin Fuel Surcharge y TMP Fuel'
export const WITH_FUEL_PAY = 'Con Fuel Surcharge y TMP Fuel'

interface SubsidyCompareProps {
  /** Toda la gasolina */
  readonly cost: number
  /** Gasolina menos lo que pagaron para ella */
  readonly net: number
  readonly estimated?: boolean
}

function Tile({ label, amount, highlight }: { readonly label: string; readonly amount: string; readonly highlight?: boolean }) {
  return (
    <div className={`rounded-lg px-3 py-2 ${highlight ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'bg-[rgba(55,53,47,0.04)]'}`}>
      <div className={`text-[10px] font-semibold uppercase leading-tight tracking-wide ${highlight ? 'text-emerald-800' : 'text-[#787774]'}`}>{label}</div>
      <div className={`text-[16px] font-bold leading-tight tabular-nums ${highlight ? 'text-emerald-900' : 'text-[#37352f]'}`}>{amount}</div>
    </div>
  )
}

export function SubsidyCompare({ cost, net, estimated = false }: SubsidyCompareProps) {
  const approx = estimated ? '≈ ' : ''
  return (
    <div className="grid grid-cols-2 gap-2">
      <Tile label={WITHOUT_FUEL_PAY} amount={`${approx}${formatCurrency(cost)}`} />
      <Tile label={WITH_FUEL_PAY} amount={`${approx}${formatCurrency(net)}`} highlight />
    </div>
  )
}
