// Guardar al salir: las pantallas de editar no tienen botón Guardar. Lo que
// cambiaste se guarda al cerrar o volver, con un aviso de qué se guardó (o de
// por qué no se pudo). Agregar algo nuevo sigue teniendo su botón, para no
// crear nada sin querer al cerrar.

/** "a", "a y b", "a, b y c" */
export function listLabel(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} y ${items.at(-1)}`
}

/** Un campo (o varios que se nombran igual) y cómo se llama en el aviso */
export type ChangeField<T> = readonly [keyof T | readonly (keyof T)[], string]

function normalized(value: unknown): string {
  if (typeof value === 'string') return value.replaceAll(/\s+/g, ' ').trim()
  if (value === null || value === undefined) return ''
  return JSON.stringify(value)
}

/** Lo que cambió entre dos versiones, con el nombre de cada parte (sin repetir) */
export function changedParts<T>(before: T, after: T, fields: readonly ChangeField<T>[]): string[] {
  const parts: string[] = []
  for (const [keys, label] of fields) {
    const list = (Array.isArray(keys) ? keys : [keys]) as (keyof T)[]
    const changed = list.some(key => normalized(before[key]) !== normalized(after[key]))
    if (changed && !parts.includes(label)) parts.push(label)
  }
  return parts
}

/** "Se guardó: fecha y propina" */
export function savedMessage(parts: readonly string[]): string {
  return parts.length > 0 ? `Se guardó: ${listLabel(parts)}` : 'Se guardó'
}

/** Cómo está lo que se edita, para salir: qué cambió y si se puede guardar */
export interface ExitState<D> {
  /** Partes que cambiaron; vacío = nada que guardar */
  changes: string[]
  /** Por qué no se puede guardar; null = se puede */
  blocked: string | null
  draft: D
}
