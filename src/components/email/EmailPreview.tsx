'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// Un correo tal como le va a llegar a quien lo recibe. Va en un marco aparte,
// sin scripts, para que los estilos de la app y los del correo no se mezclen.

interface EmailPreviewProps {
  readonly subject: string
  readonly html: string
}

const MIN_HEIGHT = 420

export function EmailPreview({ subject, html }: EmailPreviewProps) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(MIN_HEIGHT)

  // El marco mide lo que mide el correo: se desliza con el resto de la hoja
  const fit = useCallback(() => {
    const content = frame.current?.contentDocument?.body.firstElementChild
    if (content) setHeight(Math.max(MIN_HEIGHT, Math.ceil(content.getBoundingClientRect().height)))
  }, [])

  useEffect(() => {
    // Al girar el teléfono cambia el ancho y, con él, el alto
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [fit])

  return (
    <iframe
      ref={frame}
      title={`Vista previa: ${subject}`}
      srcDoc={html}
      // Mismo origen para poder medirlo y cargar sus fotos; los scripts siguen bloqueados
      sandbox="allow-same-origin"
      scrolling="no"
      onLoad={fit}
      style={{ height }}
      className="pointer-events-none block w-full border-0"
    />
  )
}
