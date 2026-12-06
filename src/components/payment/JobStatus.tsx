import { Check } from 'lucide-react'

// Estado de un trabajo: en curso (verde, con un punto que late) o completado
// (negro) cuando el chofer lo cerró.

export function JobStatusPill({ closed, small = false }: { readonly closed: boolean; readonly small?: boolean }) {
  const size = small ? 'gap-1 px-1.5 py-0.5 text-[10px]' : 'gap-1.5 px-2.5 py-1 text-[12px]'
  if (closed) {
    return (
      <span className={`inline-flex flex-shrink-0 items-center rounded-full bg-[#191919] font-semibold text-white ${size}`}>
        <Check className={small ? 'h-2.5 w-2.5' : 'h-3.5 w-3.5'} aria-hidden />
        Completado
      </span>
    )
  }
  const dot = small ? 'h-1.5 w-1.5' : 'h-2 w-2'
  return (
    <span className={`inline-flex flex-shrink-0 items-center rounded-full bg-emerald-50 font-semibold text-emerald-700 ring-1 ring-emerald-200 ${size}`}>
      <span className={`relative flex ${dot}`} aria-hidden>
        <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 motion-safe:animate-ping" />
        <span className={`relative inline-flex rounded-full bg-emerald-500 ${dot}`} />
      </span>
      {small ? 'En curso' : 'Trabajo en curso'}
    </span>
  )
}
