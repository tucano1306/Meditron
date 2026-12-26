'use client'

import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Briefcase, Car, HardHat, HeartPulse, Laptop, Package, SprayCan, UtensilsCrossed } from 'lucide-react'
import { WORK_PROFILES, workProfileOf, type WorkProfile, type WorkType } from '@/lib/work-profiles'
import { saveWorkType } from '@/hooks/useProfile'
import { BottomSheet } from './ui/BottomSheet'
import { shownColor, withAlpha } from '@/lib/display'

// Elegir a qué se dedica la persona: al registrarse y luego en Configuración.

export const WORK_ICONS: Readonly<Record<WorkType, LucideIcon>> = {
  driver: Car,
  delivery: Package,
  healthcare: HeartPulse,
  food_retail: UtensilsCrossed,
  trades: HardHat,
  cleaning: SprayCan,
  office: Laptop,
  other: Briefcase,
}

interface WorkTypePickerProps {
  readonly value: WorkType | null
  readonly onChange: (value: WorkType) => void
  /** Color del elegido (hex de 6 dígitos) */
  readonly accent?: string
}

export function WorkTypePicker({ value, onChange, accent = '#37352f' }: WorkTypePickerProps) {
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="A qué te dedicas">
      {WORK_PROFILES.map(profile => {
        const Icon = WORK_ICONS[profile.value]
        const active = value === profile.value
        return (
          <button
            key={profile.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(profile.value)}
            className={`flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-all touch-manipulation ${active ? 'border-transparent ring-2' : 'border-ink/[0.14] hover:bg-ink/[0.03]'}`}
            style={active ? { ['--tw-ring-color' as string]: shownColor(accent), backgroundColor: withAlpha(accent, 0.06) } : undefined}
          >
            <span
              className="flex h-9 w-9 items-center justify-center rounded-lg transition-colors"
              style={active ? { backgroundColor: accent, color: '#fff' } : { backgroundColor: withAlpha('#37352f', 0.06), color: shownColor('#37352f') }}
            >
              <Icon className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold leading-tight text-ink">{profile.label}</span>
              <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-ink-2">{profile.examples}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

interface WorkTypeSheetProps {
  readonly current: WorkType | null
  readonly onClose: () => void
  /** Se guardó el tipo de trabajo */
  readonly onSaved: (profile: WorkProfile) => void
}

/** Hoja para elegir o cambiar a qué se dedica (no cambia ningún dato guardado) */
export function WorkTypeSheet({ current, onClose, onSaved }: WorkTypeSheetProps) {
  const [value, setValue] = useState<WorkType | null>(current)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    if (!value) return
    if (value === current) {
      onClose()
      return
    }
    setSaving(true)
    setError(null)
    const failed = await saveWorkType(value)
    setSaving(false)
    if (failed) setError(failed)
    else onSaved(workProfileOf(value)!)
  }

  return (
    <BottomSheet
      title="¿A qué te dedicas?"
      subtitle="La app te muestra lo que sirve para tu trabajo"
      onClose={onClose}
      locked={saving}
      wide
      footer={
        <button
          type="button"
          onClick={save}
          disabled={!value || saving}
          className="flex flex-1 items-center justify-center rounded-xl bg-brand py-3 text-[15px] font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50 touch-manipulation"
        >
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
      }
    >
      <WorkTypePicker value={value} onChange={setValue} />
      <p className="mt-3 text-[12px] leading-relaxed text-ink-2">
        Cambiarlo no borra ni mueve nada: solo ajusta las opciones que ves y los consejos.
      </p>
      {error && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{error}</div>}
    </BottomSheet>
  )
}
