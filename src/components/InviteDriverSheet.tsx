'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { create as createQr } from 'qrcode'
import { Check, Copy, MessageCircle, MessageSquareText, Share2 } from 'lucide-react'
import { DRIVER_INVITE_TEXT, driverInviteMessage, inviteUrl } from '@/lib/invite'
import { BottomSheet } from './ui/BottomSheet'
import { shownColor, withAlpha } from '@/lib/display'

// Invitar a otro chofer: el enlace al registro (con "Chofer" ya elegido) por
// WhatsApp, mensaje, otra app o código QR para escanear en persona. Quien se
// registra tiene su propia cuenta: no ve nada de quien lo invitó ni al revés.

/** Cuadros blancos alrededor del QR para que la cámara lo lea */
const QR_MARGIN = 2

function InviteQr({ value }: { readonly value: string }) {
  const qr = useMemo(() => {
    const { modules } = createQr(value, { errorCorrectionLevel: 'M' })
    let path = ''
    for (let row = 0; row < modules.size; row++) {
      for (let col = 0; col < modules.size; col++) {
        if (modules.get(row, col)) path += `M${col + QR_MARGIN} ${row + QR_MARGIN}h1v1h-1z`
      }
    }
    return { path, size: modules.size + QR_MARGIN * 2 }
  }, [value])

  return (
    <svg
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      className="h-44 w-44"
      shapeRendering="crispEdges"
      role="img"
      aria-label="Código QR para registrarse"
    >
      <rect width={qr.size} height={qr.size} fill="#ffffff" />
      <path d={qr.path} fill="#37352f" />
    </svg>
  )
}

interface ShareButtonProps {
  readonly icon: ReactNode
  readonly label: string
  readonly tint: string
  readonly href?: string
  readonly onClick?: () => void
}

function ShareButton({ icon, label, tint, href, onClick }: ShareButtonProps) {
  const className = 'flex flex-1 flex-col items-center gap-1.5 rounded-xl border border-ink/[0.1] px-2 py-3 text-[12px] font-semibold text-ink transition-colors hover:bg-ink/[0.03] touch-manipulation'
  const badge = (
    <span className="flex h-9 w-9 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(tint, 0.1), color: shownColor(tint) }}>
      {icon}
    </span>
  )
  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {badge}
        {label}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} className={className}>
      {badge}
      {label}
    </button>
  )
}

export function InviteDriverSheet({ onClose }: { readonly onClose: () => void }) {
  // La hoja solo se abre en el navegador, así que el origen ya existe
  const url = useMemo(() => inviteUrl(window.location.origin, 'driver'), [])
  const message = driverInviteMessage(url)
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const linkRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(false), 2200)
    return () => clearTimeout(id)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setCopyFailed(false)
    } catch {
      // Sin permiso para el portapapeles: se intenta a la antigua y, si
      // tampoco, queda seleccionado para copiarlo a mano
      linkRef.current?.select()
      const copiedOldWay = document.execCommand('copy')
      setCopied(copiedOldWay)
      setCopyFailed(!copiedOldWay)
    }
  }

  const shareElsewhere = async () => {
    try {
      await navigator.share({ title: 'Meditron', text: DRIVER_INVITE_TEXT, url })
    } catch {
      // Se canceló o el teléfono no lo permitió: no pasa nada
    }
  }

  return (
    <BottomSheet title="Invitar a un chofer" subtitle="Cada chofer tiene su propia cuenta" onClose={onClose}>
      <div className="space-y-5">
        <div className="flex flex-col items-center gap-2">
          <div className="rounded-2xl border border-ink/[0.09] bg-white p-2 shadow-sm">
            <InviteQr value={url} />
          </div>
          <p className="text-[12px] text-ink-2">En persona: que lo escanee con la cámara</p>
        </div>

        <div className="flex gap-2">
          <ShareButton icon={<MessageCircle className="h-[18px] w-[18px]" />} label="WhatsApp" tint="#16a34a" href={`https://wa.me/?text=${encodeURIComponent(message)}`} />
          <ShareButton icon={<MessageSquareText className="h-[18px] w-[18px]" />} label="Mensaje" tint="#2e75cc" href={`sms:?&body=${encodeURIComponent(message)}`} />
          {canShare && <ShareButton icon={<Share2 className="h-[18px] w-[18px]" />} label="Otra app" tint="#37352f" onClick={shareElsewhere} />}
        </div>

        <div>
          <div className="flex items-center gap-2 rounded-xl border border-ink/[0.14] bg-ink/[0.02] py-1.5 pl-3 pr-1.5">
            <input
              ref={linkRef}
              readOnly
              value={url}
              aria-label="Enlace de invitación"
              onFocus={e => e.target.select()}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none"
            />
            <button
              type="button"
              onClick={copy}
              className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-semibold transition-colors touch-manipulation ${copied ? 'bg-emerald-600 text-white' : 'bg-brand-gradient text-white shadow-hero hover:brightness-110'}`}
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          {copyFailed && <p className="mt-1.5 text-[12px] text-ink-2">Mantén presionado el enlace para copiarlo.</p>}
        </div>

        <ul className="space-y-1.5 rounded-xl bg-ink/[0.03] px-4 py-3 text-[12px] leading-relaxed text-ink-2">
          <li>• Se registra con su correo y su contraseña; «Chofer» ya viene elegido.</li>
          <li>• Sus compañías, trabajos, cobros y gasolina quedan solo en su cuenta.</li>
          <li>• Él no ve nada tuyo y tú no ves nada suyo.</li>
        </ul>
      </div>
    </BottomSheet>
  )
}
