// Qué vehículo es, escrito como sea ("56 Passenger Motor Coach" es un
// motorcoach). Sin dependencias: lo usan las tarifas (companies) y lo acordado
// por vehículo (pay-guide), en el servidor y en la app.

/** Sin acentos ni mayúsculas */
export const plain = (text: string) => text.normalize('NFD').replaceAll(/[̀-ͯ]/g, '').toLowerCase()

const KNOWN_VEHICLES: readonly { value: string; test: RegExp }[] = [
  { value: 'mini-bus', test: /\bmini ?(?:bus|coach)/ },
  { value: 'motorcoach', test: /\bmotor ?coach/ },
  { value: 'sprinter', test: /\bsprinter/ },
]

/** El de la lista que es, escrito como sea: "56 Passenger Motor Coach" → motorcoach, "Mini Coach" → mini-bus */
function knownVehicle(text: string): string | null {
  const clean = plain(text).replaceAll(/[^a-z0-9]+/g, ' ')
  return KNOWN_VEHICLES.find(known => known.test.test(clean))?.value ?? null
}

/** Para comparar vehículos: el de la lista o, si no está, su nombre sin mayúsculas ni signos */
export function vehicleKind(vehicle: string | null | undefined): string | null {
  if (!vehicle?.trim()) return null
  return knownVehicle(vehicle) ?? plain(vehicle).replaceAll(/[^a-z0-9]+/g, ' ').trim()
}

/** El vehículo de la hoja como se guarda en el trabajo */
export function vehicleFromReport(vehicle: string | null): string | null {
  const text = vehicle?.replaceAll(/\s+/g, ' ').trim()
  return text ? knownVehicle(text) ?? text : null
}

/** Dos nombres de vehículos de la lista que no son el mismo (los demás no se pueden comparar) */
export function differentVehicles(a: string | null | undefined, b: string | null | undefined): boolean {
  const [first, second] = [a ? knownVehicle(a) : null, b ? knownVehicle(b) : null]
  return first !== null && second !== null && first !== second
}
