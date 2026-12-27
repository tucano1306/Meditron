'use client'

import { useState } from 'react'
import { AlertTriangle, Archive, Loader2, Trash2 } from 'lucide-react'
import type { PayCompany } from '@/lib/pay-companies'
import { formatCurrency } from '@/lib/utils'
import { sendJson } from '../fare/shared'
import { useFetchData } from './data'

// Borrar una compañía de Por Pago. Antes dice qué se va con ella: solo lo suyo
// (sus trabajos con sus fotos, sus pagos y sus trabajos por correo); nada pasa a
// otra compañía. Si tiene trabajos también ofrece archivarla, que la oculta sin
// borrar nada. Con un trabajo en curso no se puede: primero hay que terminarlo.

interface Deletion {
  readonly jobs: number
  readonly payments: number
  readonly upcoming: number
  readonly running: boolean
}

interface DeleteCompanyPanelProps {
  readonly company: PayCompany
  readonly onDeleted: (message: string) => void
  readonly onArchived: (message: string) => void
  readonly onCancel: () => void
  /** Mientras borra o archiva (la hoja no se cierra) */
  readonly onBusy?: (busy: boolean) => void
  /** Ofrecer archivarla en vez de borrarla (no, donde ya está ese botón) */
  readonly offerArchive?: boolean
}

export function DeleteCompanyPanel({ company, onDeleted, onArchived, onCancel, onBusy, offerArchive = true }: DeleteCompanyPanelProps) {
  // Se vuelve a pedir si el borrado dice que algo cambió (otro teléfono)
  const [check, setCheck] = useState(0)
  const url = `/api/payment/companies/${encodeURIComponent(company.id)}?r=${check}`
  const { data: goes, error: loadFailed } = useFetchData<Deletion>(url)
  const [busy, setBusyState] = useState<'delete' | 'archive' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const setBusy = (value: 'delete' | 'archive' | null) => {
    setBusyState(value)
    onBusy?.(value !== null)
  }

  const remove = async () => {
    if (!goes) return
    setBusy('delete')
    setError(null)
    const result = await sendJson<Deletion>(`/api/payment/companies/${encodeURIComponent(company.id)}`, 'DELETE', { withJobs: goes.jobs > 0, jobs: goes.jobs })
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      setCheck(n => n + 1)
      return
    }
    onDeleted(goes.jobs > 0 ? `${company.name} y ${countOf(goes.jobs, 'trabajo', 'trabajos')} borrados` : `${company.name} borrada`)
  }

  const archive = async () => {
    setBusy('archive')
    setError(null)
    const result = await sendJson(`/api/payment/companies/${encodeURIComponent(company.id)}`, 'PATCH', { archived: true })
    setBusy(null)
    if (!result.ok) setError(result.error)
    else onArchived(`${company.name} archivada`)
  }

  if (!goes) {
    return (
      <div className="space-y-3">
        {loadFailed ? (
          <>
            <p className="text-[13px] text-ink-2">No se pudo revisar la compañía. Revisa tu conexión.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setCheck(n => n + 1)} className="flex-1 rounded-xl border border-ink/[0.16] py-2.5 text-[14px] font-semibold text-ink hover:bg-ink/[0.04] touch-manipulation">
                Reintentar
              </button>
              <button type="button" onClick={onCancel} className="rounded-xl px-4 py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-ink/[0.06] touch-manipulation">
                Cancelar
              </button>
            </div>
          </>
        ) : (
          <p className="flex items-center gap-2 text-[13px] text-ink-2">
            <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin" />
            <span>{`Revisando lo que tiene ${company.name}…`}</span>
          </p>
        )}
      </div>
    )
  }

  if (goes.running) {
    return (
      <div className="space-y-3">
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <p>{`Hay un trabajo en curso con ${company.name}. Termínalo antes de borrar la compañía.`}</p>
        </div>
        <button type="button" onClick={onCancel} className="w-full rounded-xl border border-ink/[0.16] py-2.5 text-[14px] font-semibold text-ink hover:bg-ink/[0.04] touch-manipulation">
          Entendido
        </button>
      </div>
    )
  }

  const hasJobs = goes.jobs > 0
  const owed = company.pending + company.upcoming
  // Lo que se va con ella, en filas: lo que es y cuántos
  const rows: { label: string; value: string }[] = []
  if (hasJobs) rows.push({ label: 'Trabajos, con sus fotos', value: String(goes.jobs) })
  if (goes.payments > 0) rows.push({ label: 'Pagos anotados', value: String(goes.payments) })
  if (goes.upcoming > 0) rows.push({ label: 'Trabajos por correo sin empezar', value: String(goes.upcoming) })
  if (hasJobs && owed > 0) rows.push({ label: 'Lo que te debe', value: formatCurrency(owed) })

  let deleteLabel = 'Sí, borrar'
  if (busy === 'delete') deleteLabel = 'Borrando…'
  else if (goes.jobs === 1) deleteLabel = `Borrar ${company.name} y su trabajo`
  else if (hasJobs) deleteLabel = `Borrar ${company.name} y sus ${goes.jobs} trabajos`

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
        <p className="text-[14px] font-semibold text-red-800">{hasJobs ? `¿Borrar ${company.name} y todo lo suyo?` : `¿Borrar ${company.name}?`}</p>
        {rows.length > 0 ? (
          <>
            <p className="text-[12px] text-red-800">Se borra también:</p>
            <ul className="divide-y divide-red-200 rounded-lg bg-white/70 px-3">
              {rows.map(row => (
                <li key={row.label} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                  <span className="text-ink">{row.label}</span>
                  <span className="font-semibold tabular-nums text-ink">{row.value}</span>
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-red-800">No se puede deshacer, y nada pasa a otra compañía.</p>
          </>
        ) : (
          <p className="text-[13px] text-red-800">No tiene trabajos anotados. Se quita de tus compañías.</p>
        )}
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-[13px] text-red-700">{error}</p>}

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => { void remove() }}
          disabled={busy !== null}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-3 text-[14px] font-semibold text-white hover:bg-red-700 disabled:opacity-60 touch-manipulation"
        >
          {busy === 'delete' ? <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin" /> : <Trash2 className="h-4 w-4 flex-shrink-0" />}
          <span className="min-w-0 truncate">{deleteLabel}</span>
        </button>
        {offerArchive && hasJobs && !company.archived && (
          <button
            type="button"
            onClick={() => { void archive() }}
            disabled={busy !== null}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-ink/[0.16] px-3 py-2.5 text-[14px] font-semibold text-ink hover:bg-ink/[0.04] disabled:opacity-50 touch-manipulation"
          >
            {busy === 'archive' ? <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin" /> : <Archive className="h-4 w-4 flex-shrink-0" />}
            Archivar (ocultarla sin perder su historial)
          </button>
        )}
        <button type="button" onClick={onCancel} disabled={busy !== null} className="w-full rounded-xl py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-ink/[0.06] disabled:opacity-50 touch-manipulation">
          Cancelar
        </button>
      </div>
    </div>
  )
}

const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
