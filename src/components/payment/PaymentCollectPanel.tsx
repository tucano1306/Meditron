'use client'

import { useState } from 'react'
import { Banknote, Briefcase, CalendarDays, Check, CheckCircle2, ChevronRight, History, Hourglass, Lock } from 'lucide-react'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import type { DateRange } from '@/lib/date-keys'
import { formatRange, shownColor } from '@/lib/display'
import { scheduledPeriod } from '@/lib/pay-schedule'
import { companyTip, isJobCounted, jobOwed, jobPay, jobTitle, methodLabel, newestJobFirst, type PaymentJob } from '@/lib/payment-jobs'
import { METHOD_ICONS } from './shared'
import { JobStatusPill } from './JobStatus'
import { countLabel, countsDays } from '@/lib/pay-companies'
import { isInOpenPeriod } from '@/lib/collect-summary'
import { coveredJobOf, type JobPayment } from '@/lib/job-payments'
import { floridaDateKey, scopeParam, useFetchData, type JobsResult } from './data'
import { JobPaymentSheet } from './JobPaymentSheet'
import { ReceivedPayments } from './ReceivedPayments'
import { HeroChip, HeroFigure, useShownWeek, WeekNav } from './WeekNav'

// Cobros: lo que te deben, gastos incluidos (el total está arriba, en la
// tarjeta azul). Aquí, lo de la semana que corre (lunes a domingo; las otras
// con las flechas, en la tarjeta morada que dice cuánto te deben de esa
// semana), por compañía y por periodo de pago, para cobrarlo. Regla de
// seguridad: solo queda cobrado con la foto del reporte de pago o del depósito:
// «te pagó» anota el pago con su foto (con todo lo que esa compañía te debe, de
// la semana que sea) y las de % del viaje se cobran con su reporte («Me
// pagaron»). No hay botón para marcar cobrado sin foto. Debajo de lo por
// cobrar, lo ya cobrado de esa semana: con los sin cerrar (el aviso de arriba)
// son los mismos trabajos que Trabajos, y nunca parece que falta una semana.
// Lo de semanas anteriores se avisa arriba para que no se olvide. Abajo, los
// pagos ya anotados.

interface CollectGroup {
  key: string
  /** null: trabajos de un cliente, sin compañía */
  companyId: string | null
  label: string
  color: string | null
  perDay: boolean
  /** Lo que te debe, de todas las semanas (con eso se anota su pago) */
  jobs: PaymentJob[]
  /** Lo ya cobrado de la semana que se ve */
  collected: PaymentJob[]
}

/**
 * Lo que falta por cobrar y lo cobrado de la semana, agrupado por compañía (o
 * por cliente si no tiene), con el trabajo más nuevo primero: así el periodo
 * en curso queda arriba. Cada trabajo va solo en el grupo de su compañía
 */
function groupJobs(pending: readonly PaymentJob[], collected: readonly PaymentJob[]): CollectGroup[] {
  const groups = new Map<string, CollectGroup>()
  const add = (job: PaymentJob, list: 'jobs' | 'collected') => {
    const key = job.companyId ? `company:${job.companyId}` : `client:${job.client ?? ''}`
    const group = groups.get(key) ?? {
      key,
      companyId: job.companyId,
      label: job.company?.name ?? job.client ?? 'Sin cliente',
      color: job.company?.color ?? null,
      perDay: countsDays(job.company?.payType),
      jobs: [],
      collected: [],
    }
    group[list].push(job)
    groups.set(key, group)
  }
  for (const job of [...pending].sort(newestJobFirst)) add(job, 'jobs')
  for (const job of [...collected].sort(newestJobFirst)) add(job, 'collected')
  // Primero las compañías, luego los clientes sueltos
  return [...groups.values()].sort((a, b) => Number(Boolean(b.color)) - Number(Boolean(a.color)))
}

interface PeriodGroup {
  key: string
  /** Periodo de pago de la compañía (null: sin frecuencia o antes de ponerla) */
  period: DateRange | null
  jobs: PaymentJob[]
}

