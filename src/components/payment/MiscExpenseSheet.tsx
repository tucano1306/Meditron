'use client'

import { useState } from 'react'
import { Check, Loader2, Trash2 } from 'lucide-react'
import { MISC_LIMITS, type MiscExpense } from '@/lib/misc-expenses'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { BottomSheet } from '../ui/BottomSheet'
import { ErrorBox, ghostButton, inputClass, labelClass, parseAmount, primaryButton, sendJson } from '../fare/shared'
import { AutoSaveBar } from '../ui/AutoSaveBar'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { changedParts, savedMessage, type ChangeField } from '@/lib/auto-save'

// Anotar o corregir un misceláneo del negocio que no es de un trabajo: cuánto,
// en qué fue y qué día. Corregirlo se guarda al cerrar.

interface MiscExpenseSheetProps {
  /** null: uno nuevo */
  readonly editing: MiscExpense | null
  readonly onClose: () => void
  readonly onSaved: (message: string) => void
}

interface Draft {
  amount: string
  note: string
  date: string
}

interface MiscBody {
  readonly amount: number
  readonly note: string
  readonly date: string
}

/** Para comparar: "12" y "12.00" o " lavado" y "lavado" son lo mismo */
function comparable(draft: Draft): Draft {
  const amount = parseAmount(draft.amount)
  return { ...draft, amount: amount === null ? draft.amount : amount.toFixed(2), note: draft.note.trim() }
}

const MISC_CHANGE_FIELDS: readonly ChangeField<Draft>[] = [
  ['amount', 'monto'],
  ['note', 'en qué fue'],
  ['date', 'día'],
]

const urlOf = (id: string) => `/api/misc-expenses/${encodeURIComponent(id)}`

export function MiscExpenseSheet({ editing, onClose, onSaved }: MiscExpenseSheetProps) {
  const today = getFloridaDateString()
  const [draft, setDraft] = useState<Draft>(() => ({
    amount: editing ? String(editing.amount) : '',
    note: editing?.note ?? '',
    date: editing?.date ?? today,
  }))
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const amount = parseAmount(draft.amount)
  const note = draft.note.trim()
  let blocked: string | null = null
  if (amount === null || amount <= 0 || amount > MISC_LIMITS.amount) blocked = 'Escribe cuánto gastaste'
  else if (!note) blocked = 'Escribe en qué fue'
  else if (!draft.date || draft.date > today) blocked = 'Revisa el día'
  const body: MiscBody = { amount: amount ?? 0, note, date: draft.date }

  // Corregir uno no tiene botón Guardar: se guarda al cerrar
  const [initial] = useState(draft)
  const changes = editing ? changedParts(comparable(initial), comparable(draft), MISC_CHANGE_FIELDS) : []
  const editExit = useSaveOnExit<{ id: string; body: MiscBody }, string>({
    save: async (patch, parts) => {
      const result = await sendJson<MiscExpense>(urlOf(patch.id), 'PATCH', patch.body)
      if (!result.ok) throw new Error(result.error)
      return savedMessage(parts)
    },
    onHide: patch => {
      fetch(urlOf(patch.id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch.body),
        keepalive: true,
      }).catch(() => { /* al volver se guarda al cerrar */ })
    },
  })
  usePublishExit(editing ? editExit.exitRef : undefined, { changes, blocked, draft: { id: editing?.id ?? '', body } })
  const close = () => {
    if (!editing) { onClose(); return }
    void editExit.leave(message => (message ? onSaved(message) : onClose()))
  }

  // Uno nuevo: con su botón (cerrar no anota nada)
  const create = async () => {
    if (blocked || busy) return
    setBusy('save')
    setError(null)
    const result = await sendJson<MiscExpense>('/api/misc-expenses', 'POST', body)
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onSaved(`Misceláneo anotado · ${formatCurrency(body.amount)}`)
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
    onSaved('Misceláneo borrado')
  }

  return (
    <BottomSheet
      title={editing ? 'Misceláneo del negocio' : 'Anotar misceláneo'}
      subtitle="Del negocio, fuera de los trabajos: sale de tu bolsillo"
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
            {busy === 'save' ? 'Guardando…' : 'Guardar'}
          </button>
        </>
      )}
    >
      <div className="space-y-5">
        <label className={labelClass}>
          ¿Cuánto gastaste?
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={draft.amount}
              onChange={e => set({ amount: e.target.value })}
              placeholder="0.00"
              className={`${inputClass} pl-7 text-[22px] font-bold tabular-nums`}
              style={{ fontSize: '22px' }}
              autoFocus={!editing}
            />
          </div>
        </label>

        <label className={labelClass}>
          ¿En qué fue?
          <input
            type="text"
            value={draft.note}
            maxLength={MISC_LIMITS.note}
            onChange={e => set({ note: e.target.value })}
            placeholder="Ej: lavado del carro, cargador, agua para clientes"
            className={inputClass}
            style={{ fontSize: '16px' }}
          />
        </label>

        <label className={labelClass}>
          Día
          <input type="date" value={draft.date} max={today} onChange={e => set({ date: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
        </label>

        {error && <ErrorBox text={error} />}

        {editing && (confirmDelete ? (
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
            <p className="text-[13px] text-red-800">¿Borrar este misceláneo de {formatCurrency(editing.amount)}? No se puede deshacer.</p>
            <div className="flex gap-2">
              <button type="button" onClick={remove} disabled={busy !== null} className="flex-1 rounded-lg bg-red-600 py-2.5 text-[14px] font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                {busy === 'delete' ? 'Borrando…' : 'Sí, borrar'}
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-4 py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-white">Cancelar</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[14px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]">
            <Trash2 className="h-4 w-4" /> Borrar misceláneo
          </button>
        ))}
      </div>
    </BottomSheet>
  )
}
