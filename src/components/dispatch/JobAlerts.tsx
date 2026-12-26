'use client'

import { useState } from 'react'
import { BellOff, BellRing, Check, ChevronDown, Loader2, Lock, Send, Volume2, X } from 'lucide-react'
import { useJobAlerts, type JobAlertsNote } from '@/hooks/useJobAlerts'

// Los avisos de trabajos nuevos en este teléfono: la invitación en Próximos y
// la sección de «Trabajos por correo» para activarlos, probarlos (ya o con la
// app cerrada) o quitarlos, y los pasos para que el teléfono los haga sonar y
// los muestre en pantalla con la app cerrada.

const PROMPT_KEY = 'meditron_job_alerts_prompt_hidden'

function promptHiddenSaved(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(PROMPT_KEY) === '1'
  } catch {
    return false
  }
}

function Note({ note }: { readonly note: JobAlertsNote | null }) {
  if (!note) return null
  return (
    <p role="status" className={`rounded-lg px-3 py-2 text-[12px] font-medium ${note.tone === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
      {note.text}
    </p>
  )
}

function BellBadge({ ringing }: { readonly ringing: boolean }) {
  return (
    <span className="relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-md shadow-orange-500/30">
      <BellRing className={`h-6 w-6 ${ringing ? 'bell-ring' : ''}`} />
      {ringing && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[rgb(var(--surface))]" />}
    </span>
  )
}

/** Cómo desbloquearlos si se dijo «No permitir» */
const UNBLOCK_STEPS = 'Ajustes del teléfono → Apps → Meditron (o Chrome) → Notificaciones → Permitir'

type TestAlert = (options?: { later?: boolean }) => Promise<void>

/** La prueba con la app cerrada: llega a los 10 segundos, con el sonido que pone el teléfono */
function LaterTestButton({ busy, test }: { readonly busy: boolean; readonly test: TestAlert }) {
  return (
    <button
      type="button"
      onClick={() => { void test({ later: true }) }}
      disabled={busy}
      className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-600/30 bg-white px-3 py-2.5 text-[14px] font-bold text-emerald-800 shadow-sm disabled:opacity-60 touch-manipulation"
    >
      <Lock className="h-4 w-4" /> Probar con la app cerrada
    </button>
  )
}

/**
 * Con la app cerrada, el sonido y el aviso grande arriba los decide el teléfono
 * (Android pone los avisos de las apps web sin ventana emergente): los pasos
 * para activarlos una vez.
 */
function LoudAlertSteps() {
  return (
    <details className="group rounded-xl bg-white/80 px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-bold text-ink [&::-webkit-details-marker]:hidden">
        <Volume2 className="h-4 w-4 flex-shrink-0 text-orange-500" />
        <span className="min-w-0 flex-1">¿Con la app cerrada no suena o no sale en la pantalla?</span>
        <ChevronDown className="h-4 w-4 flex-shrink-0 text-ink-3 transition-transform group-open:rotate-180" />
      </summary>
      <p className="mt-2">Con la app cerrada, el sonido y el aviso grande arriba los pone el teléfono. Se activa una sola vez:</p>
      <ol className="mt-1.5 list-decimal space-y-1 pl-5">
        <li>Toca <strong className="text-ink">Probar con la app cerrada</strong> y sal de la app.</li>
        <li>Cuando llegue, <strong className="text-ink">mantén presionado</strong> el aviso de Meditron y toca <strong className="text-ink">⚙ Configuración</strong>.</li>
        <li>Elige <strong className="text-ink">Predeterminado</strong> (no «Silencio»).</li>
        <li>Activa <strong className="text-ink">Mostrar en pantalla</strong> (en algunos teléfonos se llama <strong className="text-ink">Emergente</strong>).</li>
        <li>En <strong className="text-ink">Sonido</strong>, elige uno fuerte.</li>
      </ol>
      <p className="mt-1.5">Revisa también que el teléfono no esté en silencio ni en «No molestar». Con la app abierta, el aviso sale en toda la pantalla con su timbre.</p>
    </details>
  )
}

/**
 * La invitación arriba de Próximos, hasta que se activen o se toque «Ahora no».
 * Con los avisos ya activados no se ve.
 */
export function JobAlertsPrompt() {
  const { status, busy, note, enable, test } = useJobAlerts()
  const [hidden, setHidden] = useState(promptHiddenSaved)
  const [justEnabled, setJustEnabled] = useState(false)

  const hide = () => {
    setHidden(true)
    setJustEnabled(false)
    try {
      localStorage.setItem(PROMPT_KEY, '1')
    } catch { /* sin almacenamiento disponible */ }
  }

  // Recién activados: lo confirma y deja probarlos
  if (justEnabled && status === 'on') {
    return (
      <div className="card-depth card-tone-emerald space-y-2.5 rounded-2xl p-3.5">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-sm">
            <Check className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-ink">¡Avisos activados!</p>
            <p className="text-[12px] text-ink-2">Cuando llegue un trabajo, el teléfono suena y te muestra el aviso, aunque la app esté cerrada.</p>
          </div>
          <button type="button" onClick={() => setJustEnabled(false)} aria-label="Cerrar" className="flex-shrink-0 rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] touch-manipulation">
            <X className="h-4 w-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => { void test() }}
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-[14px] font-bold text-white shadow-sm disabled:opacity-60 touch-manipulation"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Probar un aviso
        </button>
        <LaterTestButton busy={busy} test={test} />
        <Note note={note} />
        <LoudAlertSteps />
      </div>
    )
  }

  if (hidden || (status !== 'off' && status !== 'denied')) return null

  if (status === 'denied') {
    return (
      <div className="card-depth card-tone-rose flex items-start gap-3 rounded-2xl p-3.5">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-rose-500 text-white shadow-sm">
          <BellOff className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold text-ink">Los avisos de trabajos están bloqueados</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">Para que te suene cuando llegue uno: {UNBLOCK_STEPS}.</p>
        </div>
        <button type="button" onClick={hide} aria-label="Ahora no" className="flex-shrink-0 rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] touch-manipulation">
          <X className="h-4 w-4" />
        </button>
      </div>
    )
  }

  return (
    <div className="card-depth card-tone-amber space-y-3 rounded-2xl p-3.5" data-guide="job-alerts">
      <div className="flex items-start gap-3">
        <BellBadge ringing />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold leading-snug text-ink">Que te avise cuando llegue un trabajo</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">Suena y sale en la pantalla al instante, aunque la app esté cerrada: no se te pasa ninguno.</p>
        </div>
        <button type="button" onClick={hide} aria-label="Ahora no" className="flex-shrink-0 rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] touch-manipulation">
          <X className="h-4 w-4" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => { void enable().then(ok => setJustEnabled(ok)) }}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-3 text-[15px] font-extrabold text-white shadow-md shadow-orange-500/25 disabled:opacity-60 touch-manipulation"
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <BellRing className="h-5 w-5" />} Activar avisos
      </button>
      <Note note={note} />
    </div>
  )
}

/** En «Trabajos por correo»: cómo están los avisos en este teléfono */
export function JobAlertsSettings() {
  const { status, busy, note, enable, disable, test } = useJobAlerts()

  return (
    <div className="space-y-2.5">
      <p className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">Avisos en este teléfono</p>
      <div className={`card-depth rounded-2xl p-4 ${status === 'on' ? 'card-tone-emerald' : status === 'denied' ? 'card-tone-rose' : 'card-tone-amber'}`}>
        {status === 'checking' && (
          <div className="flex justify-center py-2"><Loader2 className="h-5 w-5 animate-spin text-ink-3" /></div>
        )}

        {status === 'unsupported' && (
          <p className="text-[13px] leading-relaxed text-ink-2">
            Este navegador no puede recibir avisos. En Android abre Meditron con <strong className="text-ink">Chrome</strong>; en iPhone, primero agrégala a la pantalla de inicio.
          </p>
        )}

        {status === 'denied' && (
          <div className="flex items-start gap-3">
            <BellOff className="mt-0.5 h-5 w-5 flex-shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink-2">
              <p className="font-bold text-ink">Están bloqueados en este teléfono</p>
              <p className="mt-0.5">Para activarlos: {UNBLOCK_STEPS}. Luego vuelve aquí.</p>
            </div>
          </div>
        )}

        {status === 'off' && (
          <div className="space-y-3">
            <div className="flex items-start gap-3">
              <BellBadge ringing={false} />
              <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink-2">
                Te suena el teléfono en cuanto llega un trabajo nuevo, y también si lo cancelan o le cambian la hora. Llega aunque la app esté cerrada.
              </p>
            </div>
            <button
              type="button"
              onClick={() => { void enable() }}
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-3 text-[15px] font-extrabold text-white shadow-md shadow-orange-500/25 disabled:opacity-60 touch-manipulation"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <BellRing className="h-5 w-5" />} Activar avisos
            </button>
          </div>
        )}

        {status === 'on' && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-[14px] font-bold text-emerald-800">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-4 w-4" /></span>
              Activados: te avisa de cada trabajo nuevo
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { void test() }}
                disabled={busy}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-[14px] font-bold text-white shadow-sm disabled:opacity-60 touch-manipulation"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Probar un aviso
              </button>
              <button
                type="button"
                onClick={() => { void disable() }}
                disabled={busy}
                className="rounded-xl border border-ink/[0.12] bg-white px-3 py-2.5 text-[13px] font-semibold text-ink-2 disabled:opacity-60 touch-manipulation"
              >
                Desactivar
              </button>
            </div>
            <LaterTestButton busy={busy} test={test} />
            {note && <Note note={note} />}
            <LoudAlertSteps />
          </div>
        )}
        {note && status !== 'on' && <div className="mt-2.5"><Note note={note} /></div>}
      </div>
    </div>
  )
}
