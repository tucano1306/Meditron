'use client'

// Ajustes → «Tu nombre en los ratings»: el nombre con que los otros choferes de
// Larry's ven los ratings que das a los pasajeros. Se pide la primera vez que
// calificas; aquí se cambia, y el nuevo sale también en los de antes.

import { useState } from 'react'
import { Check, Loader2, UserRound } from 'lucide-react'
import { BottomSheet } from '@/components/ui/BottomSheet'
import { MAX_DRIVER_NAME } from '@/lib/passenger-rating'

interface DriverNameSheetProps {
  /** El que tienes (null: todavía no calificaste a nadie) */
  readonly name: string | null
  /** El de tu cuenta, para proponerlo */
  readonly suggestion: string | null
  readonly onClose: () => void
  readonly onSaved: (name: string) => void
}

export function DriverNameSheet({ name, suggestion, onClose, onSaved }: DriverNameSheetProps) {
  const [value, setValue] = useState(name ?? suggestion ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const unchanged = value.trim() === (name ?? '')

  const save = async () => {
    if (saving) return
    const next = value.trim()
    if (!next) {
      setError('Escribe tu nombre')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/driver-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: next }),
      })
      const data = await res.json().catch(() => null)
      if (!data?.success) {
        setError(data?.error || 'No se pudo guardar tu nombre')
        return
      }
      onSaved(data.data.name)
    } catch {
      setError('Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  const footer = (
    <>
      <button type="button" onClick={onClose} disabled={saving} className="flex-1 rounded-xl border border-ink/[0.12] bg-white py-3 text-[14px] font-semibold text-ink-2 touch-manipulation">
        Cancelar
      </button>
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || (unchanged && name !== null)}
        className="flex flex-[2] items-center justify-center gap-1.5 rounded-xl bg-brand-gradient py-3 text-[15px] font-bold text-white shadow-hero disabled:opacity-50 touch-manipulation"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Guardar
      </button>
    </>
  )

  return (
    <BottomSheet title="Tu nombre en los ratings" subtitle="Lo ven los otros choferes de Larry's" onClose={onClose} footer={footer} locked={saving}>
      <div className="space-y-4">
        <p className="text-[13px] text-ink-2">
          Cuando calificas a un pasajero al cerrar un trabajo, los otros choferes de Larry&apos;s ven tu rating con este nombre. No hay que escribirlo cada vez: va solo en todos tus ratings, también en los de antes.
        </p>
        <div className="flex items-center gap-2">
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-ink/[0.05] text-ink-3"><UserRound className="h-5 w-5" /></span>
          <input
            value={value}
            maxLength={MAX_DRIVER_NAME}
            autoComplete="name"
            translate="no"
            aria-label="Tu nombre en los ratings"
            onChange={event => setValue(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') void save() }}
            placeholder="Ej.: Pedro"
            className="min-w-0 flex-1 rounded-xl border border-ink/[0.15] bg-white px-3 py-3 text-[16px] text-ink outline-none focus:border-brand"
          />
        </div>
        <p className="text-[12px] text-ink-3">Solo se comparte el nivel que das (Muy bueno, Bueno, Regular o Malo), este nombre y la fecha. Los ratings de trabajos de otras compañías solo los ves tú.</p>
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
      </div>
    </BottomSheet>
  )
}
