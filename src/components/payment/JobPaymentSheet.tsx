'use client'

import { useRef, useState } from 'react'
import { Camera, Check, Loader2, Trash2 } from 'lucide-react'
import { JOB_PAYMENT_LIMITS, owedOf, paymentDifference, payUnits, type CoveredJob, type JobPayment } from '@/lib/job-payments'
import { countLabel } from '@/lib/pay-companies'
import { PAYMENT_METHODS, type PaymentMethod } from '@/lib/payment-jobs'
import { formatKeyShort } from '@/lib/report-format'
import { changedParts, savedMessage, type ChangeField } from '@/lib/auto-save'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { ErrorBox, ghostButton, inputClass, labelClass, parseAmount, PhotoPicker, primaryButton, sendJson } from '../fare/shared'
import { SHEET_PHOTO_SIDE } from '../payroll/sheet-photos'
import { AutoSaveBar } from '../ui/AutoSaveBar'
import { BottomSheet } from '../ui/BottomSheet'
import { MAX_PAYMENT_PHOTOS, uploadProofs, type ProofPhoto } from './pay-proofs'
import { ProofPhotos } from './ProofPhotos'
import { METHOD_ICONS } from './shared'

// Anotar lo que pagó una compañía (o corregirlo): cuánto, qué día, cómo, con
// qué número, qué días o trabajos cubre y la foto del reporte de pago o del
// depósito. Regla de seguridad: sin la foto no se guarda; con ella, los que
// cubre quedan cobrados. Corregirlo se guarda al cerrar; una foto que se
// agrega al corregirlo se guarda en el momento.

interface JobPaymentSheetProps {
  /** `id`: la compañía del pago (sus fotos son solo suyas) */
  readonly company: { readonly id: string | null; readonly name: string; readonly perDay: boolean }
  /** null: uno nuevo */
  readonly editing: JobPayment | null
  /** Trabajos por cobrar de la compañía */
  readonly pending: readonly CoveredJob[]
  /** Los que vienen marcados al anotar uno nuevo */
  readonly preselected?: readonly string[]
  /** Cómo suele pagar */
  readonly defaultMethod?: PaymentMethod | null
  readonly onClose: () => void
  /** Se guardó; `undo` quita el pago recién anotado */
  readonly onSaved: (message: string, undo?: () => Promise<void>) => void
}

interface Draft {
  /** null: el de los trabajos marcados (todavía no se escribió otro) */
  amount: string | null
  paidOn: string
  method: PaymentMethod | null
  netAmount: string
  reference: string
  note: string
  jobIds: string[]
}

interface PaymentBody {
  readonly amount: number
  readonly paidOn: string
  readonly method: PaymentMethod | null
  readonly netAmount: number | null
  readonly reference: string
  readonly note: string
  readonly jobIds: string[]
}

const CHANGE_FIELDS: readonly ChangeField<PaymentBody>[] = [
  ['amount', 'monto'],
  ['paidOn', 'fecha'],
  ['method', 'cómo te pagaron'],
  ['netAmount', 'depositado'],
  ['reference', 'número'],
  ['note', 'nota'],
  ['jobIds', 'qué cubre'],
]

const PAYMENTS_URL = '/api/payment/payments'
const urlOf = (id: string) => `${PAYMENTS_URL}/${encodeURIComponent(id)}`

function bodyOf(draft: Draft, owed: number): PaymentBody {
  return {
    amount: draft.amount === null ? owed : parseAmount(draft.amount) ?? 0,
    paidOn: draft.paidOn,
    method: draft.method,
    netAmount: parseAmount(draft.netAmount),
    reference: draft.reference.trim(),
    note: draft.note.trim(),
    jobIds: [...draft.jobIds].sort((a, b) => a.localeCompare(b)),
  }
}

