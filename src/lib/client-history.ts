// Historial de un cliente que repites: todos sus viajes contigo en la misma
// compañía (ver repeat-clients), contando el de la tarjeta que se tocó, con la
// propina que te dio en cada uno. Lo trae GET /api/client-history
// (client-history-store) y lo muestra ClientHistorySheet.

/** De qué se pide el historial: un trabajo de Por Pago o un próximo */
export interface HistoryTarget {
  readonly kind: 'job' | 'upcoming'
  readonly id: string
}

export interface ClientHistoryVisit {
  readonly id: string
  /** Un trabajo de Por Pago, uno de Por Hora o un próximo de antes (todavía sin hacer) */
  readonly source: 'payment' | 'hourly' | 'upcoming'
  /** Cuándo fue o será (ISO); null: un próximo sin hora */
  readonly at: string | null
  readonly jobNumber: string | null
  readonly from: string | null
  readonly to: string | null
  /** La propina que te dio (0: ninguna) */
  readonly tip: number
  /** Lo que te tocó sin la propina (null: todavía no se sabe) */
  readonly earned: number | null
  /** Lo que duró en segundos (null: todavía no se sabe) */
  readonly seconds: number | null
  /** done: terminado; open: sin cerrar; upcoming: todavía no se hace */
  readonly state: 'done' | 'open' | 'upcoming'
  /**
   * Se reconoció por la misma dirección y no por el nombre: el nombre que
   * decía ese viaje (null: no decía ninguno)
   */
  readonly byAddress?: { readonly name: string | null }
  /** El viaje de la tarjeta que se tocó */
  readonly current?: boolean
}

export interface ClientHistory {
  /** El cliente como lo dice el trabajo que se tocó */
  readonly name: string | null
  readonly companyName: string | null
  /** Sus viajes contigo, contando el que se tocó; en cuántos te dio propina y cuánto en total */
  readonly trips: number
  readonly tips: number
  readonly tipTotal: number
  /** El más reciente primero, con el que se tocó */
  readonly visits: readonly ClientHistoryVisit[]
}

export function tipTimesLabel(tips: number): string {
  return tips === 1 ? 'Te dio propina 1 vez' : `Te dio propina ${tips} veces`
}

/** "2 viajes contigo": todos sus viajes, contando el de la tarjeta */
export function tripsLabel(count: number): string {
  return count === 1 ? '1 viaje contigo' : `${count} viajes contigo`
}

/** Un próximo, que todavía no se hace: "Su viaje número 2 contigo" */
export function tripNumberLabel(count: number): string {
  return `Su viaje número ${count} contigo`
}
