'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, Bus, Car, Check, Copy, Loader2, Mail, ShieldCheck } from 'lucide-react'
import { BottomSheet } from '@/components/ui/BottomSheet'
import { formatDateTimeInFlorida } from '@/lib/utils'
import { JobAlertsSettings } from './JobAlerts'

// «Trabajos por correo»: la dirección de Meditron del chofer, los avisos en
// este teléfono, los pasos para que Outlook (Hotmail) le reenvíe los trabajos
// de LPC y Dignitary, y a qué compañía va cada clase de vehículo (carros a Por
// Pago, buses a Por Hora).

interface Choice {
  id: string
  name: string
}

interface InboxView {
  address: string | null
  carPayCompanyId: string | null
  busCompanyId: string | null
  lastMailAt: string | null
  payCompanies: Choice[]
  companies: Choice[]
  mailbox: { configured: boolean; lastOkAt: string | null; lastError: string | null }
}

const SENDER_DOMAINS = ['larryslimo.com', 'dignitaryservices.com']

function when(iso: string): string {
  return formatDateTimeInFlorida(iso, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
}

function Step({ n, title, children }: { readonly n: number; readonly title: string; readonly children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-sky-500 text-[12px] font-bold text-white">{n}</span>
      <div className="min-w-0 flex-1 pb-1">
        <p className="text-[14px] font-bold text-ink">{title}</p>
        <div className="mt-1 space-y-1 text-[13px] leading-relaxed text-ink-2">{children}</div>
      </div>
    </li>
  )
}

function Path({ children }: { readonly children: string }) {
  return <span className="rounded bg-ink/[0.06] px-1 py-0.5 font-semibold text-ink">{children}</span>
}

interface PickerProps {
  readonly icon: ReactNode
  readonly title: string
  readonly hint: string
  readonly value: string | null
  readonly choices: Choice[]
  readonly saving: boolean
  readonly onChange: (id: string | null) => void
}

function CompanyPicker({ icon, title, hint, value, choices, saving, onChange }: PickerProps) {
  return (
    <label className="block rounded-xl border border-ink/[0.09] bg-white px-3 py-2.5">
      <span className="flex items-center gap-2 text-[13px] font-bold text-ink [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-sky-600">
        {icon} {title}
        {saving && <Loader2 className="ml-auto animate-spin text-ink-3" />}
      </span>
      <span className="mt-0.5 block text-[12px] text-ink-3">{hint}</span>
      <select
        value={value ?? ''}
        onChange={e => onChange(e.target.value || null)}
        disabled={saving}
        className="mt-2 w-full rounded-lg border border-ink/[0.12] bg-white px-2.5 py-2 text-[14px] text-ink disabled:opacity-60"
      >
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
        <option value="">Ninguna: preguntarme cada vez</option>
      </select>
    </label>
  )
}

export function DispatchSetupSheet({ onClose }: { readonly onClose: () => void }) {
  const [view, setView] = useState<InboxView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState<'car' | 'bus' | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/dispatch')
      .then(res => res.json())
      .then(json => {
        if (cancelled) return
        if (json.success) setView(json.data as InboxView)
        else setError(json.error ?? 'No se pudo cargar')
      })
      .catch(() => { if (!cancelled) setError('Sin conexión') })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(id)
  }, [copied])

  const copy = async () => {
    if (!view?.address) return
    try {
      await navigator.clipboard.writeText(view.address)
      setCopied(true)
    } catch {
      // Sin permiso para copiar: se selecciona para copiarla a mano
      const node = document.getElementById('dispatch-address')
      if (node) globalThis.getSelection()?.selectAllChildren(node)
    }
  }

  const save = async (kind: 'car' | 'bus', id: string | null) => {
    setSaving(kind)
    setSaveError(null)
    try {
      const res = await fetch('/api/dispatch', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'car' ? { carPayCompanyId: id } : { busCompanyId: id }),
      })
      const json = await res.json()
      if (json.success) setView(json.data as InboxView)
      else setSaveError(json.error ?? 'No se pudo guardar')
    } catch {
      setSaveError('Sin conexión: inténtalo otra vez')
    } finally {
      setSaving(null)
    }
  }

  return (
    <BottomSheet title="Trabajos por correo" subtitle="LPC Transportation y Dignitary" onClose={onClose} wide>
      <div className="space-y-5 px-5 py-4">
        {!view && !error && (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-ink-3" /></div>
        )}
        {error && <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-[13px] text-rose-700">{error}</p>}

        {view && (
          <>
            <p className="text-[13px] leading-relaxed text-ink-2">
              Cada trabajo que te manden por correo aparece solo en <strong className="text-ink">Próximos</strong>, en su compañía, con la hora, la ruta y lo que te toca. Tú solo tocas <strong className="text-ink">Comenzar</strong> cuando empiezas.
            </p>

            {/* Cómo está el buzón de Meditron */}
            {!view.mailbox.configured || !view.address ? (
              <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                El buzón de Meditron no está listo en el servidor todavía: falta la cuenta de Gmail de la app.
              </p>
            ) : view.mailbox.lastError ? (
              <p className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-[13px] text-rose-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                {view.mailbox.lastError}
              </p>
            ) : (
              <div className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-[13px] text-emerald-800">
                <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <span>
                  {view.lastMailAt ? `Último trabajo recibido: ${when(view.lastMailAt)}` : 'Aún no llega ningún trabajo a tu dirección'}
                  {view.mailbox.lastOkAt && <span className="block text-[12px] text-emerald-700/80">Buzón leído: {when(view.mailbox.lastOkAt)}</span>}
                </span>
              </div>
            )}

            {/* Que el teléfono suene cuando llegue uno */}
            {view.mailbox.configured && view.address && <JobAlertsSettings />}

            {view.address && (
              <div className="card-depth card-tone-sky rounded-2xl p-4">
                <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-sky-700">
                  <Mail className="h-3.5 w-3.5" /> Tu dirección de Meditron
                </p>
                <p id="dispatch-address" className="mt-1.5 select-all break-all font-mono text-[15px] font-bold text-ink">{view.address}</p>
                <button
                  type="button"
                  onClick={() => { void copy() }}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-gradient px-3 py-2.5 text-[14px] font-bold text-white shadow-hero touch-manipulation"
                >
                  {copied ? <><Check className="h-4 w-4" /> Copiada</> : <><Copy className="h-4 w-4" /> Copiar la dirección</>}
                </button>
                <p className="mt-2 text-[11px] text-ink-3">Es solo tuya: lo que llegue a ella entra a tu cuenta.</p>
              </div>
            )}

            <div>
              <p className="mb-3 text-[12px] font-semibold uppercase tracking-wider text-ink-2">En Outlook (Hotmail), una sola vez</p>
              <ol className="space-y-3.5">
                <Step n={1} title="Que no caigan en correo no deseado">
                  <p>Entra a <Path>outlook.com</Path> en el navegador del teléfono o la computadora.</p>
                  <p><Path>⚙️ Configuración</Path> → <Path>Correo</Path> → <Path>Correo no deseado</Path> → <Path>Remitentes y dominios seguros</Path> → <Path>Agregar</Path>:</p>
                  <p className="font-mono text-[12px] text-ink">{SENDER_DOMAINS.join(' · ')}</p>
                </Step>
                <Step n={2} title="La regla que los manda a Meditron">
                  <p><Path>⚙️ Configuración</Path> → <Path>Correo</Path> → <Path>Reglas</Path> → <Path>+ Agregar nueva regla</Path>:</p>
                  <ul className="list-disc space-y-0.5 pl-4">
                    <li>Nombre: <strong className="text-ink">Meditron</strong></li>
                    <li>Condición: <strong className="text-ink">La dirección del remitente incluye</strong> → {SENDER_DOMAINS.join(' y ')}</li>
                    <li>Acción: <strong className="text-ink">Redirigir a</strong> (o <strong className="text-ink">Reenviar a</strong>) → pega tu dirección de Meditron</li>
                    <li>Toca <strong className="text-ink">Guardar</strong></li>
                  </ul>
                  <p>Los correos te siguen llegando a Hotmail como siempre.</p>
                </Step>
                <Step n={3} title="Pruébalo">
                  <p>Reenvía a tu dirección de Meditron el correo de un trabajo que aún no has hecho. En unos minutos sale en Próximos.</p>
                  <p>Si Outlook te pide verificar tu cuenta para reenviar, hazlo. Si un día dejan de llegar, revisa que la regla siga activa: Microsoft a veces apaga el reenvío.</p>
                </Step>
              </ol>
            </div>

            <div className="space-y-2.5">
              <p className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">A qué compañía va cada trabajo</p>
              <CompanyPicker
                icon={<Car />}
                title="Carros (SUV y Sedan) → Por Pago"
                hint="Con su Flat Rate: lo que te toca se calcula con tus %"
                value={view.carPayCompanyId}
                choices={view.payCompanies}
                saving={saving === 'car'}
                onChange={id => { void save('car', id) }}
              />
              <CompanyPicker
                icon={<Bus />}
                title="Buses (Sprinter, Mini Coach y Motorcoach) → Por Hora"
                hint="Comenzar arranca el cronómetro con el vehículo"
                value={view.busCompanyId}
                choices={view.companies}
                saving={saving === 'bus'}
                onChange={id => { void save('bus', id) }}
              />
              {saveError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">{saveError}</p>}
              <p className="text-[12px] text-ink-3">Si un trabajo llega sin saber de cuál es, la app te pregunta: nunca lo pone en otra compañía por su cuenta.</p>
            </div>
          </>
        )}
      </div>
    </BottomSheet>
  )
}
