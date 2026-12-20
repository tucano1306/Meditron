// Lo que la tarjeta de un trabajo necesita y las listas no enseñan. Toda ruta que
// arme los trabajos campo por campo lo manda: sin la propina en cash o sin saber
// que ya se cotejó, la tarjeta sumaría la propina dos veces al editarla.

interface CardRow {
  tip: number
  reconciledAt: Date | null
  tripFrom: string | null
  tripTo: string | null
  tripMiles: number | null
  tripMinutes: number | null
  tripRoundTrip: boolean
  tripPhotoCount: number
  emailedAt: Date | null
  emailedTo: string | null
}

export interface EntryCardFields extends Omit<CardRow, 'reconciledAt' | 'emailedAt'> {
  reconciledAt: string | null
  emailedAt: string | null
}

export function entryCardFields(row: CardRow): EntryCardFields {
  return {
    tip: row.tip,
    reconciledAt: row.reconciledAt?.toISOString() ?? null,
    tripFrom: row.tripFrom,
    tripTo: row.tripTo,
    tripMiles: row.tripMiles,
    tripMinutes: row.tripMinutes,
    tripRoundTrip: row.tripRoundTrip,
    tripPhotoCount: row.tripPhotoCount,
    emailedAt: row.emailedAt?.toISOString() ?? null,
    emailedTo: row.emailedTo,
  }
}
