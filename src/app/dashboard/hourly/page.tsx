'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Timer } from '@/components/Timer'
import { SummaryCards } from '@/components/SummaryCards'
import { EntryList } from '@/components/EntryList'
import { WeekHistory } from '@/components/WeekHistory'
import { WeeklySummaryCard } from '@/components/WeeklySummaryCard'
import { RateCalculator } from '@/components/RateCalculator'
import { CompanySearch } from '@/components/CompanySearch'
import { InstallPWA } from '@/components/InstallPWA'
import { AddHoursForm, PayWeeksList, PayWeeksSummary, type PayFilter } from '@/components/PayWeeks'
import { PaymentsBanner } from '@/components/WeekPayment'
import { CompanyManager } from '@/components/CompanyManager'
import { WeeklyReportSender } from '@/components/WeeklyReportSender'
import { ExportCard } from '@/components/ExportCard'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Calendar, BarChart3, Calculator, Clock, Plus, Search, Settings2, TimerOff } from 'lucide-react'
// Semanas, Resumen y Calc cambian con usesJobsView; Hoy y Buscar son iguales para todas
import { describeRule, describeSchedule, ruleFor, scheduleShortLabel, usesJobsView, type Company, type OvertimeRules } from '@/lib/companies'
import { saveCompanyRate } from '@/lib/company-client'
import { capitalize, payFrequencyOf, periodWords } from '@/lib/pay-schedule'
import { getFloridaDateString } from '@/lib/utils'
import { refreshCompanies, useCompanies } from '@/hooks/useCompanies'
import { AppTopBar } from '@/components/AppTopBar'

const COMPANY_STORAGE_KEY = 'meditron_company_id'

