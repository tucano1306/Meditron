'use client'

import { useState } from 'react'
import { Check, Loader2, Trash2 } from 'lucide-react'
import { PERSONAL_CATEGORIES, type PersonalCategory, type PersonalExpense } from '@/lib/personal-expenses'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { BottomSheet } from '../ui/BottomSheet'
import { ErrorBox, ghostButton, inputClass, labelClass, parseAmount, primaryButton, sendJson } from '../fare/shared'
import { PERSONAL_LOOK } from './personal-look'
import { AutoSaveBar } from '../ui/AutoSaveBar'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { changedParts, savedMessage, type ChangeField } from '@/lib/auto-save'

// Anotar o corregir un gasto personal: cuánto, en qué, qué día y una nota.

interface PersonalExpenseSheetProps {
  /** null: uno nuevo */
  readonly editing: PersonalExpense | null
  readonly onClose: () => void
  readonly onSaved: (message: string) => void
}

interface Draft {
  amount: string
  category: PersonalCategory
  date: string
  note: string
}

const NOTE_MAX = 120

interface ExpenseBody {
  readonly amount: number
  readonly category: PersonalCategory
  readonly date: string
  readonly note: string | null
}

/** Para comparar: "12" y "12.00" son lo mismo */
function comparable(draft: Draft) {
  const amount = parseAmount(draft.amount)
  return { ...draft, amount: amount === null ? draft.amount : amount.toFixed(2) }
}

const EXPENSE_CHANGE_FIELDS: readonly ChangeField<Draft>[] = [
  ['amount', 'monto'],
  ['category', 'en qué'],
  ['date', 'día'],
  ['note', 'nota'],
]

function draftOf(expense: PersonalExpense | null): Draft {
  return {
    amount: expense ? String(expense.amount) : '',
    category: expense?.category ?? 'food',
    date: expense?.date ?? getFloridaDateString(),
    note: expense?.note ?? '',
  }
}

export function PersonalExpenseSheet({ editing, onClose, onSaved }: PersonalExpenseSheetProps) {
  const today = getFloridaDateString()
  const [draft, setDraft] = useState<Draft>(() => draftOf(editing))
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const amount = parseAmount(draft.amount)
  const valid = amount !== null && amount > 0 && amount <= 100_000 && Boolean(draft.date) && draft.date <= today
  const canSave = valid && busy === null

  // Corregir un gasto no tiene botón Guardar: se guarda al cerrar
  const [initial] = useState(draft)
  const changes = editing ? changedParts(comparable(initial), comparable(draft), EXPENSE_CHANGE_FIELDS) : []
  let blocked: string | null = null
  if (amount === null || amount <= 0 || amount > 100_000) blocked = 'Escribe cuánto gastaste'
  else if (!draft.date || draft.date > today) blocked = 'Revisa el día'
  const editExit = useSaveOnExit<{ id: string; body: ExpenseBody }, string>({
    save: async ({ id, body }, parts) => {
      const result = await sendJson<PersonalExpense>(`/api/personal-expenses/${encodeURIComponent(id)}`, 'PATCH', body)
      if (!result.ok) throw new Error(result.error)
      return savedMessage(parts)
    },
    onHide: ({ id, body }) => {
      fetch(`/api/personal-expenses/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => { /* al volver se guarda al cerrar */ })
    },
  })
  usePublishExit(editing ? editExit.exitRef : undefined, {
    changes,
    blocked,
    draft: { id: editing?.id ?? '', body: { amount: amount ?? 0, category: draft.category, date: draft.date, note: draft.note.trim() || null } },
  })
  const close = () => {
    if (!editing) { onClose(); return }
    void editExit.leave(message => (message ? onSaved(message) : onClose()))
  }

  const save = async () => {
    if (!canSave || amount === null) return
    setBusy('save')
    setError(null)
    const body = { amount, category: draft.category, date: draft.date, note: draft.note.trim() || null }
    const result = editing
      ? await sendJson<PersonalExpense>(`/api/personal-expenses/${encodeURIComponent(editing.id)}`, 'PATCH', body)
      : await sendJson<PersonalExpense>('/api/personal-expenses', 'POST', body)
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onSaved(editing ? 'Gasto corregido' : `Gasto anotado · ${formatCurrency(amount)}`)
  }

  const remove = async () => {
    if (!editing) return
    setBusy('delete')
    setError(null)
    const result = await sendJson(`/api/personal-expenses/${encodeURIComponent(editing.id)}`, 'DELETE')
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      setConfirmDelete(false)
      return
    }
    onSaved('Gasto borrado')
  }

  return (
    <BottomSheet
      title={editing ? 'Gasto personal' : 'Anotar gasto personal'}
      subtitle="Lo que gastas tú, fuera de los trabajos"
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
          <button type="button" onClick={save} disabled={!canSave} className={`${primaryButton} bg-brand-gradient shadow-hero`}>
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

        <div>
          <div className={labelClass}>¿En qué?</div>
          <div className="mt-1.5 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="En qué gastaste">
            {PERSONAL_CATEGORIES.map(({ value, label }) => {
              const active = draft.category === value
              const look = PERSONAL_LOOK[value]
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set({ category: value })}
                  className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-[13px] font-semibold transition-all touch-manipulation ${active ? 'border-transparent text-white shadow-sm' : 'border-ink/[0.16] text-ink hover:bg-ink/[0.04]'}`}
                  style={active ? { backgroundColor: look.color } : { color: look.color }}
                >
                  {look.icon}
                  <span className={active ? 'text-white' : 'text-ink'}>{label}</span>
                </button>
              )
            })}
          </div>
        </div>

        <label className={labelClass}>
          Día
          <input type="date" value={draft.date} max={today} onChange={e => set({ date: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
        </label>

        <label className={labelClass}>
          Nota <span className="font-normal text-ink-3">(opcional)</span>
          <input
            type="text"
            value={draft.note}
            maxLength={NOTE_MAX}
            onChange={e => set({ note: e.target.value })}
            placeholder="Ej: almuerzo, café, farmacia"
            className={inputClass}
            style={{ fontSize: '16px' }}
          />
        </label>

        {error && <ErrorBox text={error} />}

        {editing && (confirmDelete ? (
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
            <p className="text-[13px] text-red-800">¿Borrar este gasto de {formatCurrency(editing.amount)}? No se puede deshacer.</p>
            <div className="flex gap-2">
              <button type="button" onClick={remove} disabled={busy !== null} className="flex-1 rounded-lg bg-red-600 py-2.5 text-[14px] font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                {busy === 'delete' ? 'Borrando…' : 'Sí, borrar'}
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-4 py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-white">Cancelar</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[14px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]">
            <Trash2 className="h-4 w-4" /> Borrar gasto
          </button>
        ))}
      </div>
    </BottomSheet>
  )
}
