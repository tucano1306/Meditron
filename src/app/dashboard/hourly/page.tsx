'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Timer } from '@/components/Timer'
import { UpcomingJobs } from '@/components/dispatch/UpcomingJobs'
import { startedText } from '@/components/dispatch/format'
import { useJobFocus } from '@/lib/job-focus'
import type { StartedJob, UpcomingJobView } from '@/lib/dispatch-store'
import { useServiceWorker } from '@/hooks/useServiceWorker'
import { notify } from '@/components/ui/SaveNotice'
import { SummaryCards } from '@/components/SummaryCards'
import { EntryList } from '@/components/EntryList'
import { InstallPWA } from '@/components/InstallPWA'
import { AddHoursForm } from '@/components/AddHoursForm'
import type { PayFilter } from '@/lib/pay-period-page'
import { PaymentsBanner } from '@/components/WeekPayment'
import { WeeklyReportSender } from '@/components/WeeklyReportSender'
import { ReviewedPayBanner } from '@/components/payroll/ReviewedPayBanner'
import { LostReviewsBanner } from '@/components/payroll/LostReviewsBanner'
// Lo que no se ve al abrir se baja aparte y se precarga después
import {
  CompanyManager, CompanySearch, CurrentPeriodSheet, ExportCard, HOURLY_PRELOADS, PayrollReportSheet, PayWeeksList, PayWeeksSummary, RateCalculator,
  WeekHistory, WeeklySummaryCard,
} from '@/components/lazy'
import { usePreloadOnIdle } from '@/hooks/usePreloadOnIdle'
import { useSwipeTabs } from '@/hooks/useSwipeTabs'
import { APP_TAB_TRIGGER, APP_TABS_LIST, AppTabContent, appTabColor, SECTION_COLORS, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TabCalculator, TabCalendar, TabChart, TabClock, TabPlus, TabSearch } from '@/components/ui/tab-icons'
import { ChevronRight, FileScan, Settings2, TimerOff } from 'lucide-react'
// Semanas, Resumen y Calc cambian con usesJobsView; Hoy y Buscar son iguales para todas
import { describeRule, describeSchedule, ruleFor, scheduleShortLabel, usesJobsView, type Company, type OvertimeRules } from '@/lib/companies'
import { saveCompanyRate } from '@/lib/company-client'
import { capitalize, payFrequencyOf, periodWords } from '@/lib/pay-schedule'
import { getFloridaDateString } from '@/lib/utils'
import { refreshCompanies, useCompanies } from '@/hooks/useCompanies'
import { AppTopBar } from '@/components/AppTopBar'
import { GuideCard } from '@/components/guide/GuideCard'
import { DutyButton } from '@/components/duty/DutyButton'
import { useProfile } from '@/hooks/useProfile'
import { draftLabel, isUnfinished, useReportDraft } from '@/components/payroll/report-draft'
import { offersDrivingTools } from '@/lib/work-profiles'
import { shownColor } from '@/lib/display'

const COMPANY_STORAGE_KEY = 'meditron_company_id'
/** Las pestañas en el orden de la barra: así se pasa de una a otra deslizando el dedo */
const TAB_ORDER = ['today', 'weeks', 'months', 'add', 'search'] as const


interface DashboardData {
  timerState: {
    isRunning: boolean
    startTime: string | null
    currentEntryId: string | null
    elapsedSeconds: number
  }
  today: {
    date: string
    entries: Array<{
      id: string
      startTime: string
      endTime: string | null
      duration: number | null
      date: string
      companyId: string | null
      calculatedAmount: number | null
    }>
    totalSeconds: number
    totalHours: number
    earnings: number
    /** Propinas en cash del día (aparte del pago) */
    tips: number
  }
  /** Semana de pago actual de la compañía (su día de inicio, con overtime) */
  currentWeek: {
    start: string
    end: string
    weekNumber: number | null
    totalSeconds: number
    overtimeSeconds: number
    earnings: number
    tips: number
  }
  /** Mes calendario */
  monthSummary: {
    year: number
    month: number
    totalSeconds: number
    earnings: number
    tips: number
  }
  hourlyRate: number
  companyId: string
  runningCompanyId: string | null
  overtime: {
    kind: 'week' | 'day' | 'entry'
    periodStart: string
    periodEnd: string
    completedSeconds: number
    rules: OvertimeRules | null
  }
}

