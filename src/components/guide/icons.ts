import { Briefcase, Building2, Car, Fuel, Gauge, HandCoins, type LucideIcon } from 'lucide-react'
import type { GuideStepId } from '@/lib/guide'

/** Ícono de cada nivel de la guía */
export const GUIDE_ICONS: Record<GuideStepId, LucideIcon> = {
  company: Building2,
  vehicle: Car,
  fuel: Fuel,
  job: Briefcase,
  fuelCycle: Gauge,
  paid: HandCoins,
}
