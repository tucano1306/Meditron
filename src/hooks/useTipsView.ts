'use client'

import { storedChoice } from './storedChoice'

// Ver lo ganado con o sin propinas (se recuerda en el teléfono).

export type TipsView = 'with' | 'without'

const tipsView = storedChoice<TipsView>('meditron_pay_tips_view', ['with', 'without'], 'with')

export const setTipsView = tipsView.set

export function useTipsView(): TipsView {
  return tipsView.useChoice()
}
