// El logo de Meditron: un reloj abierto cuyas manecillas apuntan a una moneda
// verde (tu tiempo se vuelve pago), en blanco sobre el degradado de la app.
// Los íconos de public/icons salen de este mismo dibujo (scripts/brand-icons.mjs).

/** Solo la marca (blanca, con la moneda verde), sin fondo */
export function BrandMark({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="120 120 272 272" fill="none" aria-hidden="true" className={className}>
      <path d="M353 312A112 112 0 1 1 353 200" stroke="#fff" strokeWidth="34" strokeLinecap="round" />
      <path d="M256 190V256H316" stroke="#fff" strokeWidth="30" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="368" cy="256" r="22" fill="#34d399" />
    </svg>
  )
}

/** La marca sobre el degradado de la app. `className` le da tamaño y esquinas */
export function BrandLogo({ className = 'h-8 w-8 rounded-xl' }: { readonly className?: string }) {
  return (
    <span className={`relative flex flex-shrink-0 items-center justify-center overflow-hidden bg-hero shadow-hero ${className}`}>
      <BrandMark className="h-[56%] w-[56%]" />
    </span>
  )
}
