'use client'

import { useState } from 'react'
import { AlertTriangle, Check, Loader2, Mail, ShieldCheck, Unlink } from 'lucide-react'
import { formatDateTimeInFlorida } from '@/lib/utils'
import { MAIL_PROVIDERS, PROVIDER_LABEL, type ConnectOutcome, type MailConnectionView, type MailProvider, type MailReturn } from '@/lib/mail-connect-shared'

// «Tu correo»: conectar el Hotmail/Outlook o el Gmail donde le llegan los
// trabajos al chofer, para que Meditron los lea directo (solo los de LPC y
// Dignitary) y no tenga que reenviar nada. Los botones llevan a la página del
// permiso de Microsoft o Google; al volver, ConnectResult dice cómo salió.

const TINT: Record<MailProvider, string> = {
  microsoft: 'bg-sky-500',
  google: 'bg-rose-500',
}

const CONNECT_LABEL: Record<MailProvider, string> = {
  microsoft: 'Conectar mi Hotmail / Outlook',
  google: 'Conectar mi Gmail',
}

function when(iso: string): string {
  return formatDateTimeInFlorida(iso, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
}

function ProviderIcon({ provider }: { readonly provider: MailProvider }) {
  return (
    <span className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-white shadow-sm ${TINT[provider]}`}>
      <Mail className="h-4 w-4" />
    </span>
  )
}

interface CardProps {
  readonly connection: MailConnectionView
  readonly removing: boolean
  readonly onDisconnect: () => void
}

function ConnectionCard({ connection, removing, onDisconnect }: CardProps) {
  const [confirm, setConfirm] = useState(false)
  const { provider } = connection
  return (
    <div className="rounded-xl border border-ink/[0.09] bg-white px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        <ProviderIcon provider={provider} />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold text-ink">{PROVIDER_LABEL[provider]}</p>
          {connection.address && <p className="truncate text-[12px] text-ink-2" translate="no">{connection.address}</p>}
        </div>
        {connection.status === 'ok' && (
          <span className="flex flex-shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
            <Check className="h-3 w-3" /> Conectado
          </span>
        )}
      </div>

      {connection.status === 'reconnect' ? (
        <div className="mt-2.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[12px] text-amber-900">
          <p className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
            <span className="min-w-0">
              {connection.lastError ?? 'Vuelve a dar permiso para que tus trabajos sigan entrando solos.'}
              {connection.lastErrorCode && <span className="block text-[11px] opacity-80">{`Código: ${connection.lastErrorCode}`}</span>}
            </span>
          </p>
          <a
            href={`/api/${provider}/connect`}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-3 py-2 text-[13px] font-bold text-white touch-manipulation"
          >
            Volver a conectar
          </a>
        </div>
      ) : (
        <>
          <p className="mt-2 text-[12px] text-ink-3">
            {connection.lastOkAt ? `Última lectura: ${when(connection.lastOkAt)}` : 'Buscando tus trabajos de LPC y Dignitary…'}
          </p>
          {connection.lastError && (
            <p className="mt-1 text-[12px] text-rose-700">
              {connection.lastError}
              {connection.lastErrorCode && <span className="block text-[11px] opacity-80">{`Código: ${connection.lastErrorCode}`}</span>}
            </p>
          )}
        </>
      )}

      {confirm ? (
        <div className="mt-2.5 rounded-lg bg-ink/[0.04] px-2.5 py-2">
          <p className="text-[12px] text-ink-2">Meditron deja de leer este correo. Los trabajos que ya llegaron se quedan.</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={onDisconnect}
              disabled={removing}
              className="flex flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-rose-600 px-2.5 py-2 text-[13px] font-bold text-white disabled:opacity-60 touch-manipulation"
            >
              {removing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlink className="h-4 w-4" />} Sí, desconectar
            </button>
            <button
              type="button"
              onClick={() => setConfirm(false)}
              disabled={removing}
              className="flex-auto whitespace-nowrap rounded-lg border border-ink/[0.12] bg-white px-2.5 py-2 text-[13px] font-semibold text-ink touch-manipulation"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirm(true)}
          className="mt-1.5 flex items-center gap-1 text-[12px] font-semibold text-ink-3 hover:text-ink touch-manipulation"
        >
          <Unlink className="h-3.5 w-3.5" /> Desconectar
        </button>
      )}
    </div>
  )
}

function ConnectButton({ provider, enabled, secondary }: { readonly provider: MailProvider; readonly enabled: boolean; readonly secondary: boolean }) {
  if (!enabled) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-ink/[0.15] px-3 py-2.5 opacity-70">
        <ProviderIcon provider={provider} />
        <span className="min-w-0">
          <span className="block text-[14px] font-bold text-ink">{CONNECT_LABEL[provider]}</span>
          <span className="block text-[12px] text-ink-3">Todavía no está activado en el servidor</span>
        </span>
      </div>
    )
  }
  if (secondary) {
    return (
      <a
        href={`/api/${provider}/connect`}
        className="flex items-center gap-2.5 rounded-xl border border-ink/[0.12] bg-white px-3 py-2.5 text-[14px] font-bold text-ink touch-manipulation"
      >
        <ProviderIcon provider={provider} />
        <span className="min-w-0">
          <span className="block">{CONNECT_LABEL[provider]}</span>
          <span className="block text-[12px] font-normal text-ink-3">Si también te llegan trabajos ahí</span>
        </span>
      </a>
    )
  }
  return (
    <a
      href={`/api/${provider}/connect`}
      className="flex items-center gap-2.5 rounded-xl bg-brand-gradient px-3 py-3 text-[15px] font-bold text-white shadow-hero touch-manipulation"
    >
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-white/20">
        <Mail className="h-4 w-4" />
      </span>
      {CONNECT_LABEL[provider]}
    </a>
  )
}

interface MailConnectProps {
  readonly connections: MailConnectionView[]
  readonly providers: Record<MailProvider, boolean>
  readonly onChanged: (connections: MailConnectionView[]) => void
}

export function MailConnect({ connections, providers, onChanged }: MailConnectProps) {
  const [removing, setRemoving] = useState<MailProvider | null>(null)
  const [error, setError] = useState<string | null>(null)
  const connected = new Set(connections.map(connection => connection.provider))
  const missing = MAIL_PROVIDERS.filter(provider => !connected.has(provider))
  const any = connections.length > 0

  const disconnect = async (provider: MailProvider) => {
    setRemoving(provider)
    setError(null)
    try {
      const res = await fetch(`/api/dispatch/connections?provider=${provider}`, { method: 'DELETE' })
      const json = await res.json() as { success?: boolean; data?: MailConnectionView[]; error?: string }
      if (json.success && json.data) onChanged(json.data)
      else setError(json.error ?? 'No se pudo desconectar')
    } catch {
      setError('Sin conexión: inténtalo otra vez')
    } finally {
      setRemoving(null)
    }
  }

  return (
    <div className="space-y-2.5">
      <p className="text-[12px] font-semibold uppercase tracking-wider text-ink-2">Tu correo</p>
      {!any && (
        <p className="text-[13px] leading-relaxed text-ink-2">
          Conecta el correo donde te llegan los trabajos. Meditron lee solo los de LPC y Dignitary, también los que caen en correo no deseado, y no tienes que reenviar nada.
        </p>
      )}
      {connections.map(connection => (
        <ConnectionCard
          key={connection.provider}
          connection={connection}
          removing={removing === connection.provider}
          onDisconnect={() => { void disconnect(connection.provider) }}
        />
      ))}
      {missing.map(provider => <ConnectButton key={provider} provider={provider} enabled={providers[provider]} secondary={any} />)}
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">{error}</p>}
      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-3">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <span>
          Meditron no ve tu contraseña, no guarda tus otros correos y no manda nada desde tu cuenta. Lo desconectas cuando quieras.{' '}
          <a href="/privacidad" className="font-semibold underline">Privacidad</a>
        </span>
      </p>
    </div>
  )
}

/** Cómo salió el permiso al volver de Microsoft o Google */
const RESULT_TEXT: Record<Exclude<ConnectOutcome, 'conectado' | 'reconectar'>, string> = {
  cancelado: 'No se conectó: no se dio el permiso.',
  'sin-permiso': 'Falta el permiso para leer tus correos. Vuelve a conectar y deja marcada la casilla de leer tus correos.',
  'sin-buzon': 'Esa cuenta no tiene buzón de correo. Vuelve a conectar y elige la cuenta donde te llegan los trabajos.',
  'no-disponible': 'Conectar este correo todavía no está activado en el servidor.',
  error: 'No se pudo conectar. Inténtalo otra vez.',
}

/** Microsoft o Google no aceptaron las claves de Meditron (en Vercel): no es la cuenta del chofer */
const KEY_ERRORS = new Set(['invalid_client', 'unauthorized_client'])

/** Lo que encontró la primera lectura después de conectar */
export type FirstLook = { state: 'looking' } | { state: 'done'; upcoming: number } | { state: 'failed' }

export function ConnectResult({ result, firstLook }: { readonly result: MailReturn; readonly firstLook: FirstLook | null }) {
  const { outcome, provider, code } = result
  // Se abrió desde el aviso de que se desconectó: su tarjeta ya lo dice
  if (outcome === 'reconectar') return null
  const label = PROVIDER_LABEL[provider]
  if (outcome !== 'conectado') {
    const wrongKeys = outcome === 'error' && code !== null && KEY_ERRORS.has(code)
    return (
      <div role="alert" className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-[13px] ${outcome === 'error' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-900'}`}>
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-bold">{label}</p>
          <p>{wrongKeys ? 'Las claves de Meditron en el servidor no son correctas. No es tu cuenta: hay que corregirlas en el servidor.' : RESULT_TEXT[outcome]}</p>
          {code && <p className="mt-0.5 break-words text-[11px] opacity-80">{`Código: ${code}`}</p>}
        </div>
      </div>
    )
  }
  let detail = 'Buscando tus trabajos de LPC y Dignitary…'
  if (firstLook?.state === 'done') {
    if (firstLook.upcoming === 1) detail = 'Tienes 1 trabajo en Próximos. Los que lleguen entrarán solos.'
    else if (firstLook.upcoming > 1) detail = `Tienes ${firstLook.upcoming} trabajos en Próximos. Los que lleguen entrarán solos.`
    else detail = 'Ahora no tienes trabajos próximos. Los que lleguen entrarán solos.'
  } else if (firstLook?.state === 'failed') {
    detail = 'Tus trabajos entrarán solos en unos minutos.'
  }
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2.5 text-[13px] text-emerald-800">
      {firstLook?.state === 'looking' ? <Loader2 className="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin" /> : <Check className="mt-0.5 h-4 w-4 flex-shrink-0" />}
      <span>
        <span className="block font-bold">{`Listo: tu ${label} quedó conectado`}</span>
        {detail}
      </span>
    </div>
  )
}