/** Trabajos de una compañía repartidos en sus periodos de pago (ya vienen del más nuevo al más viejo) */
function groupByPeriod(jobs: PaymentJob[]): PeriodGroup[] {
  const groups: PeriodGroup[] = []
  for (const job of jobs) {
    const period = scheduledPeriod(job.company?.paySchedules ?? [], job.date)
    const key = period?.start ?? 'none'
    const group = groups.find(g => g.key === key)
    if (group) group.jobs.push(job)
    else groups.push({ key, period, jobs: [job] })
  }
  return groups
}

/** Lo que ya toca pagar (periodos cerrados o sin periodo); si todo sigue en curso, todo */
function payableNow(jobs: readonly PaymentJob[], today: string): readonly PaymentJob[] {
  const due = jobs.filter(job => !isInOpenPeriod(job, today))
  return due.length > 0 ? due : jobs
}

/** Cómo se cobró: con un pago anotado o con el reporte de pago (los dos con su foto) */
function collectedHow(job: PaymentJob, paidOn: ReadonlyMap<string, string>): string {
  if (job.jobPaymentId) {
    const day = paidOn.get(job.jobPaymentId)
    return day ? `Con el pago del ${formatKeyShort(day)}` : 'Con un pago anotado'
  }
  if (job.fare && (job.fare.reconciledAt !== null || job.fare.paidTotal !== null)) return 'Con el reporte de pago'
  return job.paidAt ? `Cobrado el ${formatKeyShort(floridaDateKey(job.paidAt))}` : 'Cobrado'
}

/**
 * Un trabajo en Cobros: lo que te deben (o te pagaron) por él, gastos
 * incluidos. Debajo, el pago y los gastos por separado: el pago es lo mismo
 * que dice su tarjeta en Trabajos (sin la propina cash, que ya la tienes)
 */
function CollectJobCard({ job, onOpen, how }: {
  readonly job: PaymentJob
  readonly onOpen: (job: PaymentJob) => void
  /** Ya cobrado: cómo se cobró */
  readonly how?: string
}) {
  const owed = jobOwed(job)
  const pay = jobPay(job)
  // La propina que paga la compañía (total del día) no es un gasto
  const tip = companyTip(job)
  const extras = owed - pay - tip
  const title = jobTitle(job)
  const collected = how !== undefined
  return (
    <button
      type="button"
      onClick={() => onOpen(job)}
      data-collect-job-id={job.id}
      data-collected={collected ? 'true' : 'false'}
      className="group block w-full rounded-2xl border border-ink/[0.09] bg-white px-4 py-3.5 text-left shadow-sm transition-[transform,box-shadow,border-color] duration-150 hover:-translate-y-0.5 hover:border-ink/[0.18] hover:shadow-md touch-manipulation active:scale-[0.99]"
    >
      <div className="flex min-h-[48px] items-center gap-3.5">
        <div className="flex w-[72px] flex-shrink-0 flex-col justify-center border-r border-ink/[0.08] pr-2.5 text-[12px] leading-snug tabular-nums text-ink-2">
          <span className="text-[13px] font-semibold text-ink">{formatKeyShort(job.date)}</span>
          <span>{formatTime12(job.startTime)}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {job.company && <span className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} aria-hidden />}
            <span className="line-clamp-2 break-words text-[15px] font-semibold leading-snug text-ink">{title}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {job.jobNumber && title !== `Trabajo #${job.jobNumber}` && (
              <span className="rounded-md bg-brand px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">#{job.jobNumber}</span>
            )}
            {job.paymentMethod && (
              <span className="inline-flex items-center gap-1 rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[11px] text-ink-2">
                {METHOD_ICONS[job.paymentMethod]}
                {methodLabel(job.paymentMethod)}
              </span>
            )}
            {/* Cobrado de antes sin cerrar: como en Trabajos, no cuenta hasta cerrarlo */}
            {collected && !isJobCounted(job) && <JobStatusPill closed={false} small />}
          </div>
        </div>
        <div className="flex flex-shrink-0 flex-col items-end gap-0.5">
          <span className={`text-[18px] font-bold tabular-nums ${collected ? 'text-emerald-700' : 'text-amber-700'}`}>{formatCurrency(owed)}</span>
          {/* El pago (lo mismo que en Trabajos) y los gastos que te devuelven */}
          {(extras > 0.004 || tip > 0.004) && (
            <span data-pay-split className="flex flex-col items-end text-[11px] leading-snug tabular-nums text-ink-2">
              <span>Pago {formatCurrency(pay)}</span>
              {tip > 0.004 && <span>Propinas {formatCurrency(tip)}</span>}
              {extras > 0.004 && <span>Gastos {formatCurrency(extras)}</span>}
            </span>
          )}
        </div>
      </div>
      {/* Cómo se cobró, a lo ancho para que se lea entero */}
      {collected && (
        <div className="mt-2.5 flex items-center gap-1.5 border-t border-ink/[0.07] pt-2 text-[12px] font-semibold text-emerald-700">
          <Check className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
          <span data-collected-how className="min-w-0 truncate">{how}</span>
        </div>
      )}
    </button>
  )
}

