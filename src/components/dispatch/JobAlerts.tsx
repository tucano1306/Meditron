'use client'

import { useState } from 'react'
import { BatteryWarning, BellOff, BellRing, Check, ChevronDown, Loader2, Lock, Send, Volume2, X } from 'lucide-react'
import { useAlertDelivery } from '@/hooks/useAlertDelivery'
import { useJobAlerts, type JobAlertsNote } from '@/hooks/useJobAlerts'
import { useNow } from '@/hooks/useNow'
import { clockText, delayOf, delayText, isLate, isSlowCheck, receivedText, waitOf, whenText, type AlertDelivery } from '@/lib/alert-delivery'

// Los avisos de trabajos nuevos en este teléfono: la invitación en Próximos y
// la sección de «Trabajos por correo» para activarlos, probarlos (ya o con la
// app cerrada) o quitarlos, y los pasos para que el teléfono los haga sonar y
// los muestre en pantalla con la app cerrada. Si un aviso llegó tarde (el
// teléfono frena a Chrome con la app cerrada), lo dice y cómo quitar el freno.

const PROMPT_KEY = 'meditron_job_alerts_prompt_hidden'
/** Hasta qué aviso tardío ya se cerró la tarjeta (la hora en que llegó) */
const LATE_SEEN_KEY = 'meditron_late_alert_seen'

function promptHiddenSaved(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(PROMPT_KEY) === '1'
  } catch {
    return false
  }
}

function lateSeenSaved(): number {
  if (typeof window === 'undefined') return 0
  try {
    return Number(localStorage.getItem(LATE_SEEN_KEY)) || 0
  } catch {
    return 0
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
        <li>Elige <strong className="text-ink">Predeterminado</strong> o <strong className="text-ink">Alertar</strong> (no «Silencio»).</li>
        <li>Activa <strong className="text-ink">Mostrar en pantalla</strong> (en algunos teléfonos: <strong className="text-ink">Emergente</strong> o <strong className="text-ink">Mostrar como ventana emergente</strong>).</li>
        <li>En <strong className="text-ink">Sonido</strong>, elige uno fuerte.</li>
      </ol>
      <p className="mt-1.5">Revisa también que el teléfono no esté en silencio ni en «No molestar». Con la app abierta, el aviso sale en toda la pantalla con su timbre.</p>
      <p className="mt-1.5">Una app web no se puede abrir sola: con la app cerrada sale el aviso del teléfono. Al tocarlo, o al abrir Meditron, sale el pantallazo con el trabajo.</p>
      <p className="mt-2.5 font-bold text-ink">¿Te sale solo cuando abres la app?</p>
      <p className="mt-0.5">Es el ahorro de batería: el teléfono frena a Chrome con la app cerrada y el aviso espera. Para quitarlo:</p>
      <BatterySteps />
    </details>
  )
}

/**
 * Para que el teléfono no frene a Chrome con la app cerrada: si lo frena, el
 * aviso se queda esperando y sale recién al abrir la app. Los avisos los recibe
 * Chrome, aunque Meditron esté instalada como app.
 */
function BatterySteps() {
  return (
    <>
      <ol className="mt-1.5 list-decimal space-y-1 pl-5">
        <li>Abre <strong className="text-ink">Ajustes</strong> del teléfono → <strong className="text-ink">Apps</strong> → <strong className="text-ink">Chrome</strong>.</li>
        <li>Toca <strong className="text-ink">Batería</strong> (o «Uso de batería de la app»).</li>
        <li>Elige <strong className="text-ink">Sin restricciones</strong>. Si ves «Permitir uso en segundo plano», actívalo.</li>
        <li>Si en Apps también está <strong className="text-ink">Meditron</strong>, haz lo mismo con ella.</li>
      </ol>
      <p className="mt-1.5">Con el ahorro de batería encendido, el teléfono también los puede frenar.</p>
    </>
  )
}

/**
 * Arriba de Próximos, si el último aviso llegó tarde. Se cierra con la X y
 * vuelve si llega tarde otro.
 */
function LateAlertCard({ delivery, busy, test, note, onClose }: {
  readonly delivery: AlertDelivery
  readonly busy: boolean
  readonly test: TestAlert
  readonly note: JobAlertsNote | null
  readonly onClose: () => void
}) {
  const now = useNow(60_000)
  return (
    <div className="card-depth card-tone-rose space-y-2.5 rounded-2xl p-3.5" data-guide="late-alert">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl bg-rose-500 text-white shadow-sm">
          <BatteryWarning className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold leading-snug text-ink">El último aviso te llegó {delayText(delayOf(delivery) ?? 0)} tarde</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">Llegó: <strong className="text-ink">{receivedText(delivery, now)}</strong></p>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="flex-shrink-0 rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] touch-manipulation">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="rounded-xl bg-white/80 px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
        <p>Lo más común: el teléfono frena a Chrome con la app cerrada para ahorrar batería, y el aviso sale recién cuando abres la app. Para que te llegue al momento:</p>
        <BatterySteps />
        <p className="mt-1.5">Luego pruébalo: toca el botón de abajo y sal de la app.</p>
      </div>
      <LaterTestButton busy={busy} test={test} />
      <Note note={note} />
    </div>
  )
}