/** "Coincide con la app", "Te pagaron $20.00 de menos" */
function Difference({ amount, jobs }: { readonly amount: number; readonly jobs: readonly CoveredJob[] }) {
  const difference = paymentDifference(amount, jobs)
  let tone = 'bg-emerald-50 text-emerald-800'
  let text = 'Coincide con la app'
  if (difference < -0.004) {
    tone = 'bg-red-50 text-red-800'
    text = `${formatCurrency(-difference)} de menos`
  } else if (difference > 0.004) {
    tone = 'bg-blue-50 text-blue-800'
    text = `${formatCurrency(difference)} de más`
  }
  return (
    <div className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-[13px] ${tone}`} aria-live="polite">
      <span>La app calcula <b className="tabular-nums">{formatCurrency(owedOf(jobs))}</b></span>
      <span className="text-right font-bold tabular-nums">{text}</span>
    </div>
  )
}

export function JobPaymentSheet({ company, editing, pending, preselected, defaultMethod = null, onClose, onSaved }: JobPaymentSheetProps) {
  const today = getFloridaDateString()
  // Al corregir: los que ya cubre y los que siguen por cobrar
  const jobs = [...(editing?.jobs ?? []), ...pending.filter(job => !editing?.jobs.some(covered => covered.id === job.id))]
  const units = payUnits(jobs, company.perDay)
  const [draft, setDraft] = useState<Draft>(() => ({
    amount: editing ? editing.amount.toFixed(2) : null,
    paidOn: editing?.paidOn ?? today,
    method: editing ? editing.method : defaultMethod,
    netAmount: editing?.netAmount == null ? '' : editing.netAmount.toFixed(2),
    reference: editing?.reference ?? '',
    note: editing?.note ?? '',
    jobIds: (editing?.jobs.map(job => job.id)) ?? [...(preselected ?? pending.map(job => job.id))],
  }))
  const [busy, setBusy] = useState<'save' | 'delete' | 'photo' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // La foto del reporte de pago o del depósito: las nuevas (antes de guardar uno
  // nuevo) y las ya guardadas con el pago
  const [photos, setPhotos] = useState<File[]>([])
  const [savedPhotos, setSavedPhotos] = useState<readonly ProofPhoto[]>(editing?.proofs ?? [])
  const [photoAdded, setPhotoAdded] = useState(false)
  const uploaded = useRef(new Map<File, string>())
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const chosen = new Set(draft.jobIds)
  const covered = jobs.filter(job => chosen.has(job.id))
  const chosenUnits = units.filter(unit => unit.ids.every(id => chosen.has(id)))
  const allChosen = chosenUnits.length === units.length
  const body = bodyOf(draft, owedOf(covered))

  let blocked: string | null = null
  if (covered.length === 0 && (!editing || editing.jobs.length > 0)) blocked = `Elige qué ${company.perDay ? 'días' : 'trabajos'} cubre el pago`
  else if (body.amount <= 0 || body.amount > JOB_PAYMENT_LIMITS.amount) blocked = 'Escribe cuánto te pagaron'
  else if (!draft.paidOn || draft.paidOn > today) blocked = 'Revisa la fecha del pago'
  else if (draft.netAmount.trim() && (body.netAmount === null || body.netAmount < 0)) blocked = 'Revisa lo depositado'
  else if (!editing && photos.length === 0) blocked = 'Pon la foto del reporte de pago o del depósito'

  const toggle = (ids: readonly string[]) => {
    const on = ids.every(id => chosen.has(id))
    set({ jobIds: on ? draft.jobIds.filter(id => !ids.includes(id)) : [...new Set([...draft.jobIds, ...ids])] })
  }

  // Corregir uno no tiene botón Guardar: se guarda al cerrar (solo lo que cambió)
  const [initial] = useState(body)
  const changes = editing ? changedParts(initial, body, CHANGE_FIELDS) : []
  const { jobIds, ...fields } = body
  const patch = JSON.stringify(jobIds) === JSON.stringify(initial.jobIds) ? fields : body
  const editExit = useSaveOnExit<{ id: string; patch: Partial<PaymentBody> }, string>({
    save: async (exit, parts) => {
      const result = await sendJson<JobPayment>(urlOf(exit.id), 'PATCH', exit.patch)
      if (!result.ok) throw new Error(result.error)
      return savedMessage(parts)
    },
    onHide: exit => {
      fetch(urlOf(exit.id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(exit.patch),
        keepalive: true,
      }).catch(() => { /* al volver se guarda al cerrar */ })
    },
  })
  usePublishExit(editing ? editExit.exitRef : undefined, { changes, blocked, draft: { id: editing?.id ?? '', patch } })
  const close = () => {
    if (!editing) { onClose(); return }
    void editExit.leave(message => {
      if (message) onSaved(message)
      else if (photoAdded) onSaved('Foto del pago guardada')
      else onClose()
    })
  }

  // Uno nuevo: con su botón (cerrar no anota nada). Primero se suben sus fotos
  const create = async () => {
    if (blocked || busy) return
    if (!company.id) {
      setError('Este pago no tiene compañía')
      return
    }
    setBusy('save')
    setError(null)
    const proofIds = await uploadProofs(photos, 'payment', company.id, uploaded.current)
    if (!proofIds.ok) {
      setBusy(null)
      setError(proofIds.error)
      return
    }
    const result = await sendJson<JobPayment>(PAYMENTS_URL, 'POST', { ...body, proofIds: proofIds.data })
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const { id } = result.data
    onSaved(`Pago de ${company.name} anotado · ${formatCurrency(body.amount)}`, async () => { await sendJson(urlOf(id), 'DELETE') })
  }

  // Corregir uno: la foto que se agrega se guarda en el momento
  const addPhotos = async (files: File[]) => {
    if (!editing || !company.id || files.length === 0 || busy) return
    setBusy('photo')
    setError(null)
    const proofIds = await uploadProofs(files, 'payment', company.id, uploaded.current)
    const result = proofIds.ok ? await sendJson<JobPayment>(urlOf(editing.id), 'PATCH', { proofIds: proofIds.data }) : proofIds
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSavedPhotos(result.data.proofs)
    setPhotoAdded(true)
  }

  const remove = async () => {
    if (!editing) return
    setBusy('delete')
    setError(null)
    const result = await sendJson(urlOf(editing.id), 'DELETE')
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      setConfirmDelete(false)
      return
    }
    onSaved('Pago quitado · sus trabajos vuelven a por cobrar')
  }

  return (
    <BottomSheet
      title={editing ? `Pago de ${company.name}` : `${company.name} te pagó`}
      subtitle={editing ? 'Toca lo que quieras corregir' : 'Con la foto del reporte de pago o del depósito'}
      onClose={close}
      locked={busy !== null || editExit.saving}
      footer={editing ? (
        <AutoSaveBar
          changes={changes}
          saving={editExit.saving}
          blocked={blocked}
          problem={editExit.problem}
          onDiscard={() => editExit.discard(onClose)}
          onKeepEditing={editExit.dismiss}
        />
      ) : (
        <>
          <button type="button" onClick={onClose} disabled={busy !== null} className={ghostButton}>Cancelar</button>
          <button type="button" onClick={create} disabled={blocked !== null || busy !== null} className={`${primaryButton} bg-brand-gradient shadow-hero`}>
            {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {busy === 'save' ? 'Guardando…' : 'Guardar pago'}
          </button>
        </>
      )}
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <label className={labelClass}>
            ¿Cuánto te pagó?
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={draft.amount ?? owedOf(covered).toFixed(2)}
                onChange={e => set({ amount: e.target.value })}
                placeholder="0.00"
                className={`${inputClass} h-12 pl-7 font-bold tabular-nums`}
                style={{ fontSize: '18px' }}
              />
            </div>
          </label>
          <label className={labelClass}>
            Fecha del pago
            <input type="date" value={draft.paidOn} max={today} onChange={e => set({ paidOn: e.target.value })} className={`${inputClass} h-12`} style={{ fontSize: '16px' }} />
          </label>
        </div>

        {covered.length > 0 && body.amount > 0 && <Difference amount={body.amount} jobs={covered} />}

        {/* Regla de seguridad: sin la foto no queda nada cobrado */}
        <div data-payment-photos>
          <span className={labelClass}>Foto del reporte de pago o del depósito</span>
          <div className="mt-1.5 space-y-2">
            {savedPhotos.length > 0 && (
              <ProofPhotos photos={savedPhotos} label="Foto del pago">
                {savedPhotos.length === 1 ? 'La foto que respalda este pago' : 'Las fotos que respaldan este pago'}
              </ProofPhotos>
            )}
            {editing && savedPhotos.length === 0 && (
              <p className="text-[12px] font-semibold text-amber-800">Este pago no tiene foto: agrégala.</p>
            )}
            {savedPhotos.length < MAX_PAYMENT_PHOTOS && (editing ? company.id !== null : true) && (
              <PhotoPicker
                files={editing ? [] : photos}
                max={MAX_PAYMENT_PHOTOS - savedPhotos.length}
                title="Tomar la foto"
                hint="El reporte de pago, el cheque o el depósito"
                icon={<Camera className="h-5 w-5" />}
                camera
                compact={editing !== null}
                disabled={busy !== null}
                cameraHint="Que se lea el monto y la fecha"
                maxSide={SHEET_PHOTO_SIDE}
                moreTitle="Tomar otra"
                onChange={files => (editing ? void addPhotos(files) : setPhotos(files))}
              />
            )}
            {busy === 'photo' && <p className="flex items-center gap-2 text-[12px] text-ink-2" aria-live="polite"><Loader2 className="h-3.5 w-3.5 animate-spin" />Guardando la foto…</p>}
            {!editing && <p className="text-[12px] text-ink-2">Sin la foto no se guarda: es el respaldo del cobro.</p>}
          </div>
        </div>

        {units.length > 0 && (
          <fieldset>
            <div className="flex items-baseline justify-between gap-2">
              <legend className={`${labelClass} float-left`}>¿Qué {company.perDay ? 'días' : 'trabajos'} cubre?</legend>
              {units.length > 1 && (
                <button
                  type="button"
                  onClick={() => set({ jobIds: allChosen ? [] : jobs.map(job => job.id) })}
                  className="text-[12px] font-semibold text-brand touch-manipulation"
                >
                  {allChosen ? 'Quitar todos' : 'Marcar todos'}
                </button>
              )}
            </div>
            <div className="mt-1.5 max-h-60 divide-y divide-ink/[0.08] overflow-y-auto rounded-xl border border-ink/[0.12]">
              {units.map(unit => (
                <label key={unit.key} className="flex min-h-[48px] cursor-pointer items-center gap-3 px-3 py-2 touch-manipulation hover:bg-ink/[0.03]">
                  <input
                    type="checkbox"
                    checked={unit.ids.every(id => chosen.has(id))}
                    onChange={() => toggle(unit.ids)}
                    className="h-5 w-5 flex-shrink-0 accent-brand"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold text-ink">{formatKeyShort(unit.date)}</span>
                    {unit.label && <span className="block truncate text-[12px] text-ink-2">{unit.label}</span>}
                  </span>
                  <span className="flex-shrink-0 text-[14px] font-bold tabular-nums text-ink">{formatCurrency(unit.owed)}</span>
                </label>
              ))}
            </div>
            <p className="mt-1 text-[12px] text-ink-2">{countLabel(chosenUnits.length, company.perDay)} · {editing ? 'lo que quites vuelve a por cobrar' : 'al guardar con la foto quedan cobrados'}</p>
          </fieldset>
        )}

        <div>
          <span className={labelClass}>¿Cómo te pagó?</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cómo te pagó">
            {PAYMENT_METHODS.map(({ value, label }) => {
              const active = draft.method === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set({ method: value })}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-[13px] font-semibold transition-colors touch-manipulation ${active ? 'border-brand bg-brand text-white' : 'border-ink/[0.14] bg-white text-ink-2 hover:bg-ink/[0.04]'}`}
                >
                  {METHOD_ICONS[value]}
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className={labelClass}>
            # de cheque o depósito
            <input type="text" value={draft.reference} maxLength={JOB_PAYMENT_LIMITS.reference} onChange={e => set({ reference: e.target.value })} placeholder="Opcional" className={inputClass} style={{ fontSize: '16px' }} />
          </label>
          <label className={labelClass}>
            Depositado (neto)
            <input type="number" inputMode="decimal" step="0.01" min="0" value={draft.netAmount} onChange={e => set({ netAmount: e.target.value })} placeholder="Opcional" className={inputClass} style={{ fontSize: '16px' }} />
          </label>
        </div>

        <label className={labelClass}>
          Nota
          <input type="text" value={draft.note} maxLength={JOB_PAYMENT_LIMITS.note} onChange={e => set({ note: e.target.value })} placeholder="Opcional. Ej: faltó pagar un día" className={inputClass} style={{ fontSize: '16px' }} />
        </label>

        {error && <ErrorBox text={error} />}

        {editing && (confirmDelete ? (
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
            <p className="text-[13px] text-red-800">¿Quitar este pago de {formatCurrency(editing.amount)}? Sus trabajos vuelven a por cobrar.</p>
            <div className="flex gap-2">
              <button type="button" onClick={remove} disabled={busy !== null} className="flex-1 rounded-lg bg-red-600 py-2.5 text-[14px] font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                {busy === 'delete' ? 'Quitando…' : 'Sí, quitar'}
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-4 py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-white">Cancelar</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[14px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]">
            <Trash2 className="h-4 w-4" /> Quitar pago
          </button>
        ))}
      </div>
    </BottomSheet>
  )
}
