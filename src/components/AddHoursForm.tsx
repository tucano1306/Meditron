'use client'

import { useState } from 'react'
import { Check, Coffee, Plus, X } from 'lucide-react'
import { breakRuleOf, breakToDeduct, rateFor, ruleFor, type Company } from '@/lib/companies'
import { floridaShiftToUTC, formatCurrency, getFloridaDateString } from '@/lib/utils'
import { breakLabel, formatKeyShort } from '@/lib/report-format'
import { formatHM } from '@/lib/display'
import { TimeField } from './TimeField'
import { DRIVE_NOTE_EXAMPLE, DriveNoteHint } from './DriveNoteHint'
import { guideOf } from '@/lib/pay-guide'
import { HOURLY_VEHICLES } from '@/lib/payment-jobs'

// ── Agregar horas (entrada y salida) ──────────────────────────────────────────

interface AddHoursFormProps {
  readonly company: Company
  readonly onSaved: () => void
  /** Día con el que se abre el formulario (YYYY-MM-DD); por defecto hoy */
  readonly initialDate?: string
  /** Mostrar el formulario abierto desde el inicio */
  readonly startOpen?: boolean
  readonly buttonLabel?: string
  /** Botón principal de la pantalla (cuando la compañía no usa cronómetro) */
  readonly prominent?: boolean
}

