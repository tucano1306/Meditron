'use client'

import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { signOut, useSession } from 'next-auth/react'
import dynamic from 'next/dynamic'
import { Building2, Car, ChevronRight, Clock, DollarSign, Languages, Loader2, LogOut, Mail, Moon, Rocket, Star, Sun, SunMoon, UserPlus } from 'lucide-react'
import { AppTopBar, rememberSettingsOrigin, settingsReturnPath } from '@/components/AppTopBar'
import { CompanyManager } from '@/components/CompanyManager'
import { useGuide } from '@/components/guide/GuideProvider'
import { VehiclesSheet } from '@/components/VehiclesSheet'
import { WORK_ICONS, WorkTypeSheet } from '@/components/WorkTypePicker'
import { PayCompanyManager } from '@/components/payment/PayCompanyManager'
import { PAY_ACCENT } from '@/components/payment/shared'
import { notify } from '@/components/ui/SaveNotice'
import { useFetchData } from '@/components/payment/data'
import { resetCompanies, useCompanies } from '@/hooks/useCompanies'
import { resetProfile, useProfile } from '@/hooks/useProfile'
import { clearDraft } from '@/components/payroll/report-draft'
import { offersDrivingTools, workProfileOf } from '@/lib/work-profiles'
import type { OrgMembership } from '@/lib/org-shared'
import type { PayCompany } from '@/lib/pay-companies'
import { gallonsLabel } from '@/lib/fuel'
import { vehicleName, type VehicleList } from '@/lib/vehicle'
import { shownColor, withAlpha } from '@/lib/display'
import { readLang, readTheme, saveLang, saveTheme, subscribePreferences, type Lang, type ThemeChoice } from '@/lib/preferences'
import { mailReturnOf } from '@/lib/mail-connect-shared'

// Configuración: lo que no es del día a día (la empresa, las compañías y la
// cuenta). Aquí van los ajustes nuevos que se agreguen a la app.

// El código QR solo se carga al abrir la invitación
const InviteDriverSheet = dynamic(() => import('@/components/InviteDriverSheet').then(m => m.InviteDriverSheet), { ssr: false })
const DispatchSetupSheet = dynamic(() => import('@/components/dispatch/DispatchSetupSheet').then(m => m.DispatchSetupSheet), { ssr: false })
const DriverNameSheet = dynamic(() => import('@/components/DriverNameSheet').then(m => m.DriverNameSheet), { ssr: false })

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** Qué es el usuario en el modo Empresa */
function orgStatus(memberships: OrgMembership[] | null): string {
  if (!memberships) return 'Cargando…'
  if (memberships.length === 0) return 'Únete con un código o crea la de tu negocio'
  if (memberships.length > 1) return `${plural(memberships.length, 'empresa', 'empresas')}: ${memberships.map(m => m.org.name).join(', ')}`
  const [m] = memberships
  if (m.status === 'pending') return `${m.org.name} · esperando aprobación`
  if (m.status === 'inactive') return `${m.org.name} · inactivo`
  return m.role === 'admin' ? `Administras ${m.org.name}` : `Empleado en ${m.org.name}`
}

/** "Chevrolet Suburban 2021 · ABC1234 · 28 gal", y cuántos tiene si son varios */
function vehicleStatus(list: VehicleList | null | undefined): string {
  if (list === undefined) return 'Cargando…'
  const vehicle = list?.vehicles.find(v => v.id === list.currentId) ?? null
  const count = list?.vehicles.filter(v => !v.archived).length ?? 0
  const parts = [vehicleName(vehicle), vehicle?.plate, vehicle?.tankGallons ? `tanque de ${gallonsLabel(vehicle.tankGallons)}` : null].filter(Boolean)
  if (parts.length === 0) return 'Marca, modelo, chapa y galones del tanque'
  return count > 1 ? `En uso: ${parts.join(' · ')} · ${count} vehículos` : parts.join(' · ')
}

function Section({ title, children, delay }: { readonly title: string; readonly children: ReactNode; readonly delay: number }) {
  return (
    <section className="animate-card-in" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="mb-2 px-1 text-[12px] font-semibold uppercase tracking-wider text-ink-2">{title}</h2>
      <div className="divide-y divide-ink/[0.07] overflow-hidden rounded-2xl border border-ink/[0.09] bg-white shadow-[0_1px_2px_rgba(15,15,15,0.04)]">
        {children}
      </div>
    </section>
  )
}

interface RowProps {
  readonly icon: ReactNode
  /** Color del ícono */
  readonly tint: string
  readonly title: string
  readonly description: string
  readonly busy?: boolean
  readonly danger?: boolean
  /** Lo que señala la guía para empezar */
  readonly guide?: string
  readonly onClick: () => void
}

