import { formatCurrency } from '@/lib/utils'

// La propina en cash es del mismo monto que la de la compañía: ¿es la misma?
// Sin saberlo se contaría dos veces.

const OPTIONS = [{ value: true, label: 'Sí, es la misma' }, { value: false, label: 'No, son dos' }]

/** Los dos botones para contestar */
export function SameTipButtons({ answer, onAnswer }: { readonly answer: boolean | null; readonly onAnswer: (same: boolean) => void }) {
  return (
    <div className="mt-2 grid grid-cols-2 gap-1.5">
      {OPTIONS.map(({ value, label }) => (
        <button key={label} type="button" aria-pressed={answer === value} onClick={() => onAnswer(value)} className={`rounded-lg py-2 text-[13px] font-semibold touch-manipulation ${answer === value ? 'bg-brand text-white' : 'bg-white text-ink ring-1 ring-ink/[0.16]'}`}>{label}</button>
      ))}
    </div>
  )
}

interface CashTipQuestionProps {
  readonly amount: number
  /** Quién dice que la paga: la hoja del reporte o lo acordado con la compañía */
  readonly payer: 'sheet' | 'company'
  readonly answer: boolean | null
  readonly onAnswer: (same: boolean) => void
}

export function CashTipQuestion({ amount, payer, answer, onAnswer }: CashTipQuestionProps) {
  return (
    <div className={`rounded-lg border p-2.5 text-[13px] leading-snug text-ink ${answer === null ? 'border-amber-300 bg-amber-50' : 'border-emerald-300 bg-emerald-50'}`}>
      <p>Tienes <b>{formatCurrency(amount)}</b> de propina en cash y {payer === 'sheet' ? 'la hoja' : 'la compañía'} paga <b>{formatCurrency(amount)}</b> de Gratuity. ¿Es la misma propina?</p>
      <SameTipButtons answer={answer} onAnswer={onAnswer} />
      {answer !== null && <p className="mt-1.5 text-[12px] text-ink-2">{answer ? 'Al guardar pasa de cash a Gratuity: no se cuenta dos veces.' : 'Se quedan las dos: la de cash y la de la compañía.'}</p>}
    </div>
  )
}