const tabTriggerClass = 'flex-1 flex flex-col items-center gap-1 py-3 px-1 text-[11px] font-medium text-[#787774] rounded-lg border-0 data-[state=active]:bg-[#37352f] data-[state=active]:text-white data-[state=active]:shadow-sm hover:bg-[rgba(55,53,47,0.06)] transition-all touch-manipulation min-h-[52px]'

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
        <span className="text-[12px] font-semibold uppercase tracking-wide text-[#787774]">Compañía</span>
        <button
          type="button"
          onClick={onManage}
          className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(55,53,47,0.16)] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#37352f] shadow-sm transition-colors hover:border-[rgba(55,53,47,0.32)] hover:bg-[rgba(55,53,47,0.04)] active:scale-[0.98] touch-manipulation"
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
              className={`group relative min-h-[92px] overflow-hidden rounded-2xl py-4 pl-5 pr-4 text-left transition-[background-color,transform,box-shadow] active:scale-[0.98] touch-manipulation sm:min-h-[104px] sm:py-5 ${active ? 'bg-[#37352f] text-white shadow-md hover:bg-[#2f2d28]' : 'bg-white text-[#37352f] border border-[rgba(55,53,47,0.16)] shadow-sm hover:bg-[rgba(55,53,47,0.03)] hover:shadow-md'}`}
            >
              <span className="absolute left-0 top-0 bottom-0 w-2" style={{ backgroundColor: company.color }} />
              {active && (
                <span className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition-colors group-hover:bg-white/25">
                  <Settings2 className="h-4 w-4" />
                </span>
              )}
              <div className={`truncate text-[16px] font-semibold leading-tight sm:text-[18px] ${active ? 'pr-9' : ''}`}>{company.name}</div>
              <div className={`mt-1.5 text-[12px] leading-snug sm:text-[13px] ${active ? 'text-white/75' : 'text-[#787774]'}`}>
                {scheduleShortLabel(company, today)} · {describeRule(ruleFor(company, today))}
              </div>
              {!company.timerEnabled && (
                <div className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium ${active ? 'text-white/70' : 'text-[#9b9a97]'}`}>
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
  const [data, setData] = useState<DashboardData | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // Hoja de compañías: la lista o, al tocar la elegida, su configuración
  const [manager, setManager] = useState<{ editId?: string } | null>(null)
  // Pestaña abierta y filtro de semanas (el aviso de pagos lleva a "Por cobrar")
  const [tab, setTab] = useState('today')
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
      <div className="min-h-screen bg-[#ffffff] flex items-center justify-center">
        <div className="w-5 h-5 border-2 border-[#37352f] border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#ffffff] flex items-center justify-center">
        <div className="text-center">
          <p className="text-[#787774] text-[14px]">{error}</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true)
              fetchDashboard()
            }}
            className="mt-4 px-4 py-2 text-[13px] bg-[#37352f] text-white rounded-[6px] hover:bg-[#2f2d28] transition-colors"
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
  // Sin cronómetro las horas se anotan a mano; un turno ya en curso se sigue viendo
  const showTimer = company.timerEnabled || data.timerState.isRunning
  const tabs = [
    { value: 'today', label: 'Hoy', icon: <Clock className="h-4 w-4" /> },
    { value: 'weeks', label: capitalize(periodWords(payFrequencyOf(company, today)).plural), icon: <Calendar className="h-4 w-4" /> },
    { value: 'months', label: 'Resumen', icon: <BarChart3 className="h-4 w-4" /> },
    jobsView
      ? { value: 'add', label: 'Calc', icon: <Calculator className="h-4 w-4" /> }
      : { value: 'add', label: 'Agregar', icon: <Plus className="h-4 w-4" /> },
    { value: 'search', label: 'Buscar', icon: <Search className="h-4 w-4" /> },
  ]

  return (
    <div className="min-h-[100dvh] bg-[#ffffff] font-notion">
      <AppTopBar mode="hourly" surface="white" />

      <div className="max-w-3xl mx-auto px-4 py-6">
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
            <p className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-center text-[12px] text-[#787774]">
              <TimerOff className="h-3.5 w-3.5" />
              Sin cronómetro: anotas la entrada y la salida.
              <button type="button" onClick={() => setManager({ editId: company.id })} className="font-semibold text-[#37352f] underline underline-offset-2 touch-manipulation">
                Activarlo
              </button>
            </p>
          </section>
        )}

        {/* Resumen: hoy, semana de pago, mes y tarifa */}
        <section className="mb-6">
          <SummaryCards
            company={company}
            today={data.today}
            currentWeek={data.currentWeek}
            monthSummary={data.monthSummary}
            runningHere={data.timerState.isRunning && data.runningCompanyId === company.id}
            onSaveRate={handleSaveRate}
          />
        </section>

        {/* Semana terminada sin enviar: el reporte sale por correo con un toque */}
        <div className="mb-6 empty:hidden">
          <WeeklyReportSender key={company.id} company={company} variant="banner" refreshTrigger={refreshKey} />
        </div>

        {/* Lo que la empresa todavía no paga (o pagó de menos), en cualquier compañía */}
        <div className="mb-6 empty:hidden">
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
        <Tabs value={tab} className="w-full" onValueChange={next => { setTab(next); if (next === 'months') setRefreshKey(prev => prev + 1) }}>
          <TabsList className="flex w-full mb-5 h-auto bg-white rounded-xl border border-[rgba(55,53,47,0.09)] shadow-sm p-1 gap-0.5">
            {tabs.map(tab => (
              <TabsTrigger key={tab.value} value={tab.value} className={tabTriggerClass}>
                {tab.icon}
                <span>{tab.label}</span>
              </TabsTrigger>
            ))}
          </TabsList>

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
              <WeekHistory key={`${company.id}:${weeksView.n}`} refreshTrigger={refreshKey} onRefresh={handleEntryUpdate} companyId={company.id} trackCompanyPaid={company.trackCompanyPaid} initialFilter={weeksView.filter} />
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
                <p className="px-1 text-[13px] text-[#787774]">
                  {company.timerEnabled ? '¿Olvidaste iniciar el cronómetro? Registra la entrada y la salida del turno.' : 'Registra la entrada y la salida del turno.'}
                </p>
                <AddHoursForm key={company.id} company={company} onSaved={handleEntryUpdate} startOpen />
              </div>
            )}
          </TabsContent>

          <TabsContent value="search">
            <CompanySearch key={company.id} company={company} refreshTrigger={refreshKey} onRefresh={handleEntryUpdate} />
          </TabsContent>
        </Tabs>
        </div>

        <footer className="text-center mt-8 text-[12px] text-[#787774] pb-8">
          {describeSchedule(company, today)}
        </footer>
      </div>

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