function Row({ icon, tint, title, description, busy = false, danger = false, guide, onClick }: RowProps) {
  return (
    <button
      type="button"
      data-guide={guide}
      onClick={onClick}
      disabled={busy}
      className="group flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-ink/[0.03] disabled:opacity-70 touch-manipulation"
    >
      <span
        className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105"
        style={{ backgroundColor: withAlpha(tint, 0.1), color: shownColor(tint) }}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-[15px] font-semibold ${danger ? 'text-[#e03e3e]' : 'text-ink'}`}>{title}</span>
        <span className="mt-0.5 block truncate text-[13px] text-ink-2">{description}</span>
      </span>
      {busy
        ? <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-ink-2" />
        : !danger && <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3 transition-transform duration-200 group-hover:translate-x-0.5" />}
    </button>
  )
}

interface Choice<T extends string> {
  readonly value: T
  readonly label: string
  readonly icon?: ReactNode
  /** El idioma del nombre: «English» se lee siempre en inglés y no se traduce */
  readonly lang?: Lang
}

interface ChoiceRowProps<T extends string> {
  readonly icon: ReactNode
  readonly tint: string
  readonly title: string
  readonly description: string
  readonly value: T
  readonly choices: readonly Choice<T>[]
  readonly onChange: (value: T) => void
}

/** Una preferencia con sus opciones a la vista; se aplica al tocarla */
function ChoiceRow<T extends string>({ icon, tint, title, description, value, choices, onChange }: ChoiceRowProps<T>) {
  return (
    <div className="px-4 py-3.5">
      <div className="flex items-center gap-3.5">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: withAlpha(tint, 0.1), color: shownColor(tint) }}>
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-ink">{title}</span>
          <span className="mt-0.5 block text-[13px] text-ink-2">{description}</span>
        </span>
      </div>
      <div role="radiogroup" aria-label={title} className="mt-3 flex gap-1 rounded-xl bg-ink/[0.06] p-1">
        {choices.map(choice => {
          const active = choice.value === value
          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={active}
              lang={choice.lang}
              translate={choice.lang ? 'no' : undefined}
              onClick={() => { if (!active) onChange(choice.value) }}
              className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[13px] font-semibold transition-all touch-manipulation ${active ? 'bg-white text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
            >
              {choice.icon}
              <span className="truncate">{choice.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

const THEME_CHOICES: readonly Choice<ThemeChoice>[] = [
  { value: 'light', label: 'Claro', icon: <Sun className="h-4 w-4 flex-shrink-0" /> },
  { value: 'dark', label: 'Oscuro', icon: <Moon className="h-4 w-4 flex-shrink-0" /> },
  { value: 'auto', label: 'Automático', icon: <SunMoon className="h-4 w-4 flex-shrink-0" /> },
]

const LANG_CHOICES: readonly Choice<Lang>[] = [
  { value: 'es', label: 'Español', lang: 'es' },
  { value: 'en', label: 'English', lang: 'en' },
]

const THEME_HINTS: Record<ThemeChoice, string> = {
  light: 'Fondo claro, como siempre',
  dark: 'Fondo oscuro, más cómodo de noche',
  auto: 'Sigue el modo claro u oscuro de tu teléfono',
}

// Lo guardado en este teléfono; antes de abrir la página (al prepararla en el servidor) vale lo de siempre
const serverTheme = (): ThemeChoice => 'light'
const serverLang = (): Lang => 'es'

// El regreso de Microsoft o Google al conectar el correo ("?correo=conectado&p=microsoft"):
// se lee de la dirección de la página (en el servidor no hay)
const subscribeNone = () => () => {}
const readSearch = () => globalThis.location?.search ?? ''
const serverSearch = () => ''

export default function SettingsPage() {
  const router = useRouter()
  const { data: session, status } = useSession()
  const authed = status === 'authenticated'
  const companies = useCompanies()
  const profile = useProfile()
  const guide = useGuide()
  const [payKey, setPayKey] = useState(0)
  const { data: payCompanies } = useFetchData<PayCompany[]>(authed ? `/api/payment/companies?r=${payKey}` : null)
  const { data: memberships } = useFetchData<OrgMembership[]>(authed ? '/api/org' : null)
  const [manager, setManager] = useState<'hourly' | 'payment' | 'work' | 'invite' | 'vehicle' | 'dispatch' | 'rater' | null>(null)
  // Al volver de conectar el correo se abre «Trabajos por correo» con cómo salió
  const search = useSyncExternalStore(subscribeNone, readSearch, serverSearch)
  const mailReturn = useMemo(() => mailReturnOf(search), [search])
  const [returnSeen, setReturnSeen] = useState(false)
  const sheet = manager ?? (mailReturn && !returnSeen ? 'dispatch' : null)
  const [raterKey, setRaterKey] = useState(0)
  const [vehicleKey, setVehicleKey] = useState(0)
  const [busy, setBusy] = useState<'team' | 'logout' | null>(null)
  const theme = useSyncExternalStore(subscribePreferences, readTheme, serverTheme)
  const lang = useSyncExternalStore(subscribePreferences, readLang, serverLang)

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login')
  }, [status, router])

  useEffect(() => { rememberSettingsOrigin() }, [])

  // Vuelve a la pantalla desde la que se abrió (Por Hora o Por Pago); si no se sabe, al inicio
  const goBack = () => router.push(settingsReturnPath())

  const logout = async () => {
    setBusy('logout')
    await signOut({ redirect: false })
    // Que la siguiente cuenta en este teléfono no vea las compañías, el perfil ni el reporte de esta
    resetCompanies()
    resetProfile()
    void clearDraft()
    router.push('/login')
  }

  const name = session?.user?.name || session?.user?.email?.split('@')[0] || ''
  const email = session?.user?.email ?? ''
  const hourly = companies?.filter(c => !c.archived) ?? null
  const paying = payCompanies?.filter(c => !c.archived) ?? null
  const work = profile ? workProfileOf(profile.workType) : null
  // Invitar choferes, como las demás opciones de manejo
  const drives = !profile || offersDrivingTools(profile.workType)
  const WorkIcon = work ? WORK_ICONS[work.value] : WORK_ICONS.other
  const vehicleState = useFetchData<VehicleList>(authed && drives ? `/api/vehicles?r=${vehicleKey}` : null)
  const vehicles = vehicleState.loading ? undefined : vehicleState.data
  const vehicleCount = vehicles?.vehicles.filter(v => !v.archived).length ?? 0
  // El nombre con que los otros choferes de Larry's ven tus ratings de pasajeros
  const rater = useFetchData<{ name: string | null; suggestion: string | null }>(authed && drives ? `/api/driver-profile?r=${raterKey}` : null)

  return (
    <div className="min-h-[100dvh] bg-canvas font-notion">
      <AppTopBar title="Configuración" onBack={goBack} />

      <main className="mx-auto max-w-3xl space-y-7 px-4 pb-16 pt-6">
        {/* Cuenta */}
        <div className="flex items-center gap-3.5 px-1 animate-card-in">
          {authed ? (
            <>
              <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-brand text-[15px] font-bold text-white">
                {initialsOf(name)}
              </span>
              <div className="min-w-0">
                <div className="truncate text-[18px] font-bold text-ink">{name}</div>
                {email && <div className="truncate text-[13px] text-ink-2">{email}</div>}
              </div>
            </>
          ) : (
            <>
              <span className="h-12 w-12 flex-shrink-0 animate-pulse rounded-full bg-ink/[0.08]" />
              <div className="space-y-2">
                <div className="h-4 w-36 animate-pulse rounded bg-ink/[0.08]" />
                <div className="h-3 w-48 animate-pulse rounded bg-ink/[0.06]" />
              </div>
            </>
          )}
        </div>

        <Section title="Trabajo" delay={60}>
          <Row
            icon={<WorkIcon className="h-5 w-5" />}
            tint="#0f7b6c"
            title="Tu trabajo"
            description={profile ? (work ? `${work.label} · la app se adapta a tu oficio` : 'Elige a qué te dedicas y la app se adapta') : 'Cargando…'}
            onClick={() => { if (profile) setManager('work') }}
          />
          {/* La guía sin terminar: sigue donde se quedó */}
          {guide?.current && (
            <Row
              icon={<Rocket className="h-5 w-5" />}
              tint="#7c5cff"
              title="Guía para empezar"
              description={`${guide.doneCount} de ${guide.steps.length} niveles · sigue: ${guide.current.title}`}
              onClick={() => guide.current && guide.start(guide.current.id)}
            />
          )}
          <Row
            icon={<Building2 className="h-5 w-5" />}
            tint="#2e75cc"
            title="Empresa"
            description={orgStatus(memberships)}
            busy={busy === 'team'}
            onClick={() => { setBusy('team'); router.push('/team') }}
          />
          <Row
            icon={<Clock className="h-5 w-5" />}
            tint="#37352f"
            title="Compañías por hora"
            description={hourly ? `${plural(hourly.length, 'compañía', 'compañías')} · tarifa, overtime y frecuencia de pago` : 'Cargando…'}
            onClick={() => { if (companies) setManager('hourly') }}
          />
          <Row
            icon={<DollarSign className="h-5 w-5" />}
            tint={PAY_ACCENT}
            title="Compañías de Por Pago"
            description={paying ? (paying.length > 0 ? `${plural(paying.length, 'compañía', 'compañías')} · por día, por trabajo o variable` : 'Ninguna todavía · por día, por trabajo o variable') : 'Cargando…'}
            onClick={() => { if (payCompanies) setManager('payment') }}
          />
        </Section>

        {drives && (
          <Section title="Vehículo" delay={75}>
            <Row
              icon={<Car className="h-5 w-5" />}
              tint="#d9730d"
              title={vehicleCount > 1 ? 'Tus vehículos' : 'Tu vehículo'}
              description={vehicleStatus(vehicles)}
              guide="vehicle"
              onClick={() => setManager('vehicle')}
            />
            <Row
              icon={<Mail className="h-5 w-5" />}
              tint="#0284c7"
              title="Trabajos por correo"
              description="Los de LPC y Dignitary llegan solos a Próximos"
              onClick={() => setManager('dispatch')}
            />
            <Row
              icon={<Star className="h-5 w-5" />}
              tint="#d97706"
              title="Tu nombre en los ratings"
              description={rater.loading ? 'Cargando…' : rater.data?.name ? `Los choferes de Larry's te ven como «${rater.data.name}»` : 'Se pide la primera vez que calificas a un pasajero'}
              onClick={() => { if (!rater.loading) setManager('rater') }}
            />
          </Section>
        )}

        {drives && (
          <Section title="Invitar" delay={90}>
            <Row
              icon={<UserPlus className="h-5 w-5" />}
              tint="#16a34a"
              title="Invitar a un chofer"
              description="Cada uno con su propia cuenta · nadie ve lo de otro"
              onClick={() => setManager('invite')}
            />
          </Section>
        )}

        <Section title="Preferencias" delay={105}>
          <ChoiceRow
            icon={<Languages className="h-5 w-5" />}
            tint="#7c5cff"
            title="Idioma"
            description="Los textos de la app en este teléfono"
            value={lang}
            choices={LANG_CHOICES}
            onChange={saveLang}
          />
          <ChoiceRow
            icon={theme === 'light' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            tint="#0284c7"
            title="Apariencia"
            description={THEME_HINTS[theme]}
            value={theme}
            choices={THEME_CHOICES}
            onChange={saveTheme}
          />
        </Section>

        <Section title="Cuenta" delay={120}>
          <Row
            icon={<LogOut className="h-5 w-5" />}
            tint="#e03e3e"
            title="Cerrar sesión"
            description={email ? `Salir de ${email}` : 'Salir de esta cuenta en este teléfono'}
            busy={busy === 'logout'}
            danger
            onClick={logout}
          />
        </Section>
      </main>

      {manager === 'hourly' && companies && (
        <CompanyManager
          companies={companies}
          onClose={() => setManager(null)}
          // La hoja ya refresca la lista y muestra sus propios avisos
          onChanged={() => {}}
        />
      )}
      {manager === 'invite' && <InviteDriverSheet onClose={() => setManager(null)} />}
      {sheet === 'dispatch' && (
        <DispatchSetupSheet
          mailReturn={returnSeen ? null : mailReturn}
          onClose={() => {
            setManager(null)
            if (mailReturn && !returnSeen) {
              setReturnSeen(true)
              // Sin el ?correo=… en la dirección: al recargar no vuelve a salir
              router.replace('/settings', { scroll: false })
            }
          }}
        />
      )}
      {manager === 'rater' && (
        <DriverNameSheet
          name={rater.data?.name ?? null}
          suggestion={rater.data?.suggestion ?? null}
          onClose={() => setManager(null)}
          onSaved={saved => { setManager(null); setRaterKey(k => k + 1); notify(`Tus ratings salen como «${saved}»`) }}
        />
      )}
      {manager === 'vehicle' && (
        <VehiclesSheet
          onClose={() => setManager(null)}
          onChanged={text => { setVehicleKey(k => k + 1); notify(text) }}
        />
      )}
      {manager === 'work' && profile && (
        <WorkTypeSheet
          current={profile.workType}
          onClose={() => setManager(null)}
          onSaved={saved => { setManager(null); notify(`Tu trabajo: ${saved.label}`) }}
        />
      )}
      {manager === 'payment' && payCompanies && (
        <PayCompanyManager
          companies={payCompanies}
          onClose={() => setManager(null)}
          onChanged={text => { setPayKey(k => k + 1); notify(text) }}
        />
      )}
    </div>
  )
}