interface CompanySwitcherProps {
  readonly companies: Company[]
  readonly value: string
  readonly onChange: (companyId: string) => void
  readonly runningCompanyId: string | null
  readonly onManage: () => void
  /** Abre la configuración de una compañía */
  readonly onEdit: (companyId: string) => void
}

// Elige qué compañía se ve (y con cuál se inicia el próximo trabajo). Tocar la
// que ya está elegida abre su configuración.
function CompanySwitcher({ companies, value, onChange, runningCompanyId, onManage, onEdit }: CompanySwitcherProps) {
  const today = getFloridaDateString()
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-2">Compañía</span>
        <button
          type="button"
          onClick={onManage}
          className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.16] bg-white px-3.5 py-2 text-[13px] font-semibold text-ink shadow-sm transition-colors hover:border-ink/[0.32] hover:bg-ink/[0.04] active:scale-[0.98] touch-manipulation"
        >
          <Settings2 className="h-4 w-4" />
          Configurar
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3" role="tablist" aria-label="Compañía">
        {companies.map(company => {
          const active = value === company.id
          return (
            <button
              key={company.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={active ? `${company.name}: configurar` : undefined}
              title={active ? 'Toca para configurar' : undefined}
              onClick={() => (active ? onEdit(company.id) : onChange(company.id))}
              className={`group relative min-h-[92px] overflow-hidden rounded-2xl py-4 pl-5 pr-4 text-left transition-[background-color,transform,box-shadow] active:scale-[0.98] touch-manipulation sm:min-h-[104px] sm:py-5 ${active ? 'card-lit card-tone-brand bg-brand-gradient text-white hover:bg-brand-dark' : 'bg-white text-ink border border-ink/[0.16] shadow-sm hover:bg-ink/[0.03]'}`}
            >
              <span className="absolute left-0 top-0 bottom-0 w-2" style={{ backgroundColor: shownColor(company.color) }} />
              {active && (
                <span className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition-colors group-hover:bg-white/25">
                  <Settings2 className="h-4 w-4" />
                </span>
              )}
              <div className={`truncate text-[16px] font-semibold leading-tight sm:text-[18px] ${active ? 'pr-9' : ''}`}>{company.name}</div>
              <div className={`mt-1.5 text-[12px] leading-snug sm:text-[13px] ${active ? 'text-white/75' : 'text-ink-2'}`}>
                {scheduleShortLabel(company, today)} · {describeRule(ruleFor(company, today))}
              </div>
              {!company.timerEnabled && (
                <div className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium ${active ? 'text-white/70' : 'text-ink-3'}`}>
                  <TimerOff className="h-3 w-3" />
                  Horas a mano
                </div>
              )}
              {runningCompanyId === company.id && (
                <div className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold ${active ? 'text-emerald-300' : 'text-emerald-700'}`}>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Turno en curso
                </div>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default function HourlyDashboardPage() {
  const router = useRouter()
  const { status } = useSession()
  usePreloadOnIdle(HOURLY_PRELOADS)
  const profile = useProfile()
  // On duty / off duty es para quien maneja; sin tipo de trabajo (cuentas de antes) se ve
  const showDuty = !profile || offersDrivingTools(profile.workType)
  const [data, setData] = useState<DashboardData | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  // Cambia cuando un trabajo que llegó por correo arranca el cronómetro: el
  // cronómetro vuelve a leer el turno en curso
  const [timerKey, setTimerKey] = useState(0)
  const { startBackgroundTimer } = useServiceWorker()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Hoja de compañías: la lista o, al tocar la elegida, su configuración
  const [manager, setManager] = useState<{ editId?: string } | null>(null)
  // Hoja con los trabajos del periodo de pago actual (al tocar su tarjeta)
  const [periodOpen, setPeriodOpen] = useState(false)
  // Hoja para cotejar el reporte de pago de la compañía con los trabajos
  const [reportOpen, setReportOpen] = useState(false)
  /** Hojas guardadas de trabajos que perdieron lo que pagaron: el reporte se abre con ellas */
  const [recoverPhotos, setRecoverPhotos] = useState<string[] | null>(null)
  // Pestaña abierta y filtro de semanas (el aviso de pagos lleva a "Por cobrar")
  const [tab, setTab] = useState('today')
  /** Tocar una pestaña o deslizar el dedo: Resumen se pide otra vez al entrar */
  const changeTab = (next: string) => {
    setTab(next)
    if (next === 'months') setRefreshKey(prev => prev + 1)
  }
  const { areaRef: swipeAreaRef, panelRef: swipePanelRef } = useSwipeTabs(TAB_ORDER, tab, changeTab)
  const [weeksView, setWeeksView] = useState<{ filter: PayFilter; n: number }>({ filter: 'all', n: 0 })
  const tabsRef = useRef<HTMLDivElement>(null)
  // Al abrir la app con un turno en curso se muestra la compañía de ese turno
  const followedRunningEntry = useRef(false)
  // Última compañía pedida: si la respuesta de otra llega tarde, no pisa la vista
  const requestedCompanyId = useRef<string | null>(null)

  const companies = useCompanies()
  const activeCompanies = companies?.filter(c => !c.archived) ?? []
  const company = activeCompanies.find(c => c.id === selectedId) ?? activeCompanies[0] ?? null
  const companyId = company?.id ?? null
  // La revisión de un reporte de esta compañía que quedó a medias
  const reportDraft = useReportDraft()
  const draftHere = reportDraft && reportDraft.companyId === companyId && isUnfinished(reportDraft) ? reportDraft : null

  // Al entrar: compañías frescas (pudo cambiar el usuario) y la compañía elegida
  // en la pantalla de inicio (?company=) o, si no, la última usada
  useEffect(() => {
    refreshCompanies().catch(err => console.error('Error loading companies:', err))
    const chosen = new URLSearchParams(globalThis.location.search).get('company')
    // Elegida a propósito: se muestra aunque haya un turno en curso en otra compañía
    if (chosen) followedRunningEntry.current = true
    try {
      const saved = chosen ?? localStorage.getItem(COMPANY_STORAGE_KEY)
      if (saved) setSelectedId(saved)
    } catch { /* sin almacenamiento disponible */ }
  }, [])

  const handleCompanyChange = (next: string) => {
    setSelectedId(next)
    try {
      localStorage.setItem(COMPANY_STORAGE_KEY, next)
    } catch { /* sin almacenamiento disponible */ }
  }

  // «Ver trabajo» en el pantallazo de un aviso: la compañía de ese trabajo (la
  // suya, nunca otra) y el trabajo abierto en Próximos. Como al abrir la
  // pantalla con ?company=: elegida a propósito, aunque haya un turno en otra
  const jobFocus = useJobFocus(company => {
    followedRunningEntry.current = true
    setSelectedId(company)
  })

  const fetchDashboard = useCallback(async () => {
    if (!companyId) return
    requestedCompanyId.current = companyId
    const isCurrent = () => requestedCompanyId.current === companyId
    try {
      const res = await fetch(`/api/dashboard?companyId=${encodeURIComponent(companyId)}`)
      const result = await res.json()
      if (!isCurrent()) return

      if (result.success) {
        setData(result.data)
        setError(null)
        if (!followedRunningEntry.current) {
          followedRunningEntry.current = true
          const running: string | null = result.data.runningCompanyId
          if (running && running !== companyId) setSelectedId(running)
        }
      } else {
        setError(result.error || 'Error al cargar datos')
      }
    } catch (err) {
      if (!isCurrent()) return
      setError('Error de conexión')
      console.error('Error fetching dashboard:', err)
    } finally {
      if (isCurrent()) setIsLoading(false)
    }
  }, [companyId])

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login')
    } else if (status === 'authenticated') {
      fetchDashboard()
    }
  }, [status, router, fetchDashboard])

  const handleTimerStop = () => {
    fetchDashboard()
    setRefreshKey(prev => prev + 1) // Las listas de semanas incluyen el trabajo recién cerrado
  }

  const handleEntryDelete = () => {
    fetchDashboard()
    setRefreshKey(prev => prev + 1) // Forzar refresh de componentes de semanas/meses
  }

  const handleEntryUpdate = () => {
    fetchDashboard()
    setRefreshKey(prev => prev + 1) // Forzar refresh del resumen semanal
  }

  // Empezó un trabajo que llegó por correo (al tocar Comenzar, o solo a su hora
  // con «Comenzar solos a su hora»): el cronómetro ya corre con su número y vehículo
  const handleUpcomingStarted = (started: StartedJob, upcoming: Pick<UpcomingJobView, 'jobNumber'>, auto: boolean) => {
    if (!started.existing) startBackgroundTimer(started.startTime)
    setTimerKey(k => k + 1)
    handleEntryUpdate()
    notify(startedText(upcoming.jobNumber, started, auto))
    globalThis.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // Cambiar la tarifa crea una versión nueva del esquema de pago desde esta semana
  const handleSaveRate = async (rate: number): Promise<string | null> => {
    if (!company) return 'No hay compañía seleccionada'
    const saveError = await saveCompanyRate(company, rate)
    if (!saveError) {
      await refreshCompanies()
      handleEntryUpdate()
    }
    return saveError
  }

  if (status === 'loading' || isLoading || !company) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="text-center">
          <p className="text-ink-2 text-[14px]">{error}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true)
              fetchDashboard()
            }}
            className="mt-4 px-4 py-2 text-[13px] bg-brand-gradient text-white rounded-xl shadow-hero hover:brightness-110 transition-colors"
          >
            Reintentar
          </button>
        </div>
      </div>
    )
  }

  if (!data) {
    return null
  }

  const today = getFloridaDateString()
  const jobsView = usesJobsView(company, today)
  // Paga con un reporte por número de trabajo
  const usesPayReport = company.trackJobNumber && company.trackCompanyPaid
  // Sin cronómetro las horas se anotan a mano; un turno ya en curso se sigue viendo
  const showTimer = company.timerEnabled || data.timerState.isRunning
  const tabs = [
    { value: 'today', label: 'Hoy', icon: <TabClock />, color: SECTION_COLORS.today },
    { value: 'weeks', label: capitalize(periodWords(payFrequencyOf(company, today)).plural), icon: <TabCalendar />, color: SECTION_COLORS.weeks },
    { value: 'months', label: 'Resumen', icon: <TabChart />, color: SECTION_COLORS.insights },
    jobsView
      ? { value: 'add', label: 'Calc', icon: <TabCalculator />, color: SECTION_COLORS.add }
      : { value: 'add', label: 'Agregar', icon: <TabPlus />, color: SECTION_COLORS.add },
    { value: 'search', label: 'Buscar', icon: <TabSearch />, color: SECTION_COLORS.search },
  ]

  return (
    <div className="min-h-[100dvh] bg-canvas font-notion">
      <AppTopBar mode="hourly" />

      <div className="max-w-3xl mx-auto px-4 py-6">
        {/* On duty / off duty (el Trip del día con la bomba ⛽ es de Por Pago) */}
        {showDuty && (
          <div className="mb-4">
            <DutyButton tripCompany={null} />
          </div>
        )}

        {/* Guía para empezar: la misión que sigue (vacío si no hay) */}
        <div className="mb-4 empty:hidden">
          <GuideCard compact companyMode="hourly" />
        </div>

        {/* Compañía */}
        <section className="mb-4">
          <CompanySwitcher
            companies={activeCompanies}
            value={company.id}
            onChange={handleCompanyChange}
            runningCompanyId={data.runningCompanyId}
            onManage={() => setManager({})}
            onEdit={id => setManager({ editId: id })}
          />
        </section>

        {/* Timer (o, si la compañía no lo usa, agregar las horas a mano) */}
        {showTimer ? (
        <section className="mb-6">
          <Timer
            key={timerKey}
            onTimerStop={handleTimerStop}
            initialState={data.timerState}
            hourlyRate={data.hourlyRate}
            companies={companies ?? []}
            company={company.id}
            overtime={data.companyId === company.id ? data.overtime : undefined}
            onCompanyChange={handleEntryUpdate}
            onSwitchView={handleCompanyChange}
            onSaveRate={handleSaveRate}
          />
        </section>
        ) : (
          <section className="mb-6 space-y-2.5">
            <AddHoursForm key={company.id} company={company} onSaved={handleEntryUpdate} buttonLabel={`Agregar horas · ${company.name}`} prominent />
            <p className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-center text-[12px] text-ink-2">
              <TimerOff className="h-3.5 w-3.5" />
              Sin cronómetro: anotas la entrada y la salida.
              <button type="button" onClick={() => setManager({ editId: company.id })} className="font-semibold text-ink underline underline-offset-2 touch-manipulation">
                Activarlo
              </button>
            </p>
          </section>
        )}

        {/* Los trabajos de esta compañía que llegaron por correo: Comenzar arranca el cronómetro */}
        <div className="mb-6 empty:hidden">
          <UpcomingJobs
            mode="hourly"
            companyId={company.id}
            companyName={company.name}
            refreshKey={refreshKey}
            onStarted={handleUpcomingStarted}
            focus={jobFocus}
          />
        </div>

        {/* Resumen: hoy, semana de pago, mes y tarifa */}
        <section className="mb-6">
          <SummaryCards
            company={company}
            today={data.today}
            currentWeek={data.currentWeek}
            monthSummary={data.monthSummary}
            runningHere={data.timerState.isRunning && data.runningCompanyId === company.id}
            onSaveRate={handleSaveRate}
            onOpenPeriod={() => setPeriodOpen(true)}
          />
        </section>

        {/* La compañía paga con un reporte por número de trabajo: se coteja con sus hojas */}
        {usesPayReport && (
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            className="card-depth card-tone-blue mb-6 flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left touch-manipulation"
          >
            <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand"><FileScan className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold text-ink">{draftHere ? 'Seguir con tu reporte de pago' : 'Comparar reporte de pago'}</span>
              <span className="block text-[12px] text-ink-2">{draftHere ? `${draftLabel(draftHere)}. Sigues donde ibas, sin otra foto` : `Sube la foto y la app llena cada trabajo con lo que te pagó ${company.name}`}</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-4" />
          </button>
        )}

        {/* Semana terminada sin enviar: el reporte sale por correo con un toque */}
        <div className="mb-6 empty:hidden">
          <WeeklyReportSender key={company.id} company={company} variant="banner" refreshTrigger={refreshKey} />
        </div>

        <div className="mb-6 space-y-3 empty:hidden">
          {/* Lo que ya se revisó con el reporte de pago: lo que de verdad vas a cobrar */}
          {usesPayReport && <ReviewedPayBanner key={`reviewed-${company.id}`} company={company} refreshTrigger={refreshKey} onChanged={handleEntryUpdate} />}
          {/* Ya revisados que perdieron lo que pagaron: se leen otra vez sus hojas guardadas */}
          {usesPayReport && <LostReviewsBanner key={`lost-${company.id}`} company={company} refreshTrigger={refreshKey} onRecover={photos => { setRecoverPhotos(photos); setReportOpen(true) }} />}
          {/* Lo que la empresa todavía no paga (o pagó de menos), en cualquier compañía */}
          <PaymentsBanner
            key={company.id}
            company={company}
            refreshTrigger={refreshKey}
            onReview={() => {
              setWeeksView(v => ({ filter: 'owed', n: v.n + 1 }))
              setTab('weeks')
              tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          />
        </div>

        {/* Pestañas: el contenido se adapta a cómo trabaja la compañía */}
        <div ref={tabsRef} className="scroll-mt-20">
        <Tabs ref={swipeAreaRef} value={tab} className="w-full scroll-mt-20" onValueChange={changeTab}>
          <TabsList className={APP_TABS_LIST}>
            {tabs.map(tab => (
              <TabsTrigger key={tab.value} value={tab.value} data-guide={`hourly-tab-${tab.value}`} className={APP_TAB_TRIGGER} style={appTabColor(tab.color)}>
                <AppTabContent icon={tab.icon} label={tab.label} />
              </TabsTrigger>
            ))}
          </TabsList>

          {/* Lo que se mueve al deslizar el dedo (la barra se queda) */}
          <div ref={swipePanelRef}>
          <TabsContent value="today">
            <EntryList
              key={company.id}
              entries={data.today.entries}
              title={company.trackJobNumber ? 'Trabajos de hoy' : 'Turnos de hoy'}
              onDelete={handleEntryDelete}
              onUpdate={handleEntryUpdate}
              hourlyRate={data.hourlyRate}
              showCompanyPaid={company.trackCompanyPaid}
            />
          </TabsContent>

          <TabsContent value="weeks">
            {jobsView ? (
              <WeekHistory key={`${company.id}:${weeksView.n}`} refreshTrigger={refreshKey} onRefresh={handleEntryUpdate} companyId={company.id} trackCompanyPaid={company.trackCompanyPaid} trackJobNumber={company.trackJobNumber} initialFilter={weeksView.filter} />
            ) : (
              <PayWeeksList key={`${company.id}:${weeksView.n}`} company={company} refreshTrigger={refreshKey} onRefresh={handleEntryUpdate} initialFilter={weeksView.filter} />
            )}
          </TabsContent>

          <TabsContent value="months">
            {jobsView ? (
              <div className="space-y-4">
                <WeeklyReportSender key={company.id} company={company} variant="card" refreshTrigger={refreshKey} />
                <WeeklySummaryCard refreshTrigger={refreshKey} onRefresh={handleEntryUpdate} hourlyRate={data.hourlyRate} companyId={company.id} />
                <ExportCard company={company} />
              </div>
            ) : (
              <PayWeeksSummary key={company.id} company={company} refreshTrigger={refreshKey} onRefresh={handleEntryUpdate} />
            )}
          </TabsContent>

          <TabsContent value="add">
            {jobsView ? (
              <RateCalculator onSave={handleEntryUpdate} hourlyRate={data.hourlyRate} companyId={company.id} />
            ) : (
              <div className="space-y-2">
                <p className="px-1 text-[13px] text-ink-2">
                  {company.timerEnabled ? '¿Olvidaste iniciar el cronómetro? Registra la entrada y la salida del turno.' : 'Registra la entrada y la salida del turno.'}
                </p>
                <AddHoursForm key={company.id} company={company} onSaved={handleEntryUpdate} startOpen />
              </div>
            )}
          </TabsContent>

          <TabsContent value="search">
            <CompanySearch key={company.id} company={company} refreshTrigger={refreshKey} onRefresh={handleEntryUpdate} />
          </TabsContent>
          </div>
        </Tabs>
        </div>

        <footer className="text-center mt-8 text-[12px] text-ink-2 pb-8">
          {describeSchedule(company, today)}
        </footer>
      </div>

      {periodOpen && (
        <CurrentPeriodSheet
          key={company.id}
          company={company}
          tips={data.currentWeek.tips}
          refreshTrigger={refreshKey}
          onRefresh={handleEntryUpdate}
          onClose={() => setPeriodOpen(false)}
        />
      )}

      {reportOpen && (
        <PayrollReportSheet
          companyId={company.id}
          companyName={company.name}
          savedPhotos={recoverPhotos ?? undefined}
          onClose={() => { setReportOpen(false); setRecoverPhotos(null) }}
          onApplied={handleEntryUpdate}
        />
      )}

      {manager && companies && (
        <CompanyManager
          companies={companies}
          editId={manager.editId}
          onClose={() => setManager(null)}
          onChanged={handleEntryUpdate}
        />
      )}

      <InstallPWA />
    </div>
  )
}
