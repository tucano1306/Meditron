'use client'

import { gallonsLabel, TANK_LEVELS, tankLevelLabel } from '@/lib/fuel'
import { PAY_ACCENT } from '../payment/shared'
import { labelClass } from '../fare/shared'
import { TankGallonsInput } from './TankGallons'

// Recarga a medias: hasta dónde quedó la aguja después de echar, como en el
// tablero (de E a F, en octavos). Con el tamaño del tanque, la app sabe cuánto
// había y cuánto se gastó desde la vez anterior.

interface TankLevelFieldProps {
  readonly level: number | null
  readonly onChange: (level: number | null) => void
  /** Galones que le caben (null si aún no lo dijo) */
  readonly capacity: number | null
  /** Sin el tamaño guardado: lo que va escribiendo */
  readonly capacityText: string
  readonly onCapacityText: (text: string) => void
  /** Galones que echó (para no dejar la aguja más abajo de eso) */
  readonly gallons: number | null
  /** El tamaño ya está guardado (si no, se pide aquí) */
  readonly capacitySaved: boolean
}

/** ¿Puede quedar ahí la aguja después de echar esos galones? */
export function levelFits(level: number, capacity: number | null, gallons: number | null): boolean {
  return capacity === null || gallons === null || level * capacity >= gallons - 0.05
}

export function TankLevelField({ level, onChange, capacity, capacityText, onCapacityText, gallons, capacitySaved }: TankLevelFieldProps) {
  const anyFits = capacity !== null && TANK_LEVELS.some(l => levelFits(l, capacity, gallons))

  return (
    <div className="space-y-2 rounded-xl bg-[rgba(55,53,47,0.04)] p-3">
      {!capacitySaved && (
        <label className={labelClass}>
          ¿Cuántos galones le caben al tanque?
          <span className="mb-1 block text-[12px] font-normal text-[#787774]">Se pide una vez; con eso la aguja dice cuánto gastaste.</span>
          <TankGallonsInput value={capacityText} onChange={onCapacityText} />
        </label>
      )}

      <div>
        <div className={labelClass}>¿Hasta dónde quedó la aguja después de echar?</div>
        <div className="mt-1.5 flex items-center gap-1" role="radiogroup" aria-label="Aguja de la gasolina">
          <span className="w-4 text-center text-[11px] font-bold text-[#9b9a97]">E</span>
          {TANK_LEVELS.map(value => {
            const fits = capacity !== null && levelFits(value, capacity, gallons)
            const filled = level !== null && value <= level
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={level === value}
                aria-label={`Quedó en ${tankLevelLabel(value)}`}
                disabled={!fits}
                onClick={() => onChange(level === value ? null : value)}
                className={`h-9 flex-1 rounded-md text-[12px] font-semibold tabular-nums transition-colors touch-manipulation disabled:opacity-30 ${filled ? 'text-white' : 'bg-white text-[#787774] ring-1 ring-[rgba(55,53,47,0.12)]'}`}
                style={filled ? { backgroundColor: PAY_ACCENT } : undefined}
              >
                {tankLevelLabel(value)}
              </button>
            )
          })}
          <span className="w-4 text-center text-[11px] font-bold text-[#9b9a97]">F</span>
        </div>
      </div>

      <p className="text-[12px] text-[#787774]">
        {capacity === null && 'Escribe cuántos galones le caben para marcar la aguja. '}
        {capacity !== null && !anyFits && gallons !== null && `Con ${gallonsLabel(gallons)} casi se llena un tanque de ${gallonsLabel(capacity)}: si quedó lleno, marca «Llené el tanque». `}
        {level !== null && capacity !== null
          ? `Quedaron ≈ ${gallonsLabel(Math.round(level * capacity * 10) / 10)} en el tanque: la app calcula lo que gastaste desde la vez anterior.`
          : 'Sin la aguja, esta recarga se suma al próximo tanque lleno.'}
      </p>
    </div>
  )
}