/** El camino del último aviso: el correo en Meditron, el envío y la llegada al teléfono */
function DeliveryTimeline({ delivery, now }: { readonly delivery: AlertDelivery; readonly now: number }) {
  const { mailAt, sentAt, receivedAt } = delivery
  return (
    <dl className="mt-1 space-y-0.5">
      {mailAt !== null && (
        <div className="flex items-baseline justify-between gap-3">
          <dt>El correo llegó a Meditron</dt>
          <dd className="font-bold tabular-nums text-ink">{clockText(mailAt, receivedAt, now)}</dd>
        </div>
      )}
      {sentAt !== null && (
        <div className="flex items-baseline justify-between gap-3">
          <dt>Meditron mandó el aviso</dt>
          <dd className="font-bold tabular-nums text-ink">{clockText(sentAt, receivedAt, now)}</dd>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-3">
        <dt>Llegó a tu teléfono</dt>
        <dd className="font-bold tabular-nums text-ink">{whenText(receivedAt, now)}</dd>
      </div>
    </dl>
  )
}

/**
 * En «Avisos en este teléfono»: cómo llegó el último aviso. Si tardó, los pasos para quitar
 * el freno de batería. Con los de trabajos (traen la hora del correo) dice
 * además si la demora fue de Meditron en ver el correo.
 */
function DeliveryStatus({ delivery }: { readonly delivery: AlertDelivery | null }) {
  const now = useNow(60_000)
  if (!delivery) return null
  const when = delivery.mailAt === null
    ? <p className="mt-0.5">Llegó: <strong className="text-ink">{receivedText(delivery, now)}</strong></p>
    : <DeliveryTimeline delivery={delivery} now={now} />
  const slowCheck = isSlowCheck(delivery) && (
    <p className="mt-1.5">Meditron tardó {delayText(waitOf(delivery) ?? 0)} en ver el correo (lo normal es hasta unos 10 min). Esa parte no es de tu teléfono.</p>
  )
  if (isLate(delivery)) {
    return (
      <div className="rounded-xl bg-white/80 px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
        <p className="flex items-center gap-2 font-bold text-rose-700">
          <BatteryWarning className="h-4 w-4 flex-shrink-0" />
          <span>El último aviso llegó {delayText(delayOf(delivery) ?? 0)} tarde</span>
        </p>
        {when}
        {slowCheck}
        <p className="mt-1.5">Lo más común: el teléfono frena a Chrome con la app cerrada para ahorrar batería. Para que lleguen al momento:</p>
        <BatterySteps />
      </div>
    )
  }
  return (
    <div className="rounded-xl bg-white/80 px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
      <p className="flex items-center gap-2 font-bold text-ink">
        {!delivery.appOpen && <Check className="h-4 w-4 flex-shrink-0 text-emerald-600" />}
        <span>{delivery.appOpen ? 'El último aviso llegó al momento, con la app abierta' : 'El último aviso llegó al momento, con la app cerrada'}</span>
      </p>
      {when}
      {slowCheck}
      {delivery.appOpen && <p className="mt-1">Para probarlo con la app cerrada: toca «Probar con la app cerrada» y sal de la app.</p>}
    </div>
  )
}

/**
 * La invitación arriba de Próximos, hasta que se activen o se toque «Ahora no».
 * Con los avisos ya activados no se ve, salvo si el último llegó tarde: entonces
 * dice cómo quitarle al teléfono el freno de batería.
 */
export function JobAlertsPrompt() {
  const { status, busy, note, enable, test } = useJobAlerts()
  const delivery = useAlertDelivery()
  const [hidden, setHidden] = useState(promptHiddenSaved)
  const [justEnabled, setJustEnabled] = useState(false)
  const [lateSeen, setLateSeen] = useState(lateSeenSaved)

  const hide = () => {
    setHidden(true)
    setJustEnabled(false)
    try {
      localStorage.setItem(PROMPT_KEY, '1')
    } catch { /* sin almacenamiento disponible */ }
  }

  const closeLate = (receivedAt: number) => {
    setLateSeen(receivedAt)
    try {
      localStorage.setItem(LATE_SEEN_KEY, String(receivedAt))
    } catch { /* sin almacenamiento disponible */ }
  }

  if (status === 'on' && !justEnabled && delivery && isLate(delivery) && delivery.receivedAt > lateSeen) {
    return <LateAlertCard delivery={delivery} busy={busy} test={test} note={note} onClose={() => closeLate(delivery.receivedAt)} />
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
  const delivery = useAlertDelivery()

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
            <DeliveryStatus delivery={delivery} />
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
