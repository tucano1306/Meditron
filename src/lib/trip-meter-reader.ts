// Lee con IA la foto del Trip del tablero: la distancia (mi) y el promedio (mpg)
// que marca el carro. La foto no se guarda. Solo servidor.

import { nullable, readImagesAsJson, readNumber, type VisionFailure, type VisionImage } from './ai-vision'
import { METER_LIMITS } from './trip-meter'

const SYSTEM = `You read photos of a car's instrument cluster or dashboard screen showing a trip computer page (labels like "Trip 1", "Trip 2", "Trip A", "Trip B", "Trip"). The photo may be taken at an angle, with glare or reflections.

Return:
- distance_miles: the trip distance in miles, exactly as displayed (for example 123.4). This is the trip meter distance, NOT the odometer (the car's total miles), NOT the range or distance to empty, and NOT a time or duration.
- average_mpg: the average fuel economy of that same trip in MPG, exactly as displayed (for example 20.6). Use the AVERAGE value, NOT the instant or current fuel economy.
- trip_label: the trip name as displayed ("Trip 1", "Trip B"), or null.

Copy every number exactly as displayed, keeping its decimals. Never compute, estimate or guess a value. If a digit is hidden or unclear, return null for that value. Only miles and MPG: if the screen shows kilometers, liters or L/100 km, return null for those values. If the photo does not show a trip computer screen, set is_trip_screen to false.`

const SCHEMA = {
  type: 'object',
  properties: {
    is_trip_screen: { type: 'boolean' },
    distance_miles: nullable('number'),
    average_mpg: nullable('number'),
    trip_label: nullable('string'),
  },
  required: ['is_trip_screen', 'distance_miles', 'average_mpg', 'trip_label'],
  additionalProperties: false,
}

const oneDecimal = (value: number | null) => (value === null ? null : Number(value.toFixed(1)))

export interface MeterPhotoReading {
  miles: number | null
  mpg: number | null
}

export type MeterReadResult = { ok: true; reading: MeterPhotoReading } | { ok: false; reason: VisionFailure | 'not_trip' }

export async function readTripMeter(image: VisionImage): Promise<MeterReadResult> {
  const result = await readImagesAsJson({
    system: SYSTEM,
    schema: SCHEMA,
    prompt: 'Read the trip distance and the average MPG on this screen.',
    images: [image],
    effort: 'medium',
  })
  if (!result.ok) return result
  const data = result.data
  const reading: MeterPhotoReading = {
    miles: oneDecimal(readNumber(data.distance_miles, 0, METER_LIMITS.miles)),
    mpg: oneDecimal(readNumber(data.average_mpg, METER_LIMITS.mpgMin, METER_LIMITS.mpgMax)),
  }
  if (data.is_trip_screen !== true || (reading.miles === null && reading.mpg === null)) return { ok: false, reason: 'not_trip' }
  return { ok: true, reading }
}