export function AddHoursForm({ company, onSaved, initialDate, startOpen = false, buttonLabel = 'Agregar horas (entrada y salida)', prominent = false }: AddHoursFormProps) {
  const [open, setOpen] = useState(startOpen)
  const [date, setDate] = useState(initialDate ?? getFloridaDateString())
  const [start, setStart] = useState('08:00')
  const [end, setEnd] = useState('17:00')
  const [note, setNote] = useState('')
  /** El vehículo del trabajo, si la compañía lo registra: decide la hora si tiene una por vehículo */
  const [vehicle, setVehicle] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedSummary, setSavedSummary] = useState<string | null>(null)

  // Break sin pago de la compañía: se descuenta salvo que se quite en este registro
  const [deductBreak, setDeductBreak] = useState(true)

  const times = floridaShiftToUTC(date, start, end)
  const seconds = times ? Math.floor((times.end.getTime() - times.start.getTime()) / 1000) : 0
  const breakRule = breakRuleOf(company)
  const guide = guideOf(company, date, vehicle || null)
  const hasVehicleRates = company.trackVehicle && (ruleFor(company, date).vehicleRates ?? []).length > 0
  const ruleBreak = breakToDeduct(breakRule, seconds, seconds)
  const breakSeconds = deductBreak ? ruleBreak : 0
  const paidSeconds = Math.max(0, seconds - breakSeconds)

  const handleSave = async () => {
    if (!times) {
      setError('Revisa la fecha y las horas')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startTime: times.start.toISOString(),
          endTime: times.end.toISOString(),
          companyId: company.id,
          observation: note.trim() || null,
          ...(company.trackVehicle && vehicle ? { vehicle } : {}),
          breakMinutes: Math.round(breakSeconds / 60),
        }),
      })
      const data = await res.json()
      if (data.success) {
        setOpen(false)
        setNote('')
        setVehicle('')
        setSavedSummary(`${formatHM(paidSeconds)} guardadas el ${formatKeyShort(date)}${breakSeconds > 0 ? ` (sin ${breakLabel(breakSeconds)} de break)` : ''}`)
        onSaved()
      } else {
        setError(data.error || 'No se pudo guardar')
      }
    } catch {
      setError('Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  if (!open) {
    return (
      <div className="space-y-2">
        {savedSummary && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[13px] font-medium text-emerald-800 animate-fade-in">
            <Check className="h-4 w-4 flex-shrink-0" />
            {savedSummary}
          </div>
        )}
        <button
          type="button"
          data-guide={prominent ? 'hourly-start' : undefined}
          onClick={() => { setError(null); setSavedSummary(null); setOpen(true) }}
          className={prominent
            ? 'w-full flex items-center justify-center gap-2 py-4 rounded-xl bg-brand text-[15px] font-semibold text-white shadow-sm hover:bg-brand-dark active:scale-[0.99] transition-[background-color,transform] touch-manipulation'
            : 'w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-dashed border-brand bg-white text-[14px] font-semibold text-ink hover:bg-ink/[0.04] transition-colors touch-manipulation'}
        >
          <Plus className={prominent ? 'h-5 w-5' : 'h-4 w-4'} />
          {buttonLabel}
        </button>
      </div>
    )
  }

  const inputClass = 'mt-0.5 w-full px-2 py-2 text-[14px] border border-ink/[0.16] rounded-lg bg-white focus:outline-none focus:border-brand'
  return (
    <div className="rounded-xl border border-brand bg-white p-4 shadow-sm space-y-3 animate-fade-in">
      <div className="flex items-center justify-between">
        <span className="text-[14px] font-semibold text-ink">Nuevo registro de horas</span>
        <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" className="p-1 rounded-lg text-ink-2 hover:bg-ink/[0.08]">
          <X className="h-4 w-4" />
        </button>
      </div>
      <label className="block text-[11px] text-ink-2">
        Fecha
        <input type="date" value={date} onChange={e => setDate(e.target.value)} className={inputClass} style={{ fontSize: '16px' }} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <div className="block text-[11px] text-ink-2">
          Entrada
          <TimeField value={start} onChange={setStart} title="Hora de entrada" className={inputClass} />
        </div>
        <div className="block text-[11px] text-ink-2">
          Salida
          <TimeField value={end} onChange={setEnd} title="Hora de salida" className={inputClass} />
        </div>
      </div>
      {company.trackVehicle && (
        <div className="text-[11px] text-ink-2">
          Vehículo
          <div className="mt-0.5 grid grid-cols-3 gap-1.5">
            {HOURLY_VEHICLES.map(option => (
              <button
                type="button"
                key={option.value}
                aria-pressed={vehicle === option.value}
                onClick={() => setVehicle(current => (current === option.value ? '' : option.value))}
                className={'px-2 py-2 rounded-lg text-[13px] truncate touch-manipulation transition-colors ' + (vehicle === option.value ? 'bg-brand-gradient text-white' : 'bg-white text-ink border border-ink/[0.16] hover:bg-ink/[0.06]')}
              >
                {option.label}
              </button>
            ))}
          </div>
          {hasVehicleRates && (
            <span className="mt-1 block text-[12px] text-emerald-800">
              {vehicle ? `La hora con ${HOURLY_VEHICLES.find(v => v.value === vehicle)?.label ?? vehicle}: ` : 'Sin vehículo, la hora general: '}
              <b>{formatCurrency(rateFor(company, date, vehicle || null))}</b>
            </span>
          )}
        </div>
      )}
      <label className="block text-[11px] text-ink-2">
        Nota (opcional)
        <input type="text" value={note} onChange={e => setNote(e.target.value)} placeholder={guide ? DRIVE_NOTE_EXAMPLE : 'Ej: lugar, cliente, carga...'} className={inputClass} style={{ fontSize: '16px' }} />
      </label>
      <DriveNoteHint note={note} guide={guide} />
      {breakRule && (
        <button
          type="button"
          role="switch"
          aria-checked={deductBreak}
          onClick={() => setDeductBreak(!deductBreak)}
          className="flex w-full items-center gap-3 rounded-xl border border-ink/[0.12] px-3 py-2 text-left touch-manipulation"
        >
          <Coffee className="h-4 w-4 flex-shrink-0 text-ink-2" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold text-ink">Descontar break sin pago ({breakRule.minutes} min)</span>
            <span className="block text-[11px] text-ink-2">
              {deductBreak && times && ruleBreak === 0 ? `No aplica: el turno dura menos de ${breakRule.afterHours} h` : 'Como lo descuenta la compañía'}
            </span>
          </span>
          <span className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${deductBreak ? 'bg-brand' : 'bg-ink/[0.2]'}`}>
            <span className={`absolute top-0.5 left-0 h-5 w-5 rounded-full bg-white shadow transition-transform ${deductBreak ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
          </span>
        </button>
      )}
      <div className="space-y-0.5 text-[13px]">
        <div className="flex items-center justify-between">
          <span className="text-ink-2">Total del turno</span>
          <span className="font-semibold text-ink">{times ? formatHM(seconds) : '—'}</span>
        </div>
        {times && breakSeconds > 0 && (
          <div className="flex items-center justify-between">
            <span className="text-ink-2">Se pagan (sin el break)</span>
            <span className="font-semibold text-ink">{formatHM(paidSeconds)}</span>
          </div>
        )}
      </div>
      {error && <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] py-2 px-3 rounded-lg">{error}</div>}
      <button
        type="button"
        onClick={handleSave}
        disabled={saving || !times}
        className="w-full py-3 rounded-xl bg-brand-gradient text-white text-[14px] font-semibold hover:bg-brand-dark disabled:opacity-50 transition-colors touch-manipulation"
      >
        {saving ? 'Guardando...' : 'Guardar horas'}
      </button>
    </div>
  )
}
