'use client'

import { useState } from 'react'
import { Car, ChevronRight } from 'lucide-react'
import { gallonsLabel, type TankInfo } from '@/lib/fuel'
import { PAY_ACCENT } from '../payment/shared'
import { VehiclesSheet } from '../VehiclesSheet'
import { TankOverflow } from './TankGallons'

// El vehículo en uso en Gasolina por trabajo: se pide registrarlo si falta el
// tanque, y se toca para ver los vehículos, corregirlo o cambiar de vehículo.

export function VehicleRow({ info, onSaved }: { readonly info: TankInfo; readonly onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const registered = info.gallons !== null

  return (
    <div className="space-y-1">
      {registered ? (
        <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-2 rounded-lg py-1 text-left text-[12px] text-[#787774] touch-manipulation hover:bg-[rgba(55,53,47,0.03)]">
          <Car className="h-4 w-4 flex-shrink-0" style={{ color: PAY_ACCENT }} />
          <span className="min-w-0 flex-1 truncate">
            <b className="font-semibold text-[#37352f]">{info.vehicle ?? 'Tu vehículo'}</b> · le caben {gallonsLabel(info.gallons!)}
            {!info.vehicle && ' · agrega marca y modelo'}
            {info.vehicles > 1 && ' · cambiar'}
          </span>
          <ChevronRight className="h-4 w-4 flex-shrink-0 text-[#9b9a97]" />
        </button>
      ) : (
        <div className="space-y-2 rounded-xl bg-[rgba(55,53,47,0.04)] p-3">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#37352f]">
            <Car className="h-4 w-4" style={{ color: PAY_ACCENT }} /> Registra tu vehículo
          </div>
          <p className="text-[12px] text-[#787774]">
            Marca, modelo y cuántos galones le caben al tanque. Con eso, cuando no lo llenes, la aguja dice cuánto gastaste.
          </p>
          <button type="button" onClick={() => setOpen(true)} className="w-full rounded-lg py-2 text-[13px] font-semibold text-white touch-manipulation" style={{ backgroundColor: PAY_ACCENT }}>
            {info.vehicles > 0 ? 'Completar vehículo' : 'Registrar vehículo'}
          </button>
        </div>
      )}
      <TankOverflow capacity={info.gallons} gallons={info.largestFill} />
      {open && <VehiclesSheet onClose={() => setOpen(false)} onChanged={onSaved} />}
    </div>
  )
}
