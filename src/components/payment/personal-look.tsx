import type { ReactNode } from 'react'
import { ShoppingBag, UtensilsCrossed, Wallet } from 'lucide-react'
import type { PersonalCategory } from '@/lib/personal-expenses'

// Ícono y color de cada categoría de gasto personal (Gastos y Resumen)

export const PERSONAL_LOOK: Record<PersonalCategory, { readonly icon: ReactNode; readonly color: string }> = {
  food: { icon: <UtensilsCrossed className="h-4 w-4" />, color: '#f59e0b' },
  shopping: { icon: <ShoppingBag className="h-4 w-4" />, color: '#ec4899' },
  other: { icon: <Wallet className="h-4 w-4" />, color: '#64748b' },
}
