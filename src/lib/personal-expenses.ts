// Gastos personales del chofer que no son de un trabajo (comida, compras…):
// se suman por día, semana o mes, se restan de lo ganado en la semana y la
// semana se compara con la anterior. Lo comparten el servidor y la app.

export type PersonalCategory = 'food' | 'shopping' | 'other'

export const PERSONAL_CATEGORIES: readonly { value: PersonalCategory; label: string }[] = [
  { value: 'food', label: 'Comida' },
  { value: 'shopping', label: 'Compras' },
  { value: 'other', label: 'Otros' },
]

export function isPersonalCategory(value: unknown): value is PersonalCategory {
  return PERSONAL_CATEGORIES.some(c => c.value === value)
}

export function personalCategoryLabel(value: PersonalCategory): string {
  return PERSONAL_CATEGORIES.find(c => c.value === value)?.label ?? 'Otros'
}

export interface PersonalExpense {
  id: string
  /** YYYY-MM-DD (día en Florida) */
  date: string
  amount: number
  category: PersonalCategory
  note: string | null
}

export interface PersonalTotals extends Record<PersonalCategory, number> {
  total: number
  /** Gastos anotados */
  count: number
}

export const EMPTY_PERSONAL: PersonalTotals = { food: 0, shopping: 0, other: 0, total: 0, count: 0 }

const cents = (value: number) => Math.round(value * 100) / 100

/** Lo que suman unos gastos, por categoría y en total */
export function sumPersonal(expenses: readonly Pick<PersonalExpense, 'amount' | 'category'>[]): PersonalTotals {
  const totals = { ...EMPTY_PERSONAL }
  for (const { amount, category } of expenses) {
    totals[category] = cents(totals[category] + amount)
    totals.total = cents(totals.total + amount)
    totals.count += 1
  }
  return totals
}

/** Hoy, la semana (lunes a domingo) y el mes en curso */
export interface PersonalSummary {
  today: PersonalTotals
  week: PersonalTotals
  month: PersonalTotals
}

/** Cómo fue una semana comparada con la anterior */
export interface WeekComparison {
  readonly tone: 'less' | 'more' | 'same'
  /** Cuánto más (o menos) que la anterior, siempre positivo */
  readonly diff: number
  /** % de cambio; null si la anterior fue $0 */
  readonly percent: number | null
}

export function compareWeeks(current: number, previous: number): WeekComparison {
  const diff = cents(current - previous)
  const percent = previous > 0 ? Math.round((Math.abs(diff) / previous) * 100) : null
  if (Math.abs(diff) < 0.01) return { tone: 'same', diff: 0, percent: 0 }
  return { tone: diff < 0 ? 'less' : 'more', diff: Math.abs(diff), percent }
}
