'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Check, ChevronRight, Plus, Undo2 } from 'lucide-react'
import { PaymentTimer } from '@/components/PaymentTimer'
import { AppTopBar } from '@/components/AppTopBar'
import { InstallPWA } from '@/components/InstallPWA'
import { APP_TAB_TRIGGER, APP_TABS_LIST, AppTabContent, appTabColor, SECTION_COLORS, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TabBriefcase, TabChart, TabFuel, TabHourglass, TabReceipt, TabSearch, TabTips } from '@/components/ui/tab-icons'
import { PaymentSummaryCards } from '@/components/payment/PaymentSummaryCards'
import { CollectSummaryCard } from '@/components/payment/CollectSummaryCard'
import { TripReminderCard } from '@/components/fuel/TripReminderCard'
import { DutyButton } from '@/components/duty/DutyButton'
import { PeriodSheet, periodKey, type PeriodKind } from '@/components/payment/PeriodSheet'
import { PaymentJobsPanel } from '@/components/payment/PaymentJobsPanel'
import type { SheetMode } from '@/components/payment/PaymentJobSheet'
import { FareActions } from '@/components/fare/FareActions'
import { SharedJobSheet } from '@/components/fare/SharedJobSheet'
import { UpcomingJobs } from '@/components/dispatch/UpcomingJobs'
import { startedText } from '@/components/dispatch/format'
import { useJobFocus } from '@/lib/job-focus'
import type { StartedJob, UpcomingJobView } from '@/lib/dispatch-store'
import { useSharedCaptures } from '@/hooks/useSharedCaptures'
// Lo que no se ve al abrir se baja aparte y se precarga después
import {
  CashTipsPanel, DayTotalSheet, FareImportSheet, FuelPanel, PayCompanyManager, PayCompanyMenu, PaymentCollectPanel, PaymentInsightsPanel,
  PaymentJobSheet, PaymentSearchPanel, PAYMENT_PRELOADS, ExpensesTab,
} from '@/components/payment/lazy'
import { usePreloadOnIdle } from '@/hooks/usePreloadOnIdle'
import { useSwipeTabs } from '@/hooks/useSwipeTabs'
import { GuideCard } from '@/components/guide/GuideCard'
import { scopeParam, useFetchData, type JobsResult, type PaymentSummary } from '@/components/payment/data'
import { isCoveredByDayPay, isJobCounted, jobEarned, ratePerHour, viewTotals, type PaymentJob } from '@/lib/payment-jobs'
import { useTipsView } from '@/hooks/useTipsView'
import type { PayCompany } from '@/lib/pay-companies'
import { NO_COMPANY } from '@/lib/payment-search'
import { formatCurrency } from '@/lib/utils'
import { useProfile } from '@/hooks/useProfile'
import { offersDrivingTools } from '@/lib/work-profiles'

type Tab = 'jobs' | 'collect' | 'insights' | 'search' | 'fuel' | 'expenses' | 'tips'

/** Compañía elegida la última vez (se propone al iniciar el siguiente trabajo) */
const COMPANY_KEY = 'meditron_pay_company'

function savedCompanyId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return localStorage.getItem(COMPANY_KEY)
  } catch {
    return null
  }
}

/** Al abrir: la compañía del aviso que se tocó (?company=) o, si no, la guardada */
function initialCompanyId(): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(globalThis.location.search).get('company') || savedCompanyId()
}

function pickCompanyId(companies: PayCompany[] | null, selected: string | null): string | null {
  if (selected === '') return null
  if (!companies) return selected
  if (selected && companies.some(c => c.id === selected)) return selected
  return companies.find(c => !c.archived)?.id ?? null
}

/** La hoja se vuelve a montar al cambiar de trabajo */
function sheetKey(sheet: SheetMode): string {
  if (sheet.kind === 'create') return 'create'
  if (sheet.kind === 'move') return `move:${sheet.jobs.map(j => j.id).join(',')}`
  return sheet.job.id
}