/**
 * Trabajos por cobrar que siguen en curso: no se deben todavía, así que no
 * están en Cobros. Se avisan aquí para que no parezca que se perdieron; al
 * tocarlos se abre el trabajo, donde se cierra.
 */
function OpenJobsNotice({ jobs, onOpen }: { readonly jobs: readonly PaymentJob[]; readonly onOpen: (job: PaymentJob) => void }) {
  if (jobs.length === 0) return null
  const one = jobs.length === 1
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
      <div className="flex items-start gap-2.5">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
          <Lock className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[14px] font-bold text-amber-900">{one ? '1 trabajo sin cerrar' : `${jobs.length} trabajos sin cerrar`}</p>
          <p className="text-[12px] text-amber-800">
            {one ? 'Sigue en curso, por eso no está aquí. Ábrelo y toca «Cerrar trabajo» para cobrarlo.' : 'Siguen en curso, por eso no están aquí. Ábrelos y toca «Cerrar trabajo» para cobrarlos.'}
          </p>
        </div>
      </div>
      <div className="mt-2.5 space-y-1.5">
        {[...jobs].sort(newestJobFirst).map(job => (
          <button
            key={job.id}
            type="button"
            onClick={() => onOpen(job)}
            data-open-job-id={job.id}
            className="flex w-full items-center gap-2.5 rounded-xl bg-white px-3 py-2.5 text-left shadow-sm ring-1 ring-amber-200/70 hover:ring-amber-300 touch-manipulation"
          >
            {job.company && <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold text-ink">{jobTitle(job)}</span>
              <span className="block text-[12px] tabular-nums text-ink-2">
                {formatKeyShort(job.date)} · {formatTime12(job.startTime)}{job.jobNumber ? ` · #${job.jobNumber}` : ''}
              </span>
            </span>
            <span className="flex-shrink-0 text-[15px] font-bold tabular-nums text-ink">{formatCurrency(jobOwed(job))}</span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
          </button>
        ))}
      </div>
    </section>
  )
}

/** Todos de compañías que pagan por día o anotan el total del día: se cuentan días */
function allPerDay(jobs: readonly PaymentJob[]): boolean {
  return jobs.length > 0 && jobs.every(job => countsDays(job.company?.payType))
}

/** Cuántos: trabajos o, si todos son de compañías que se cuentan por día, días */
function unitsOf(jobs: readonly PaymentJob[]): number {
  return allPerDay(jobs) ? new Set(jobs.map(job => `${job.companyId}:${job.date}`)).size : jobs.length
}

/** "3 trabajos" o, si todos son de compañías que pagan por día, "2 días" */
function owedCount(jobs: readonly PaymentJob[]): string {
  return countLabel(unitsOf(jobs), allPerDay(jobs))
}

/** "3 trabajos cobrados" o, si todos son de compañías que pagan por día, "2 días cobrados" */
function collectedCount(jobs: readonly PaymentJob[]): string {
  return `${owedCount(jobs)} ${unitsOf(jobs) === 1 ? 'cobrado' : 'cobrados'}`
}

/**
 * Lo ya cobrado de una compañía en la semana que se ve, debajo de lo por
 * cobrar: así esa semana trae los mismos trabajos que Trabajos. Cada uno se
 * cobró con la foto de su pago o de su reporte; si no te lo pagaron, vuelve a
 * por cobrar al abrirlo.
 */
