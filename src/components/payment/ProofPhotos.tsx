'use client'

import { useState, type ReactNode } from 'react'
import { ImageIcon } from 'lucide-react'
import { PhotoViewer } from '../ui/PhotoViewer'
import { proofSrc, type ProofPhoto } from './pay-proofs'

// Las fotos que respaldan un cobro (el reporte de pago, el depósito o el
// talonario), en pequeño; al tocarlas se ven grandes. No se quitan: son el
// respaldo de lo cobrado.

interface ProofPhotosProps {
  readonly photos: readonly ProofPhoto[]
  /** Arriba del visor ("Foto del reporte de pago") */
  readonly label: string
  /** Al lado de las fotos */
  readonly children?: ReactNode
}

export function ProofPhotos({ photos, label, children }: ProofPhotosProps) {
  const [viewing, setViewing] = useState<number | null>(null)
  if (photos.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2" data-proof-photos>
      {photos.map((photo, i) => (
        <button
          key={photo.id}
          type="button"
          onClick={() => setViewing(i)}
          aria-label={`Ver la foto ${i + 1} del pago`}
          className="relative h-16 w-12 flex-shrink-0 overflow-hidden rounded-lg border border-ink/[0.16] bg-ink/[0.04] touch-manipulation"
        >
          <ImageIcon className="absolute inset-0 m-auto h-4 w-4 text-ink-4" aria-hidden />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={proofSrc(photo.id)} alt="" className="relative h-full w-full object-cover" />
        </button>
      ))}
      {children && <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink-2">{children}</span>}
      {viewing !== null && (
        <PhotoViewer
          photos={photos}
          srcOf={photo => proofSrc(photo.id)}
          name="Foto"
          label={label}
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  )
}
