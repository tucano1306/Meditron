// Misceláneos del negocio que no son de un trabajo (lavado del carro,
// accesorios, agua para los clientes…). Suman en los misceláneos de Gastos y
// se restan en las cuentas de la semana; ninguna compañía los devuelve.
// Lo comparten el servidor y la app.

export interface MiscExpense {
  id: string
  /** YYYY-MM-DD (día en Florida) */
  date: string
  amount: number
  /** En qué fue */
  note: string
}

export const MISC_LIMITS = { amount: 100_000, note: 120 } as const

/** Lo que suman unos misceláneos */
export function miscTotal(expenses: readonly Pick<MiscExpense, 'amount'>[]): number {
  return Math.round(expenses.reduce((sum, e) => sum + e.amount, 0) * 100) / 100
}

/** "1 gasto aparte" / "3 gastos aparte" */
export function miscItemsLabel(count: number): string {
  return count === 1 ? '1 gasto aparte' : `${count} gastos aparte`
}