function CollectedJobs({ jobs, paidOn, onOpen }: {
  readonly jobs: readonly PaymentJob[]
  /** Día de cada pago anotado (por id) */
  readonly paidOn: ReadonlyMap<string, string>
  readonly onOpen: (job: PaymentJob) => void
}) {
  // Como en Trabajos, uno sin cerrar sale en la lista pero no en la cuenta
  const counted = jobs.filter(isJobCounted)
  const total = counted.reduce((sum, job) => sum + jobOwed(job), 0)
  return (
    <div className="space-y-2" data-collected>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1 pt-1">
        <span data-collected-head className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
          <CheckCircle2 className="h-3 w-3 flex-shrink-0" aria-hidden />
          <span>Cobrados · {owedCount(counted)} · {formatCurrency(total)}</span>
        </span>
      </div>
      {jobs.map(job => <CollectJobCard key={job.id} job={job} onOpen={onOpen} how={collectedHow(job, paidOn)} />)}
    </div>
  )
}

/**
 * Lo por cobrar de antes de la semana que se ve: no sale en la lista, pero se
 * avisa para que no se olvide. Tocarlo lleva a la semana más nueva que tiene algo.
 */
function EarlierNotice({ owed, open, onShow }: {
  readonly owed: readonly PaymentJob[]
  /** Sin cerrar (no se deben todavía) */
  readonly open: readonly PaymentJob[]
  readonly onShow: (day: string) => void
}) {
  const all = [...owed, ...open]
  if (all.length === 0) return null
  const total = owed.reduce((sum, job) => sum + jobOwed(job), 0)
  const newest = all.reduce((latest, job) => (job.date > latest ? job.date : latest), all[0].date)
  const parts = [
    ...(owed.length > 0 ? [`${owedCount(owed)} por cobrar · ${formatCurrency(total)}`] : []),
    ...(open.length > 0 ? [`${open.length} sin cerrar`] : []),
  ]
  return (
    <button
      type="button"
      onClick={() => onShow(newest)}
      className="flex w-full items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-3 text-left shadow-sm transition-[border-color,transform] hover:border-amber-300 touch-manipulation active:scale-[0.99]"
    >
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
        <History className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold text-amber-900">De semanas anteriores</span>
        <span className="block text-[12px] tabular-nums text-amber-800">{parts.join(' · ')}</span>
      </span>
      <span className="flex flex-shrink-0 items-center gap-0.5 text-[12px] font-semibold text-amber-800">
        Ver <ChevronRight className="h-4 w-4" />
      </span>
    </button>
  )
}

/** Lo que está por cobrar de una compañía: anotar el pago (con su foto) cuando llega */
function RegisterPaymentButton({ name, onClick }: { readonly name: string; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      data-guide="collect-mark"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-2xl bg-brand-gradient px-4 py-3.5 text-left text-white shadow-hero transition-[filter,transform] hover:brightness-110 touch-manipulation active:scale-[0.99]"
    >
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-white/20">
        <Banknote className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-bold">¿Te pagó {name}?</span>
        <span className="block text-[12px] text-white/80">Con la foto del reporte de pago o del depósito</span>
      </span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-white/80" />
    </button>
  )
}

/** Hoja del pago: uno nuevo de una compañía o uno ya anotado */
type PaymentSheetState = { readonly kind: 'new'; readonly group: CollectGroup } | { readonly kind: 'edit'; readonly payment: JobPayment }

interface PaymentCollectPanelProps {
  /** Compañía que se ve (NO_COMPANY = sin compañía); null = todas */
  readonly scope: string | null
  readonly refreshKey: number
  /** Trabajos por cobrar que ya cuentan (cerrados); null mientras llegan */
  readonly jobs: PaymentJob[] | null
  /** Por cobrar pero todavía en curso (se avisan para cerrarlos) */
  readonly openJobs?: readonly PaymentJob[]
  readonly onOpen: (job: PaymentJob) => void
  /** Abre el trabajo completo (ahí se cierra) */
  readonly onOpenJob: (job: PaymentJob) => void
  /** Se anotó (o se quitó) un pago; `undo` lo revierte */
  readonly onChanged: (message: string, undo?: () => Promise<void>) => void
}

