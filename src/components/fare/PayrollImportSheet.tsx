'use client'

import { useMemo, useState } from 'react'
import { BadgeCheck, Check, ChevronDown, CircleAlert, FileScan, Loader2, Percent, Plus, Trash2 } from 'lucide-react'
import {
  applyPlan, chargeKey, FARE_LIMITS, percentLabel, round2, splitDriverPay, sumAmounts,
  type PaidLine, type PlanChange, type PayrollTarget,
} from '@/lib/fare-share'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { BottomSheet } from '../ui/BottomSheet'
import { TimeField, formatTimeValue } from '../TimeField'
import { PAY_ACCENT } from '../payment/shared'
import { ErrorBox, ghostButton, Notice, parseAmount, PhotoPicker, primaryButton, Reading, Segmented, sendImages, sendJson } from './shared'

// Subir el reporte de pago de una compañía de % del viaje: la IA lee cada
// trabajo (Conf#), la app lo busca por su número, compara lo pagado con lo que
// tocaba y, al aplicar, deja cada trabajo cobrado con lo que pagaron.

interface ReadItem {
  conf: string
  date: string | null
  time: string | null
  durationHours: number | null
  pickup: string | null
  dropoff: string | null
  lines: PaidLine[]
  printedTotal: number | null
  consistent: boolean
  job: PaymentJob | null
}

interface LineDraft { label: string; percent: string; amount: string }

interface ItemDraft extends Omit<ReadItem, 'lines'> {
  lines: LineDraft[]
  selected: boolean
}

type Outcome = { conf: string; ok: true; job: PaymentJob; created: boolean } | { conf: string; ok: false; error: string }

type Step =
  | { kind: 'pick' }
  | { kind: 'reading' }
  | { kind: 'review'; planChanges: PlanChange[] }
  | { kind: 'done'; outcomes: Outcome[]; planUpdated: boolean }

function linesOf(drafts: readonly LineDraft[]): PaidLine[] | null {
  const lines: PaidLine[] = []
  for (const line of drafts) {
    const label = line.label.replaceAll(/\s+/g, ' ').trim()
    if (!label && !line.amount.trim()) continue
    const amount = parseAmount(line.amount)
    const percent = line.percent.trim() ? parseAmount(line.percent) : null
    if (!label || amount === null || Math.abs(amount) > FARE_LIMITS.amount) return null
    if (line.percent.trim() && (percent === null || percent < 0 || percent > 100)) return null
    lines.push({ label, percent, amount: round2(amount) })
  }
  return lines.length > 0 ? lines : null
}

/** Lo que tocaba en ese trabajo (tuyo o de tu chofer), si se sabe */
function expectedOf(job: PaymentJob | null, company: PayCompany, target: PayrollTarget): number | null {
  const fare = job?.fare
  if (!fare || !company.fare) return null
  if (target === 'me') return fare.expectedPay
  if (fare.expectedDriverPay !== null) return fare.expectedDriverPay
  return fare.charges.length > 0 ? applyPlan(fare.charges, company.fare.driverPlan).total : null
}

/** Lo que tocaba de cada línea (para comparar línea por línea) */
function expectedLines(job: PaymentJob | null, company: PayCompany, target: PayrollTarget): Map<string, number> {
  const fare = job?.fare
  if (!fare || fare.charges.length === 0 || !company.fare) return new Map()
  const plan = target === 'me' ? company.fare.plan : company.fare.driverPlan
  return new Map(applyPlan(fare.charges, plan).lines.filter(l => l.percent !== null).map(l => [chargeKey(l.label), l.share]))
}

/** Se puede aplicar: los del chofer necesitan el trabajo; los nuevos, día y hora */
function applicable(item: ItemDraft, target: PayrollTarget): boolean {
  if (target === 'driver') return item.job !== null
  return item.job !== null || Boolean(item.date && item.time)
}

function alreadyApplied(item: ReadItem | ItemDraft, target: PayrollTarget): boolean {
  const fare = item.job?.fare
  return Boolean(fare && (target === 'me' ? fare.reconciledAt : fare.driverReconciledAt))
}

function toDraft(item: ReadItem, target: PayrollTarget): ItemDraft {
  const draft: ItemDraft = {
    ...item,
    lines: item.lines.map(l => ({ label: l.label, percent: l.percent === null ? '' : String(l.percent), amount: String(l.amount) })),
    selected: false,
  }
  draft.selected = item.consistent && applicable(draft, target) && !alreadyApplied(item, target)
  return draft
}

