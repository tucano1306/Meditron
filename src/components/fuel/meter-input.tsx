'use client'

import { useRef, useState, type ReactNode } from 'react'
import { ImageIcon, Loader2 } from 'lucide-react'
import { METER_LIMITS, type MeterReading } from '@/lib/trip-meter'
import { CameraCapture, canUseInPageCamera } from '../fare/CameraCapture'
import { parseAmount, sendImages } from '../fare/shared'
import { FUEL_BUTTON } from './theme'

// Lo que se usa para anotar una lectura del Trip del tablero: la foto (cámara
// de la app o la del teléfono), lo que lee la IA y el formulario para
// revisarlo antes de guardar. Lo usan la tarjeta de Gasolina y el recordatorio.

export type Slot = 'start' | 'end'

export type Draft = { slot: Slot; miles: string; mpg: string; fromPhoto: boolean }

export const SLOT_LABEL: Record<Slot, string> = { start: 'Al empezar', end: 'Al terminar' }

export const milesLabel = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} mi`

export function readingLabel(reading: MeterReading): string {
  return reading.mpg === null ? 'En cero' : `${milesLabel(reading.miles)} · ${reading.mpg} mpg`
}

export const emptyDraft = (slot: Slot): Draft => ({ slot, miles: '', mpg: '', fromPhoto: false })

/** Lo que se manda a guardar de lo escrito, o el error */
export function readingOf(draft: Draft): { ok: true; reading: MeterReading } | { ok: false; error: string } {
  const distance = parseAmount(draft.miles)
  const atStart = draft.slot === 'start'
  if (distance === null || distance < 0 || distance > METER_LIMITS.miles || (distance === 0 && !atStart)) {
    return { ok: false, error: 'Escribe la distancia que marca el Trip' }
  }
  if (distance === 0) return { ok: true, reading: { miles: 0, mpg: null } }
  const mpg = parseAmount(draft.mpg)
  if (mpg === null || mpg < METER_LIMITS.mpgMin || mpg > METER_LIMITS.mpgMax) return { ok: false, error: 'Escribe el promedio (mpg) que marca el Trip' }
  return { ok: true, reading: { miles: distance, mpg } }
}

/** La IA lee la foto: queda lo leído para revisarlo (o vacío, con el error, si no pudo) */
export async function draftFromPhoto(slot: Slot, file: File): Promise<{ draft: Draft; error: string | null }> {
  const result = await sendImages<{ miles: number | null; mpg: number | null }>('/api/fuel/meter/read', 'photo', [file], {})
  if (!result.ok) return { draft: emptyDraft(slot), error: result.error }
  const { miles, mpg } = result.data
  return { draft: { slot, miles: miles === null ? '' : String(miles), mpg: mpg === null ? '' : String(mpg), fromPhoto: true }, error: null }
}

/**
 * Tomar o elegir la foto del tablero: la cámara de la app si se puede (Android
 * cerraba la pestaña con la del teléfono), si no la del teléfono. `elements`
 * va en la página (las entradas escondidas y la cámara).
 */
export function useMeterPhoto(onPhoto: (slot: Slot, file: File) => void): {
  elements: ReactNode
  takePhoto: (slot: Slot) => void
  pickGallery: (slot: Slot) => void
} {
  const [camera, setCamera] = useState<Slot | null>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const galleryInput = useRef<HTMLInputElement>(null)
  const photoSlot = useRef<Slot>('end')

  const onPicked = (input: HTMLInputElement) => {
    const file = input.files?.[0]
    input.value = ''
    if (file) onPhoto(photoSlot.current, file)
  }

  const takePhoto = (slot: Slot) => {
    photoSlot.current = slot
    if (canUseInPageCamera()) setCamera(slot)
    else cameraInput.current?.click()
  }

  const pickGallery = (slot: Slot) => {
    photoSlot.current = slot
    galleryInput.current?.click()
  }

  const elements = (
    <>
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => onPicked(e.currentTarget)} />
      <input ref={galleryInput} type="file" accept="image/*" className="hidden" onChange={e => onPicked(e.currentTarget)} />
      {camera && (
        <CameraCapture
          hint="Que se lean la distancia y el promedio (mpg)"
          onCapture={file => { setCamera(null); onPhoto(camera, file) }}
          onFallback={() => { setCamera(null); cameraInput.current?.click() }}
          onClose={() => setCamera(null)}
        />
      )}
    </>
  )

  return { elements, takePhoto, pickGallery }
}

const fieldClass = 'mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-2.5 py-2 text-ink tabular-nums placeholder:text-ink-4 focus:border-brand focus:outline-none'

interface MeterDraftFormProps {
  readonly draft: Draft
  readonly onChange: (draft: Draft) => void
  /** Guardando esta lectura */
  readonly saving: boolean
  /** Hay otra cosa guardándose */
  readonly disabled: boolean
  readonly onSubmit: () => void
  readonly onCancel: () => void
  readonly onPickGallery: () => void
}

/** Distancia y promedio para revisar (o escribir) antes de guardar */
export function MeterDraftForm({ draft, onChange, saving, disabled, onSubmit, onCancel, onPickGallery }: MeterDraftFormProps) {
  return (
    <div className="mt-1.5 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] font-medium text-ink-2">
          Distancia (mi)
          <input type="text" inputMode="decimal" value={draft.miles} onChange={e => onChange({ ...draft, miles: e.target.value })} placeholder="123.4" className={fieldClass} style={{ fontSize: '16px' }} />
        </label>
        <label className="block text-[11px] font-medium text-ink-2">
          Promedio (mpg)
          <input type="text" inputMode="decimal" value={draft.mpg} onChange={e => onChange({ ...draft, mpg: e.target.value })} placeholder="20.6" disabled={draft.slot === 'start' && parseAmount(draft.miles) === 0} className={`${fieldClass} disabled:bg-ink/[0.04]`} style={{ fontSize: '16px' }} />
        </label>
      </div>
      <p className="text-[11px] text-ink-2">
        {draft.fromPhoto ? 'Leído de la foto: revisa que sea igual al tablero.' : 'Como lo marca el Trip.'}
        {!draft.fromPhoto && (
          <button type="button" onClick={onPickGallery} className="ml-1 inline-flex items-center gap-1 font-semibold text-ink underline-offset-2 hover:underline">
            <ImageIcon className="h-3 w-3" /> Elegir foto
          </button>
        )}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={onSubmit} disabled={disabled} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[13px] font-semibold disabled:opacity-60 touch-manipulation ${FUEL_BUTTON}`}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Guardar
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-[13px] font-semibold text-ink-2 hover:bg-ink/[0.06]">
          Cancelar
        </button>
      </div>
    </div>
  )
}