export function PaymentCollectPanel({ scope, refreshKey, jobs, openJobs = [], onOpen, onOpenJob, onChanged }: PaymentCollectPanelProps) {
  const today = getFloridaDateString()
  const { data: payments } = useFetchData<JobPayment[]>(`/api/payment/payments?r=${refreshKey}${scopeParam(scope)}`, scope ?? 'all')
  const [sheet, setSheet] = useState<PaymentSheetState | null>(null)
  // Solo la semana que corre (lunes a domingo); las otras, con las flechas
  const { week, isThisWeek, show } = useShownWeek(today)
  // Lo ya cobrado de esa semana (de la compañía que se ve): con lo por cobrar y
  // lo sin cerrar, los mismos trabajos que Trabajos
  const { data: collectedData } = useFetchData<JobsResult>(
    `/api/payment/jobs?status=paid&from=${week.start}&to=${week.end}&r=${refreshKey}${scopeParam(scope)}`,
    scope ?? 'all',
  )

  if (!jobs) {
    return <div className="h-48 rounded-xl border border-ink/[0.09] bg-white animate-pulse" />
  }

  const pendingOf = (companyId: string | null) => jobs.filter(job => companyId !== null && job.companyId === companyId).map(coveredJobOf)
  const closeSheet = () => setSheet(null)
  const saved = (message: string, undo?: () => Promise<void>) => {
    setSheet(null)
    onChanged(message, undo)
  }
  const received = (
    <>
      <ReceivedPayments payments={payments ?? []} showCompany={scope === null} onOpen={payment => setSheet({ kind: 'edit', payment })} />
      {sheet?.kind === 'new' && (
        <JobPaymentSheet
          company={{ id: sheet.group.companyId, name: sheet.group.label, perDay: sheet.group.perDay }}
          editing={null}
          pending={sheet.group.jobs.map(coveredJobOf)}
          preselected={payableNow(sheet.group.jobs, today).map(job => job.id)}
          defaultMethod={sheet.group.jobs[0].paymentMethod}
          onClose={closeSheet}
          onSaved={saved}
        />
      )}
      {sheet?.kind === 'edit' && (
        <JobPaymentSheet
          company={{ id: sheet.payment.companyId, ...(sheet.payment.company ?? { name: 'la compañía', perDay: false }) }}
          editing={sheet.payment}
          pending={pendingOf(sheet.payment.companyId)}
          onClose={closeSheet}
          onSaved={saved}
        />
      )}
    </>
  )

  const allCollected = (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-6 py-10 text-center">
      <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500 animate-pop-in" />
      <p className="mt-3 text-[16px] font-bold text-emerald-900">Todo cobrado</p>
      <p className="mt-1 text-[13px] text-emerald-800/80">
        Cuando guardes un trabajo como “por cobrar”, aparecerá aquí para que no se te olvide.
      </p>
    </div>
  )

  const inWeek = (job: PaymentJob) => job.date >= week.start && job.date <= week.end
  const weekJobs = jobs.filter(inWeek)
  const weekOwed = weekJobs.reduce((sum, job) => sum + jobOwed(job), 0)
  // Lo cobrado de la semana (mientras llega el de otra semana, nada de la anterior)
  const weekCollected = (collectedData?.jobs ?? []).filter(job => inWeek(job) && job.paymentStatus === 'paid')
  const countedCollected = weekCollected.filter(isJobCounted)
  const collectedTotal = countedCollected.reduce((sum, job) => sum + jobOwed(job), 0)
  const paidOn = new Map((payments ?? []).map(payment => [payment.id, payment.paidOn]))
  // Cada compañía con todo lo que te debe (para anotar su pago) y lo de la semana que se ve
  const groups = groupJobs(jobs, weekCollected)
    .map(group => ({
      group,
      shown: group.jobs.filter(inWeek),
      // Las de % del viaje se cobran con su reporte de pago
      canRegister: group.companyId !== null && group.jobs.length > 0 && group.jobs[0].company?.payType !== 'fare_share',
    }))
    .filter(({ group, shown, canRegister }) => shown.length > 0 || group.collected.length > 0 || canRegister)

  return (
    <div className="space-y-4">
      {/* La semana en grande: cuánto te deben de ella y de cuántos trabajos */}
      <WeekNav start={week.start} today={today} onChange={show}>
        <HeroFigure key={week.start} amount={weekOwed}>
          {weekJobs.length > 0 ? (
            <>
              <HeroChip tone="amber" icon={Hourglass}>por cobrar</HeroChip>
              <HeroChip icon={allPerDay(weekJobs) ? CalendarDays : Briefcase}>{owedCount(weekJobs)}</HeroChip>
            </>
          ) : (
            <HeroChip tone="emerald" icon={CheckCircle2}>Nada por cobrar {isThisWeek ? 'esta semana' : 'en esa semana'}</HeroChip>
          )}
          {countedCollected.length > 0 && (
            <HeroChip icon={Check}>{collectedCount(countedCollected)} · {formatCurrency(collectedTotal)}</HeroChip>
          )}
        </HeroFigure>
      </WeekNav>

      <EarlierNotice owed={jobs.filter(job => job.date < week.start)} open={openJobs.filter(job => job.date < week.start)} onShow={show} />
      <OpenJobsNotice jobs={openJobs.filter(inWeek)} onOpen={onOpenJob} />

      {/* Nada por cobrar en ninguna semana ni cobrado en esta */}
      {groups.length === 0 && jobs.length === 0 ? allCollected : groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-ink/[0.18] bg-white px-6 py-8 text-center">
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-500" />
          <p className="mt-2 text-[15px] font-semibold text-ink">Nada por cobrar {isThisWeek ? 'esta semana' : 'en esa semana'}</p>
          <p className="mt-1 text-[13px] text-ink-2">Lo de otras semanas se ve con las flechas{jobs.some(job => job.date < week.start) ? ' o tocando «De semanas anteriores»' : ''}.</p>
        </div>
      ) : (
        /* Por compañía o cliente */
        groups.map(({ group, shown, canRegister }) => {
          const { key, label, color, perDay, collected } = group
          const subtotal = shown.reduce((sum, j) => sum + jobOwed(j), 0)
          const units = perDay ? new Set(shown.map(j => j.date)).size : shown.length
          return (
            <section key={key} className="space-y-2">
              <div className="flex items-center justify-between gap-2 px-1">
                {/* El nombre entero y, debajo, lo de la semana */}
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2 text-[13px] font-bold text-ink">
                    {color && <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
                    <span className="truncate">{label}</span>
                  </div>
                  {shown.length > 0 ? (
                    <div className={`text-[12px] tabular-nums text-ink-2 ${color ? 'pl-[18px]' : ''}`}>{formatCurrency(subtotal)}{color ? ` · ${countLabel(units, perDay)}` : ''}</div>
                  ) : collected.length > 0 && (
                    <div className={`text-[12px] text-emerald-700 ${color ? 'pl-[18px]' : ''}`}>Nada por cobrar {isThisWeek ? 'esta semana' : 'en esa semana'}</div>
                  )}
                </div>
              </div>
              {/* El pago puede cubrir trabajos de cualquier semana: ahí van todos los que te debe */}
              {canRegister && <RegisterPaymentButton name={label} onClick={() => setSheet({ kind: 'new', group })} />}
              {shown.length === 0 ? (
                collected.length === 0 && <p className="px-1 text-[13px] text-ink-2">Nada por cobrar {isThisWeek ? 'esta semana' : 'en esa semana'}.</p>
              ) : groupByPeriod(shown).map(({ key: periodKey, period, jobs: periodJobs }, _index, periods) => (
                <div key={periodKey} className="space-y-2">
                  {/* Con frecuencia de pago: cada periodo con su estado */}
                  {(period || periods.length > 1) && (
                    <div className="flex items-center gap-1.5 px-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                      <CalendarDays className="h-3 w-3" />
                      {period ? formatRange(period.start, period.end) : 'Anteriores'}
                      {period && (period.end >= today
                        ? <span className="normal-case tracking-normal text-amber-700">· en curso, cierra el {formatKeyShort(period.end)}</span>
                        : <span className="normal-case tracking-normal">· cerrado</span>)}
                    </div>
                  )}
                  {periodJobs.map(job => <CollectJobCard key={job.id} job={job} onOpen={onOpen} />)}
                </div>
              ))}
              {collected.length > 0 && <CollectedJobs jobs={collected} paidOn={paidOn} onOpen={onOpen} />}
            </section>
          )
        })
      )}

      {received}
    </div>
  )
}