function DiffBadge({ paid, expected }: { readonly paid: number; readonly expected: number | null }) {
  if (expected === null) return <span className="rounded-full bg-[rgba(55,53,47,0.06)] px-2 py-0.5 text-[11px] font-semibold text-[#787774]">Sin tarifa para comparar</span>
  const diff = round2(paid - expected)
  if (Math.abs(diff) < 0.01) {
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"><BadgeCheck className="h-3 w-3" />Cuadra</span>
  }
  if (diff < 0) return <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">Pagaron {formatCurrency(-diff)} menos</span>
  return <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">{formatCurrency(diff)} de más</span>
}

function ItemCard({ item, company, target, onChange }: {
  readonly item: ItemDraft
  readonly company: PayCompany
  readonly target: PayrollTarget
  readonly onChange: (patch: Partial<ItemDraft>) => void
}) {
  const [open, setOpen] = useState(!item.consistent)
  // La línea recién agregada recibe el cursor
  const [added, setAdded] = useState(false)
  const lines = linesOf(item.lines)
  const paid = lines ? sumAmounts(lines) : null
  const canApply = applicable(item, target) && lines !== null
  const expected = expectedOf(item.job, company, target)
  const perLine = useMemo(() => expectedLines(item.job, company, target), [item.job, company, target])
  const updateLine = (i: number, patch: Partial<LineDraft>) => onChange({ lines: item.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const when = [item.date ? formatKeyShort(item.date) : null, item.time ? formatTimeValue(item.time) : null].filter(Boolean).join(' · ')

  let status: React.ReactNode
  if (!applicable(item, target)) {
    status = <span className="text-[11px] font-semibold text-[#9b9a97]">{target === 'driver' ? 'No está en tus trabajos' : 'Falta el día o la hora'}</span>
  } else if (!item.job) {
    status = <span className="rounded-full bg-[rgba(46,117,204,0.1)] px-2 py-0.5 text-[11px] font-semibold" style={{ color: PAY_ACCENT }}>Nuevo: se agrega</span>
  } else if (paid !== null) {
    status = <DiffBadge paid={paid} expected={expected} />
  }

  return (
    <div className={`rounded-xl border ${item.selected ? 'border-[rgba(46,117,204,0.45)] bg-[rgba(46,117,204,0.03)]' : 'border-[rgba(55,53,47,0.12)]'}`}>
      <div className="flex items-center gap-3 px-3 py-3">
        <input
          type="checkbox"
          checked={item.selected && canApply}
          disabled={!canApply}
          onChange={e => onChange({ selected: e.target.checked })}
          aria-label={`Aplicar el trabajo #${item.conf}`}
          className="h-5 w-5 flex-shrink-0 disabled:opacity-40"
          style={{ accentColor: PAY_ACCENT }}
        />
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left touch-manipulation">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold text-[#37352f]"><span className="font-mono">#{item.conf}</span>{when && <span className="font-normal text-[#787774]"> · {when}</span>}</span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5">
              {status}
              {alreadyApplied(item, target) && <span className="text-[11px] text-[#9b9a97]">Ya estaba aplicado</span>}
              {!item.consistent && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700"><CircleAlert className="h-3 w-3" />Revísalo</span>}
            </span>
          </span>
          <span className="flex-shrink-0 text-right">
            <span className="block text-[15px] font-bold tabular-nums text-[#37352f]">{paid === null ? '—' : formatCurrency(paid)}</span>
            {expected !== null && <span className="block text-[11px] tabular-nums text-[#9b9a97]">esperabas {formatCurrency(expected)}</span>}
          </span>
          <ChevronDown className={`h-4 w-4 flex-shrink-0 text-[#9b9a97] transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {open && (
        <div className="space-y-2 border-t border-[rgba(55,53,47,0.09)] px-3 py-3 animate-fade-in">
          {!item.consistent && (
            <p className="text-[12px] text-amber-800">
              {item.printedTotal !== null
                ? <>Las líneas no suman el total del reporte ({formatCurrency(item.printedTotal)}). Compáralas con la foto y corrígelas.</>
                : <>No se leyó el total de este trabajo. Compara las líneas con la foto.</>}
            </p>
          )}
          {item.lines.map((line, i) => {
            const expectedShare = perLine.get(chargeKey(line.label))
            return (
              <div key={i} className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <input
                    value={line.label}
                    maxLength={FARE_LIMITS.label}
                    onChange={e => updateLine(i, { label: e.target.value })}
                    aria-label="Línea del pago"
                    autoFocus={added && i === item.lines.length - 1}
                    className="min-w-0 flex-1 rounded-lg border border-[rgba(55,53,47,0.16)] px-2 py-1.5 text-[#37352f] focus:border-[#37352f] focus:outline-none"
                    style={{ fontSize: '16px' }}
                  />
                  <span className="relative w-16 flex-shrink-0">
                    <input
                      type="number" inputMode="decimal" step="0.001" min="0" max="100"
                      value={line.percent}
                      onChange={e => updateLine(i, { percent: e.target.value })}
                      aria-label={`Porcentaje de ${line.label}`}
                      className="w-full rounded-lg border border-[rgba(55,53,47,0.16)] py-1.5 pl-1.5 pr-5 text-right tabular-nums text-[#37352f] focus:border-[#37352f] focus:outline-none"
                      style={{ fontSize: '16px' }}
                    />
                    <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[12px] text-[#9b9a97]">%</span>
                  </span>
                  <span className="relative w-24 flex-shrink-0">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[12px] text-[#9b9a97]">$</span>
                    <input
                      type="number" inputMode="decimal" step="0.01"
                      value={line.amount}
                      onChange={e => updateLine(i, { amount: e.target.value })}
                      aria-label={`Monto de ${line.label}`}
                      className="w-full rounded-lg border border-[rgba(55,53,47,0.16)] py-1.5 pl-5 pr-2 text-right tabular-nums text-[#37352f] focus:border-[#37352f] focus:outline-none"
                      style={{ fontSize: '16px' }}
                    />
                  </span>
                  <button type="button" onClick={() => onChange({ lines: item.lines.filter((_, j) => j !== i) })} aria-label={`Quitar ${line.label}`} className="flex-shrink-0 rounded-lg p-1.5 text-[#9b9a97] hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {expectedShare !== undefined && parseAmount(line.amount) !== null && Math.abs((parseAmount(line.amount) ?? 0) - expectedShare) >= 0.01 && (
                  <p className="pl-1 text-[11px] tabular-nums text-red-600">Esperabas {formatCurrency(expectedShare)}</p>
                )}
              </div>
            )
          })}
          <button type="button" onClick={() => { setAdded(true); onChange({ lines: [...item.lines, { label: '', percent: '', amount: '' }] }) }} className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-semibold hover:bg-[rgba(46,117,204,0.06)]" style={{ color: PAY_ACCENT }}>
            <Plus className="h-3.5 w-3.5" /> Agregar línea
          </button>
          {!item.job && target === 'me' && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="block text-[11px] font-semibold text-[#37352f]">
                Día
                <input type="date" value={item.date ?? ''} onChange={e => onChange({ date: e.target.value || null })} className="mt-1 w-full rounded-lg border border-[rgba(55,53,47,0.16)] px-2 py-1.5 text-[#37352f]" style={{ fontSize: '16px' }} />
              </label>
              <div className="block text-[11px] font-semibold text-[#37352f]">
                Hora
                <TimeField value={item.time ?? ''} onChange={time => onChange({ time })} title="¿A qué hora fue?" accent={PAY_ACCENT} className="mt-1 w-full rounded-lg border border-[rgba(55,53,47,0.16)] px-2 py-1.5" />
              </div>
            </div>
          )}
          {lines === null && <p className="text-[12px] text-red-600">Cada línea necesita un nombre y un monto (el % es opcional, de 0 a 100).</p>}
        </div>
      )}
    </div>
  )
}

interface PayrollImportSheetProps {
  readonly company: PayCompany
  readonly onClose: () => void
  /** Se aplicó el pago (refresca la lista) */
  readonly onApplied: (message: string) => void
}

export function PayrollImportSheet({ company, onClose, onApplied }: PayrollImportSheetProps) {
  const fare = company.fare
  const withDriver = fare?.role === 'owner' && fare.hasDriver
  const [target, setTarget] = useState<PayrollTarget>('me')
  const [step, setStep] = useState<Step>({ kind: 'pick' })
  const [files, setFiles] = useState<File[]>([])
  const [items, setItems] = useState<ItemDraft[]>([])
  const [learn, setLearn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const chosen = items.filter(item => item.selected && applicable(item, target) && linesOf(item.lines) !== null)
  const paidTotal = round2(chosen.reduce((sum, item) => sum + sumAmounts(linesOf(item.lines) ?? []), 0))
  // De lo que le toca a tu chofer, lo que le pagas tú (si la compañía le paga lo demás directo)
  const ownerOwes = target === 'driver' && fare?.companyPaysExtras
    ? round2(chosen.reduce((sum, item) => sum + splitDriverPay(linesOf(item.lines) ?? [], true).fromOwner, 0))
    : null
  const expectedTotal = chosen.every(item => expectedOf(item.job, company, target) !== null)
    ? round2(chosen.reduce((sum, item) => sum + (expectedOf(item.job, company, target) ?? 0), 0))
    : null

  const read = async (picked: File[]) => {
    setFiles(picked)
    if (picked.length === 0) return
    setStep({ kind: 'reading' })
    setError(null)
    // Los reportes en papel tienen letra pequeña: se suben con más resolución
    const result = await sendImages<{ items: ReadItem[]; planChanges: PlanChange[] }>(
      '/api/fare/read-payroll', 'images', picked, { companyId: company.id, target }, 2400,
    )
    if (!result.ok) {
      setError(result.error)
      setStep({ kind: 'pick' })
      return
    }
    setItems(result.data.items.map(item => toDraft(item, target)))
    setLearn(false)
    setStep({ kind: 'review', planChanges: result.data.planChanges })
  }

  const apply = async () => {
    if (chosen.length === 0) return
    setSaving(true)
    setError(null)
    const result = await sendJson<{ outcomes: Outcome[]; planUpdated: boolean }>('/api/fare/payroll', 'POST', {
      companyId: company.id,
      target,
      learnPlan: learn,
      items: chosen.map(item => ({
        conf: item.conf,
        jobId: item.job?.id ?? null,
        date: item.date,
        time: item.time,
        durationHours: item.durationHours,
        pickup: item.pickup,
        dropoff: item.dropoff,
        lines: linesOf(item.lines),
      })),
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    const done = result.data.outcomes.filter(o => o.ok).length
    if (done > 0) onApplied(`${done} ${done === 1 ? 'trabajo cobrado' : 'trabajos cobrados'} · ${formatCurrency(paidTotal)}`)
    setStep({ kind: 'done', outcomes: result.data.outcomes, planUpdated: result.data.planUpdated })
  }

  if (!fare) return null

  let footer: React.ReactNode
  if (step.kind === 'review') {
    footer = (
      <>
        <button type="button" onClick={onClose} disabled={saving} className={ghostButton}>Cancelar</button>
        <button type="button" onClick={apply} disabled={saving || chosen.length === 0} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {saving ? 'Guardando…' : `Aplicar pago${chosen.length > 0 ? ` (${chosen.length})` : ''}`}
        </button>
      </>
    )
  } else if (step.kind === 'done') {
    footer = <button type="button" onClick={onClose} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}><Check className="h-4 w-4" />Listo</button>
  }

  return (
    <BottomSheet
      title={target === 'driver' ? 'Reporte de tu chofer' : 'Me pagaron'}
      subtitle={company.name}
      onClose={onClose}
      onBack={step.kind === 'review' ? () => setStep({ kind: 'pick' }) : undefined}
      footer={footer}
      locked={saving || step.kind === 'reading'}
      wide
    >
      {step.kind === 'pick' && (
        <div className="space-y-4">
          {withDriver && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold text-[#37352f]">¿De quién es el reporte?</div>
              <Segmented label="De quién es el reporte" value={target} options={[{ value: 'me', label: 'Mío' }, { value: 'driver', label: 'De mi chofer' }]} onChange={setTarget} />
              <p className="text-[12px] text-[#787774]">
                {target === 'me' && 'Lo que la compañía te pagó a ti por cada viaje.'}
                {target === 'driver' && (fare?.companyPaysExtras
                  ? 'Lo que le toca a tu chofer por cada viaje. Tú le pagas su % del Flat Rate; la compañía le paga lo demás directo.'
                  : 'Lo que la compañía calculó para tu chofer: así sabes cuánto le debes.')}
              </p>
            </div>
          )}
          {!withDriver && (
            <p className="text-[13px] text-[#787774]">
              {fare?.role === 'hired'
                ? 'Sube las fotos o capturas del reporte de pago que te pasa el dueño del vehículo. La app busca cada trabajo por su número y compara lo que te pagaron con lo que te tocaba.'
                : 'Sube las fotos o capturas del reporte de pago. La app busca cada trabajo por su número y compara lo que pagaron con lo que te tocaba.'}
            </p>
          )}
          <PhotoPicker
            files={[]}
            max={FARE_LIMITS.images}
            title="Elegir fotos del reporte"
            hint="Puedes elegir varias páginas juntas"
            icon={<FileScan className="h-5 w-5" />}
            onChange={read}
          />
          {error && <ErrorBox text={error} />}
        </div>
      )}

      {step.kind === 'reading' && <Reading text={files.length > 1 ? 'Leyendo las páginas del reporte…' : 'Leyendo el reporte…'} />}

      {step.kind === 'review' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-[rgba(15,123,108,0.07)] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#0f7b6c]">{target === 'driver' ? 'Le toca a tu chofer' : 'Te pagaron'}</div>
            <div className="mt-1 text-[32px] font-bold leading-none tabular-nums text-[#0f7b6c]">{formatCurrency(paidTotal)}</div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[#787774] tabular-nums">
              <span>{chosen.length} de {items.length} {items.length === 1 ? 'trabajo' : 'trabajos'}</span>
              {expectedTotal !== null && chosen.length > 0 && <DiffBadge paid={paidTotal} expected={expectedTotal} />}
            </div>
            {ownerOwes !== null && chosen.length > 0 && (
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-[rgba(15,123,108,0.15)] pt-3 text-[13px] tabular-nums">
                <span className="text-[#787774]">Le pagas tú (su % del Flat Rate)</span>
                <span className="text-[16px] font-bold text-[#37352f]">{formatCurrency(ownerOwes)}</span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            {items.map((item, i) => (
              <ItemCard key={item.conf} item={item} company={company} target={target} onChange={patch => setItems(list => list.map((it, j) => (j === i ? { ...it, ...patch } : it)))} />
            ))}
          </div>

          {step.planChanges.length > 0 && (
            <label className="flex items-start gap-2.5 rounded-xl border border-[rgba(55,53,47,0.16)] p-3 text-[13px] text-[#37352f] touch-manipulation">
              <input type="checkbox" checked={learn} onChange={e => setLearn(e.target.checked)} className="mt-0.5 h-4 w-4" style={{ accentColor: PAY_ACCENT }} />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-semibold"><Percent className="h-3.5 w-3.5" />Usar los porcentajes de este reporte</span>
                <span className="mt-0.5 block text-[12px] text-[#787774]">
                  {step.planChanges.slice(0, 4).map(c => `${c.label} ${c.from === null ? 'nuevo' : percentLabel(c.from)} → ${percentLabel(c.to)}`).join(' · ')}
                  {step.planChanges.length > 4 ? ` · +${step.planChanges.length - 4}` : ''}
                </span>
                <span className="mt-0.5 block text-[11px] text-[#9b9a97]">Los trabajos que aún no te pagan se recalculan con estos porcentajes.</span>
              </span>
            </label>
          )}
          {error && <ErrorBox text={error} />}
        </div>
      )}

      {step.kind === 'done' && (
        <div className="space-y-3">
          {step.outcomes.some(o => o.ok) && (
            <Notice tone="ok" icon={<BadgeCheck className="h-4 w-4" />}>
              {(() => {
                const ok = step.outcomes.filter(o => o.ok)
                const created = ok.filter(o => o.ok && o.created).length
                return (
                  <>
                    <b>{ok.length} {ok.length === 1 ? 'trabajo' : 'trabajos'}</b> {target === 'driver' ? 'con lo que le toca a tu chofer' : 'quedaron cobrados'}
                    {created > 0 && <> ({created} {created === 1 ? 'nuevo' : 'nuevos'})</>}.
                    {step.planUpdated && <> Tus porcentajes se actualizaron.</>}
                  </>
                )
              })()}
            </Notice>
          )}
          {step.outcomes.filter(o => !o.ok).map(o => (
            <Notice key={o.conf} tone="warn" icon={<CircleAlert className="h-4 w-4" />}>
              <b className="font-mono">#{o.conf}</b>: {!o.ok && o.error}
            </Notice>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}
