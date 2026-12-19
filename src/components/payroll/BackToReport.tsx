import { ArrowLeft } from 'lucide-react'

/** Arriba de un trabajo que se abrió desde la revisión del reporte (u otra hoja): sigue ahí detrás */
export function BackToReport({ onClick, label = 'Volver a la revisión del reporte' }: { readonly onClick: () => void; readonly label?: string }) {
  return (
    <button type="button" onClick={onClick} className="mx-4 mb-2 mt-1 flex items-center justify-center gap-1.5 rounded-xl bg-brand-soft py-2.5 text-[13px] font-semibold text-brand hover:brightness-95 touch-manipulation sm:mt-4">
      <ArrowLeft className="h-4 w-4" />{label}
    </button>
  )
}
