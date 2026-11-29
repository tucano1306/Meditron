// Lee con IA la foto de un ticket de gasolina: fecha, hora, estación, galones,
// precio por galón y total. Solo servidor.

import { readDateKey, readImagesAsJson, readNumber, readText, readTime, nullable, type VisionFailure, type VisionImage } from './ai-vision'
import { FUEL_LIMITS } from './fuel'

export interface FuelReading {
  date: string | null
  time: string | null
  station: string | null
  gallons: number | null
  pricePerGallon: number | null
  total: number | null
  fuelType: string | null
}

const SYSTEM = `You read photos of fuel receipts from gas stations (paper tickets or pump screens). A photo may be rotated, crumpled or taken at an angle: read it in the orientation that makes the text upright.

Return:
- date: the purchase date as YYYY-MM-DD. US receipts write dates as MM/DD/YY or MM/DD/YYYY.
- time: the purchase time in 24-hour HH:MM.
- station: the station brand and city as printed ("Shell, Miami"), without street numbers or phone numbers.
- gallons: the fuel volume in US gallons. If the receipt shows liters, convert to gallons (1 gallon = 3.78541 liters).
- price_per_gallon: the price per gallon as printed.
- total: the amount paid for the fuel, including tax, as printed. If the receipt also lists other items (snacks, car wash), use only the fuel amount when it is printed on its own; otherwise use the receipt total.
- fuel_type: the grade or product as printed ("Regular", "Unleaded Plus", "Diesel").

Copy every number exactly as printed. Never compute or guess a value that is not printed, except the liters-to-gallons conversion. Use null for anything you cannot read. If the photo is not a fuel receipt, set is_receipt to false.`

const SCHEMA = {
  type: 'object',
  properties: {
    is_receipt: { type: 'boolean' },
    date: nullable('string'),
    time: nullable('string'),
    station: nullable('string'),
    gallons: nullable('number'),
    price_per_gallon: nullable('number'),
    total: nullable('number'),
    fuel_type: nullable('string'),
  },
  required: ['is_receipt', 'date', 'time', 'station', 'gallons', 'price_per_gallon', 'total', 'fuel_type'],
  additionalProperties: false,
}

const round = (value: number | null, digits: number) => (value === null ? null : Number(value.toFixed(digits)))

export type FuelReadResult = { ok: true; reading: FuelReading } | { ok: false; reason: VisionFailure | 'not_receipt' }

export async function readFuelReceipt(image: VisionImage): Promise<FuelReadResult> {
  const result = await readImagesAsJson({
    system: SYSTEM,
    schema: SCHEMA,
    prompt: 'Read this fuel receipt.',
    images: [image],
    effort: 'medium',
  })
  if (!result.ok) return result
  const data = result.data
  const reading: FuelReading = {
    date: readDateKey(data.date),
    time: readTime(data.time),
    station: readText(data.station, FUEL_LIMITS.station),
    gallons: round(readNumber(data.gallons, 0.001, FUEL_LIMITS.gallons), 3),
    pricePerGallon: round(readNumber(data.price_per_gallon, 0.001, FUEL_LIMITS.price), 3),
    total: round(readNumber(data.total, 0.01, FUEL_LIMITS.total), 2),
    fuelType: readText(data.fuel_type, FUEL_LIMITS.fuelType),
  }
  if (data.is_receipt !== true || (reading.total === null && reading.gallons === null)) return { ok: false, reason: 'not_receipt' }
  return { ok: true, reading }
}