interface Toast {
  text: string
  undo?: () => Promise<void>
  job?: PaymentJob
  /** Trabajo de una compañía de % sin su captura: botón para subirla */
  uploadFor?: PaymentJob
}

/** Pestañas de Por Pago; Gasolina y Gastos solo para quien maneja */
const TABS: readonly { value: Tab; label: string; Icon: typeof TabBriefcase; driving?: boolean }[] = [
  { value: 'jobs', label: 'Trabajos', Icon: TabBriefcase },
  { value: 'collect', label: 'Cobros', Icon: TabHourglass },
  { value: 'insights', label: 'Resumen', Icon: TabChart },
  { value: 'search', label: 'Buscar', Icon: TabSearch },
  { value: 'fuel', label: 'Gasolina', Icon: TabFuel, driving: true },
  { value: 'expenses', label: 'Gastos', Icon: TabReceipt, driving: true },
  { value: 'tips', label: 'Propinas', Icon: TabTips },
]

export default function PaymentDashboardPage() {
  const router = useRouter()
  const { status } = useSession()
  usePreloadOnIdle(PAYMENT_PRELOADS)
  const [refreshKey, setRefreshKey] = useState(0)
  const [tab, setTab] = useState<Tab>('jobs')
  const profile = useProfile()
  // Gasolina es para quien maneja; sin tipo de trabajo (cuentas de antes) se ve como siempre
  const showFuel = !profile || offersDrivingTools(profile.workType)
  // Las pestañas a la vista, en orden: también se cambian deslizando el dedo
  const visibleTabs = TABS.filter(t => showFuel || !t.driving)
  const { areaRef: swipeAreaRef, panelRef: swipePanelRef } = useSwipeTabs(visibleTabs.map(t => t.value), tab, setTab)
  const [sheet, setSheet] = useState<SheetMode | null>(null)
  // El total de un día en una compañía de «Total del día» (como Lyft): el día y su total si ya está
  const [dayTotal, setDayTotal] = useState<{ companyId: string; date: string; job: PaymentJob | null } | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  // Compañías: la elegida para el próximo trabajo y la hoja para configurarlas
  const [companiesKey, setCompaniesKey] = useState(0)
  const [selectedCompany, setSelectedCompany] = useState<string | null>(initialCompanyId)
  const [manager, setManager] = useState<{ create: boolean; editId?: string } | null>(null)
  // La compañía que se mantuvo presionada: su menú (configurar o borrar)
  const [companyMenu, setCompanyMenu] = useState<string | null>(null)
  // El trabajo que se acaba de comenzar: Trabajos lo trae al centro de la pantalla
  const [focusJob, setFocusJob] = useState<{ id: string; nonce: number } | null>(null)
  // Texto con el que se abre Buscar desde la búsqueda rápida de Trabajos
  const [searchSeed, setSearchSeed] = useState<{ q: string; nonce: number } | null>(null)
  // Trabajo de una compañía de % al que se le sube la captura (al terminar el cronómetro)
  const [fareUpload, setFareUpload] = useState<PaymentJob | null>(null)
  // La captura de un trabajo compartida desde su app (menú «Compartir» del teléfono)
  const { files: sharedFiles, clear: clearShared } = useSharedCaptures(status === 'authenticated')
  // Tarjeta Hoy, Semana o Mes que se tocó: su detalle
  const [period, setPeriod] = useState<PeriodKind | null>(null)

  const { data: companies, error: companiesError } = useFetchData<PayCompany[]>(status === 'authenticated' ? `/api/payment/companies?r=${companiesKey}-${refreshKey}` : null)
  // Siempre hay una compañía elegida: la guardada o, si no hay o ya no existe,
  // la primera activa. '' = un trabajo en curso que se empezó sin compañía.
  const companyId = pickCompanyId(companies, selectedCompany)
  // Todo lo que se ve (totales, avisos, trabajos, cobros, resumen y búsqueda) es
  // solo de la compañía elegida; sin compañías, de todo. Se espera a saber cuál
  // es para no mostrar nunca lo de otra.
  const scopeReady = companies !== null || companiesError
  const scope = selectedCompany === '' ? NO_COMPANY : companyId
  const scopeKey = scope ?? 'all'
  const { data: summary } = useFetchData<PaymentSummary>(
    status === 'authenticated' && scopeReady ? `/api/payment/summary?r=${refreshKey}${scopeParam(scope)}` : null,
    scopeKey,
  )
  // Lo por cobrar (con gastos) se pide al abrir Cobros: lo usan la tarjeta de arriba y la lista.
  // Uno en curso no se debe todavía: aparece cuando se cierre.
  const { data: pendingData } = useFetchData<JobsResult>(
    status === 'authenticated' && scopeReady && tab === 'collect' ? `/api/payment/jobs?status=pending&r=${refreshKey}${scopeParam(scope)}` : null,
    scopeKey,
  )
  const pendingJobs = pendingData ? pendingData.jobs.filter(isJobCounted) : null
  // Los que siguen en curso se avisan en Cobros (para cerrarlos y cobrarlos)
  const openPendingJobs = pendingData ? pendingData.jobs.filter(job => !isJobCounted(job)) : []
  // El promedio por hora con que se compara cada trabajo, con o sin la propina cash (como el interruptor)
  const withTips = useTipsView() === 'with'
  const averageRate = summary ? viewTotals(summary.month, withTips).rate : undefined

  const changeCompany = useCallback((id: string | null) => {
    setSelectedCompany(id)
    try {
      if (id) localStorage.setItem(COMPANY_KEY, id)
      else localStorage.removeItem(COMPANY_KEY)
    } catch { /* sin almacenamiento */ }
  }, [])

  // «Ver trabajo» en el pantallazo de un aviso: la compañía de ese trabajo (la
  // suya, nunca otra) y el trabajo abierto en Próximos. Como al abrir la
  // pantalla con ?company=: elegida para esta vez, sin cambiar la guardada
  const jobFocus = useJobFocus(setSelectedCompany)

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login')
  }, [status, router])

  // Los avisos se van solos
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 7000)
    return () => clearTimeout(id)
  }, [toast])

  const refresh = useCallback(() => setRefreshKey(k => k + 1), [])

  // El trabajo que se comenzó ya se centró; si no aparece en la lista (ya
  // estaba en otra semana), se deja de buscar, así no salta después
  const clearFocusJob = useCallback(() => setFocusJob(null), [])
  useEffect(() => {
    if (!focusJob) return
    const id = setTimeout(() => setFocusJob(null), 10_000)
    return () => clearTimeout(id)
  }, [focusJob])

  const handleChanged = useCallback((text: string, undo?: () => Promise<void>) => {
    refresh()
    setToast({ text, undo })
  }, [refresh])

  // Se borró o se archivó la compañía del menú. Si era la elegida, se elige otra
  // que sigue en la lista (solo se ve lo de esa; nada pasa de una a otra)
  const menuCompany = companyMenu ? companies?.find(c => c.id === companyMenu) : undefined
  const companyGone = (id: string, text: string) => {
    setCompanyMenu(null)
    if (companyId === id) changeCompany(companies?.find(c => !c.archived && c.id !== id)?.id ?? null)
    setCompaniesKey(k => k + 1)
    handleChanged(text)
  }

  const handleTimerComplete = useCallback((job: PaymentJob | null) => {
    refresh()
    // Terminó un trabajo empezado sin compañía: el próximo vuelve a tener una
    setSelectedCompany(prev => (prev === '' ? savedCompanyId() : prev))
    if (!job) {
      setToast({ text: 'Trabajo guardado' })
      return
    }
    const earned = jobEarned(job)
    if (job.company?.payType === 'fare_share' && !job.fare) {
      setToast({ text: 'Trabajo guardado · sube la captura para calcular tu pago', uploadFor: job })
      return
    }
    if (isCoveredByDayPay(job) && earned === 0) {
      setToast({ text: `Guardado · el pago de hoy con ${job.company?.name ?? 'la compañía'} ya estaba anotado`, job })
      return
    }
    setToast({ text: `Trabajo guardado · ${formatCurrency(earned)} · ${formatCurrency(ratePerHour(earned, job.duration))}/h`, job })
  }, [refresh])

  // Empezó un trabajo que llegó por correo (al tocar Comenzar, o solo a su hora
  // con «Comenzar solos a su hora»): ya está en curso en Trabajos, y la app
  // lleva hasta su tarjeta (en grande, en el medio de la pantalla)
  const handleUpcomingStarted = async (started: StartedJob, upcoming: Pick<UpcomingJobView, 'jobNumber'>, auto: boolean) => {
    refresh()
    setTab('jobs')
    setFocusJob(prev => ({ id: started.entryId, nonce: (prev?.nonce ?? 0) + 1 }))
    const text = startedText(upcoming.jobNumber, started, auto)
    try {
      const res = await fetch(`/api/payment/jobs/${encodeURIComponent(started.entryId)}`)
      const json = await res.json()
      setToast({ text, job: json.success ? json.data as PaymentJob : undefined })
    } catch {
      setToast({ text })
    }
  }

  const goToCollect = () => {
    setTab('collect')
    tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const openSearch = (q: string) => {
    setSearchSeed(prev => ({ q, nonce: (prev?.nonce ?? 0) + 1 }))
    setTab('search')
    tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  if (status !== 'authenticated') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-brand border-t-transparent" />
      </div>
    )
  }

  const pendingCount = summary?.pending.count ?? 0
  // Con varias compañías, las cuentas de la semana empiezan en la elegida (con una sola, son de todo)
  const separateCompanies = scope === NO_COMPANY || (companies?.length ?? 0) > 1
  const scopeName = scope && separateCompanies ? companies?.find(c => c.id === scope)?.name ?? 'Sin compañía' : null
  // Compañía elegida que paga un % del viaje: sus acciones van arriba
  const fareCompany = companies?.find(c => c.id === companyId && c.payType === 'fare_share' && c.fare && !c.archived) ?? null
  // Trip del día: solo con las compañías que lo registran (el chofer paga su gasolina)
  const hasTripCompany = companies?.some(c => c.tripMeter && !c.archived) ?? false
  const tripCompany = companies?.find(c => c.id === companyId && c.tripMeter && !c.archived) ?? null
  // Sin cronómetro, "Agregar trabajo" va en el lugar del cronómetro
  const timerOff = companies?.find(c => c.id === companyId)?.timerEnabled === false
  const companyOfJob = (job: PaymentJob) => companies?.find(c => c.id === job.companyId && c.fare) ?? null
  // Compañía de «Total del día»: cada día se anota con su total, no como un trabajo
  const dayTotalCompanyOf = (id: string | null | undefined) => companies?.find(c => c.id === id && c.payType === 'daily_total') ?? null
  const selectedDayTotal = dayTotalCompanyOf(companyId)
  // Lo que se ve es de esa compañía: las cuentas dicen días, no trabajos
  const countsDays = selectedDayTotal !== null && scope === selectedDayTotal.id
  // Ver un total del día (desde Trabajos, Resumen, Buscar…) abre su hoja; agregar uno con esa compañía elegida, también
  let dayTotalSheet: { company: PayCompany; date: string | undefined; job: PaymentJob | null; fromSheet: boolean } | null = null
  if (dayTotal) {
    const company = dayTotalCompanyOf(dayTotal.companyId)
    if (company) dayTotalSheet = { company, date: dayTotal.date, job: dayTotal.job, fromSheet: false }
  } else if (sheet?.kind === 'view') {
    const company = dayTotalCompanyOf(sheet.job.companyId)
    if (company) dayTotalSheet = { company, date: undefined, job: sheet.job, fromSheet: true }
  } else if (sheet?.kind === 'create' && !sheet.prefill && selectedDayTotal) {
    dayTotalSheet = { company: selectedDayTotal, date: undefined, job: null, fromSheet: true }
  }
  const closeDayTotal = () => {
    setDayTotal(null)
    if (dayTotalSheet?.fromSheet) setSheet(null)
  }

  return (
    <div className="min-h-[100dvh] bg-canvas font-notion">
      {/* Barra superior: el logo y el título llevan al inicio */}
      <AppTopBar mode="payment" />

      <main className="mx-auto max-w-3xl space-y-5 px-4 pb-16 pt-6">
        {/* Guía para empezar: la misión que sigue */}
        {/* On duty / off duty: con la compañía que registra el Trip, la bomba ⛽ y el Trip */}
        {showFuel && <DutyButton tripCompany={tripCompany} onChanged={handleChanged} />}

        <GuideCard compact companyMode="payment" />

        {/* La foto del Trip del día: al terminar un trabajo o la que faltó ayer */}
        {showFuel && hasTripCompany && <TripReminderCard refreshKey={refreshKey} onChanged={handleChanged} />}

        <PaymentTimer
          onComplete={handleTimerComplete}
          companies={companies}
          companyId={companyId}
          onCompanyChange={changeCompany}
          onManageCompanies={create => setManager({ create: Boolean(create) })}
          onEditCompany={id => setManager({ create: false, editId: id })}
          onCompanyMenu={setCompanyMenu}
          onAddJob={fareCompany ? undefined : () => setSheet({ kind: 'create' })}
          onDayTotal={(date, job) => { if (companyId) setDayTotal({ companyId, date, job }) }}
          refreshKey={refreshKey}
        />

        {/* Los trabajos de esta compañía que llegaron por correo: Comenzar */}
        <UpcomingJobs
          mode="payment"
          companyId={companyId}
          companyName={companies?.find(c => c.id === companyId)?.name ?? null}
          refreshKey={refreshKey}
          onStarted={(started, upcoming, auto) => { void handleUpcomingStarted(started, upcoming, auto) }}
          focus={jobFocus}
        />

        {/* Compañía de % del viaje: subir cada trabajo y el reporte de pago */}
        {fareCompany ? (
          <FareActions
            company={fareCompany}
            onChanged={(text, job) => { refresh(); setToast({ text, job }) }}
          />
        ) : !timerOff && (
          /* Un trabajo hecho sin cronómetro */
          <button
            type="button"
            data-guide="add-job"
            onClick={() => setSheet({ kind: 'create' })}
            className="group flex w-full items-center gap-3 rounded-2xl border border-ink/[0.06] bg-white px-4 py-3.5 text-left shadow-sm transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-md touch-manipulation"
          >
            <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-hero transition-transform duration-200 group-hover:scale-105">
              <Plus className="h-5 w-5" strokeWidth={2.5} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold text-ink">Agregar trabajo</span>
              <span className="block text-[12px] text-ink-2">¿Lo hiciste sin el cronómetro? Anótalo con su hora y su pago</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-4" />
          </button>
        )}

        {/* En Cobros, arriba va lo que te deben con gastos; en lo demás, lo ganado sin gastos */}
        {tab === 'collect' && summary ? (
          <CollectSummaryCard
            jobs={pendingJobs}
            weekDates={summary.weekDays.map(day => day.date)}
            today={summary.today.date}
            perDay={countsDays}
          />
        ) : summary ? (
          <PaymentSummaryCards summary={summary} onPendingClick={goToCollect} onPeriodClick={setPeriod} showStats={tab === 'jobs'} perDay={countsDays} />
        ) : (
          <div className="space-y-3">
            <div className="h-[232px] animate-pulse rounded-3xl bg-brand/[0.15]" />
            <div className="h-[72px] animate-pulse rounded-2xl bg-white" />
          </div>
        )}

        <div ref={tabsRef} className="scroll-mt-20">
          <Tabs ref={swipeAreaRef} value={tab} onValueChange={value => setTab(value as Tab)} className="w-full scroll-mt-20">
            <TabsList className={APP_TABS_LIST}>
              {visibleTabs.map(({ value, label, Icon }) => (
                <TabsTrigger key={value} value={value} data-guide={`tab-${value}`} className={APP_TAB_TRIGGER} style={appTabColor(SECTION_COLORS[value])}>
                  <AppTabContent icon={<Icon />} label={label} count={value === 'collect' ? pendingCount : undefined} />
                </TabsTrigger>
              ))}
            </TabsList>

            {/* Lo que se mueve al deslizar el dedo (la barra se queda) */}
            <div ref={swipePanelRef}>
            {/* Cada panel es de la compañía elegida: al cambiarla empieza de cero */}
            {scopeReady && (
              <>
                <TabsContent value="jobs">
                  <PaymentJobsPanel
                    key={scopeKey}
                    scope={scope}
                    refreshKey={refreshKey}
                    perDay={countsDays}
                    averageRate={averageRate}
                    onOpen={job => setSheet({ kind: 'view', job })}
                    onAdd={() => setSheet({ kind: 'create' })}
                    onAdvancedSearch={openSearch}
                    focus={focusJob}
                    onFocused={clearFocusJob}
                  />
                </TabsContent>
                <TabsContent value="collect">
                  <PaymentCollectPanel
                    key={scopeKey}
                    scope={scope}
                    refreshKey={refreshKey}
                    jobs={pendingJobs}
                    openJobs={openPendingJobs}
                    onOpen={job => setSheet({ kind: 'collect', job })}
                    onOpenJob={job => setSheet({ kind: 'view', job })}
                    onChanged={handleChanged}
                  />
                </TabsContent>
                <TabsContent value="insights">
                  {summary && <PaymentInsightsPanel key={scopeKey} scope={scope} companyName={scopeName} summary={summary} refreshKey={refreshKey} weekReport={showFuel} onOpen={job => setSheet({ kind: 'view', job })} />}
                </TabsContent>
                <TabsContent value="search">
                  <PaymentSearchPanel
                    key={`${scopeKey}:${searchSeed?.nonce ?? 0}`}
                    scope={scope}
                    refreshKey={refreshKey}
                    companies={companies}
                    averageRate={averageRate}
                    initialQuery={searchSeed?.q}
                    onOpen={job => setSheet({ kind: 'view', job })}
                    onMove={jobs => setSheet({ kind: 'move', jobs })}
                  />
                </TabsContent>
              </>
            )}
            {showFuel && (
              <TabsContent value="fuel">
                {tab === 'fuel' && <FuelPanel tripMeter={hasTripCompany} onMeterChanged={refresh} onJobChanged={handleChanged} />}
              </TabsContent>
            )}
            {/* Tolls, parking y misceláneos que anotas en los trabajos, y los gastos personales */}
            {showFuel && (
              <TabsContent value="expenses">
                {tab === 'expenses' && <ExpensesTab refreshKey={refreshKey} onOpen={job => setSheet({ kind: 'view', job })} onChanged={handleChanged} />}
              </TabsContent>
            )}
            {/* Propinas en cash que da el pasajero aparte del pago */}
            <TabsContent value="tips">
              {tab === 'tips' && <CashTipsPanel refreshKey={refreshKey} onOpen={job => setSheet({ kind: 'view', job })} />}
            </TabsContent>
            </div>
          </Tabs>
        </div>
      </main>

      {/* Mientras se ve un trabajo se esconde; al cerrarlo se vuelve al detalle */}
      {period && summary && !sheet && (
        <PeriodSheet
          key={`${periodKey(period)}:${scopeKey}`}
          kind={period}
          summary={summary}
          scope={scope}
          refreshKey={refreshKey}
          perDay={countsDays}
          onOpen={job => setSheet({ kind: 'view', job })}
          onClose={() => setPeriod(null)}
        />
      )}

      {dayTotalSheet ? (
        <DayTotalSheet
          key={`${dayTotalSheet.company.id}:${dayTotalSheet.job?.id ?? dayTotalSheet.date ?? 'new'}`}
          company={dayTotalSheet.company}
          job={dayTotalSheet.job}
          initialDate={dayTotalSheet.date}
          onClose={closeDayTotal}
          onChanged={text => { closeDayTotal(); handleChanged(text) }}
        />
      ) : sheet && (
        <PaymentJobSheet
          key={sheetKey(sheet)}
          mode={sheet}
          companies={companies}
          defaultCompanyId={companyId}
          onClose={() => setSheet(null)}
          onChanged={text => handleChanged(text)}
        />
      )}

      {menuCompany && (
        <PayCompanyMenu
          key={menuCompany.id}
          company={menuCompany}
          onClose={() => setCompanyMenu(null)}
          onConfigure={() => {
            setCompanyMenu(null)
            setManager({ create: false, editId: menuCompany.id })
          }}
          onDeleted={text => companyGone(menuCompany.id, text)}
          onArchived={text => companyGone(menuCompany.id, text)}
        />
      )}

      {manager && companies && (
        <PayCompanyManager
          companies={companies}
          startCreating={manager.create}
          editId={manager.editId}
          onClose={() => setManager(null)}
          onChanged={(text, created) => {
            setCompaniesKey(k => k + 1)
            if (created) changeCompany(created.id)
            handleChanged(text)
          }}
        />
      )}

      {fareUpload && companyOfJob(fareUpload) && (
        <FareImportSheet
          company={companyOfJob(fareUpload)!}
          job={fareUpload}
          onClose={() => setFareUpload(null)}
          onSaved={(job, text) => { setFareUpload(null); refresh(); setToast({ text, job }) }}
        />
      )}

      {/* Lo compartido desde la app del trabajo: «Agregar trabajo» con la captura, ya leyéndose */}
      {sharedFiles && companies && (
        <SharedJobSheet
          files={sharedFiles}
          companies={companies}
          selectedId={companyId}
          onClose={clearShared}
          onSaved={(job, text) => {
            clearShared()
            // Se ve en su compañía
            if (job.companyId) changeCompany(job.companyId)
            refresh()
            setToast({ text, job })
          }}
        />
      )}

      {/* Aviso de la última acción (con una hoja abierta, arriba y por encima de ella) */}
      {toast && (
        <div
          role="status"
          className={`pointer-events-none fixed inset-x-0 flex justify-center px-4 ${sheet || manager ? 'top-0 z-[10001] pt-[max(0.75rem,env(safe-area-inset-top))]' : 'bottom-0 z-40 pb-6'}`}
        >
          <div className={`keep-light pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl bg-ink px-4 py-3 dark:ring-1 dark:ring-white/10 text-[13px] text-white shadow-xl ${sheet || manager ? 'animate-fade-in' : 'animate-slide-up'}`}>
            <Check className="h-4 w-4 flex-shrink-0 text-emerald-300" />
            <span className="min-w-0 flex-1">{toast.text}</span>
            {toast.uploadFor && (
              <button type="button" onClick={() => { setFareUpload(toast.uploadFor as PaymentJob); setToast(null) }} className="flex-shrink-0 rounded-md px-2 py-1 font-semibold text-emerald-300 hover:bg-white/10">
                Subir
              </button>
            )}
            {toast.job && (
              <button type="button" onClick={() => { setSheet({ kind: 'view', job: toast.job as PaymentJob }); setToast(null) }} className="flex-shrink-0 rounded-md px-2 py-1 font-semibold text-emerald-300 hover:bg-white/10">
                Ver
              </button>
            )}
            {toast.undo && (
              <button
                type="button"
                onClick={async () => { const undo = toast.undo; setToast(null); await undo?.(); refresh() }}
                className="flex flex-shrink-0 items-center gap-1 rounded-md px-2 py-1 font-semibold text-emerald-300 hover:bg-white/10"
              >
                <Undo2 className="h-3.5 w-3.5" /> Deshacer
              </button>
            )}
          </div>
        </div>
      )}

      <InstallPWA />
    </div>
  )
}
