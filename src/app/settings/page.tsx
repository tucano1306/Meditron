'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { signOut, useSession } from 'next-auth/react'
import dynamic from 'next/dynamic'
import { Building2, Car, Check, ChevronRight, Clock, DollarSign, Loader2, LogOut, Rocket, UserPlus } from 'lucide-react'
import { AppTopBar, rememberSettingsOrigin, settingsReturnPath } from '@/components/AppTopBar'
import { CompanyManager } from '@/components/CompanyManager'
import { useGuide } from '@/components/guide/GuideProvider'
import { VehiclesSheet } from '@/components/VehiclesSheet'
import { WORK_ICONS, WorkTypeSheet } from '@/components/WorkTypePicker'
import { PayCompanyManager } from '@/components/payment/PayCompanyManager'
import { PAY_ACCENT } from '@/components/payment/shared'
import { useFetchData } from '@/components/payment/data'
import { resetCompanies, useCompanies } from '@/hooks/useCompanies'
import { resetProfile, useProfile } from '@/hooks/useProfile'
import { offersDrivingTools, workProfileOf } from '@/lib/work-profiles'
import type { OrgMembership } from '@/lib/org-shared'
import type { PayCompany } from '@/lib/pay-companies'
import { gallonsLabel } from '@/lib/fuel'
import { vehicleName, type VehicleList } from '@/lib/vehicle'

// Configuración: lo que no es del día a día (la empresa, las compañías y la
// cuenta). Aquí van los ajustes nuevos que se agreguen a la app.

// El código QR solo se carga al abrir la invitación
const InviteDriverSheet = dynamic(() => import('@/components/InviteDriverSheet').then(m => m.InviteDriverSheet), { ssr: false })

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
        style={{ backgroundColor: `${tint}1a`, color: tint }}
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
  const [manager, setManager] = useState<'hourly' | 'payment' | 'work' | 'invite' | 'vehicle' | null>(null)
  const [vehicleKey, setVehicleKey] = useState(0)
  const [busy, setBusy] = useState<'team' | 'logout' | null>(null)
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/login')
  }, [status, router])

  useEffect(() => { rememberSettingsOrigin() }, [])

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(id)
  }, [toast])

  // Vuelve a la pantalla desde la que se abrió (Por Hora o Por Pago); si no se sabe, al inicio
  const goBack = () => router.push(settingsReturnPath())

  const logout = async () => {
    setBusy('logout')
    await signOut({ redirect: false })
    // Que la siguiente cuenta en este teléfono no vea las compañías ni el perfil de esta
    resetCompanies()
    resetProfile()
    router.push('/login')
  }

  const notify = (text: string) => setToast({ text, id: Date.now() })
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

      {toast && (
        <div key={toast.id} className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-6">
          <div className="flex max-w-md items-center gap-3 rounded-xl bg-brand px-4 py-3 text-[13px] text-white shadow-xl animate-slide-up">
            <Check className="h-4 w-4 flex-shrink-0 text-emerald-300" />
            <span>{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  )
}
