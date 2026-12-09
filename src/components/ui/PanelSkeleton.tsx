/** Lugar de una pestaña mientras llega su código (casi nunca se ve: se precarga) */
export function PanelSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Cargando">
      <div className="h-24 animate-pulse rounded-2xl bg-white" />
      <div className="h-40 animate-pulse rounded-2xl bg-white" />
    </div>
  )
}
