'use client'

import dynamic from 'next/dynamic'

// El festejo de on/off duty se baja aparte (solo se ve al cambiar de estado)
// y se precarga cuando el teléfono queda libre.

export const loadDutyCelebration = () => import('./DutyCelebration').then(m => m.DutyCelebration)

export const DutyCelebration = dynamic(loadDutyCelebration, { ssr: false, loading: () => null })
