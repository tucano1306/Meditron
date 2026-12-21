'use client'

import dynamic from 'next/dynamic'
import { PanelSkeleton } from '@/components/ui/PanelSkeleton'
import { loadDutyCelebration } from '@/components/duty/lazy'

// Pestañas, hojas y ventanas de Por Hora que no se ven al abrir: su código se
// baja aparte para que la primera pantalla cargue rápido, y se precarga cuando
// el teléfono queda libre (HOURLY_PRELOADS con usePreloadOnIdle).

const load = {
  entryModal: () => import('./EntryDetailModal').then(m => m.EntryDetailModal),
  weekHistory: () => import('./WeekHistory').then(m => m.WeekHistory),
  payWeeksList: () => import('./PayWeeks').then(m => m.PayWeeksList),
  payWeeksSummary: () => import('./PayWeeks').then(m => m.PayWeeksSummary),
  currentPeriodSheet: () => import('./PayWeeks').then(m => m.CurrentPeriodSheet),
  weeklySummary: () => import('./WeeklySummaryCard').then(m => m.WeeklySummaryCard),
  exportCard: () => import('./ExportCard').then(m => m.ExportCard),
  rateCalculator: () => import('./RateCalculator').then(m => m.RateCalculator),
  companySearch: () => import('./CompanySearch').then(m => m.CompanySearch),
  companyManager: () => import('./CompanyManager').then(m => m.CompanyManager),
  payrollReport: () => import('./payroll/PayrollReportSheet').then(m => m.PayrollReportSheet),
  reviewedPay: () => import('./payroll/ReviewedPaySheet').then(m => m.ReviewedPaySheet),
  savedReview: () => import('./payroll/SavedReviewSheet').then(m => m.SavedReviewSheet),
}

/** Ventana de un turno: se abre al tocarlo */
export const EntryDetailModal = dynamic(load.entryModal, { ssr: false, loading: () => null })
export const WeekHistory = dynamic(load.weekHistory, { ssr: false, loading: PanelSkeleton })
export const PayWeeksList = dynamic(load.payWeeksList, { ssr: false, loading: PanelSkeleton })
export const PayWeeksSummary = dynamic(load.payWeeksSummary, { ssr: false, loading: PanelSkeleton })
/** Hoja del periodo actual: se abre al tocar la tarjeta de la semana (mismo archivo que las semanas, ya precargado) */
export const CurrentPeriodSheet = dynamic(load.currentPeriodSheet, { ssr: false, loading: () => null })
export const WeeklySummaryCard = dynamic(load.weeklySummary, { ssr: false, loading: PanelSkeleton })
export const ExportCard = dynamic(load.exportCard, { ssr: false, loading: () => null })
export const RateCalculator = dynamic(load.rateCalculator, { ssr: false, loading: PanelSkeleton })
export const CompanySearch = dynamic(load.companySearch, { ssr: false, loading: PanelSkeleton })
export const CompanyManager = dynamic(load.companyManager, { ssr: false, loading: () => null })
/** Cotejar el reporte de pago de la compañía con los trabajos */
export const PayrollReportSheet = dynamic(load.payrollReport, { ssr: false, loading: () => null })
/** Los trabajos revisados con el reporte: lo que llevas para cobrar */
export const ReviewedPaySheet = dynamic(load.reviewedPay, { ssr: false, loading: () => null })
/** La revisión guardada de un trabajo ya cotejado: la foto de su hoja y lo tuyo frente a lo que pagaron */
export const SavedReviewSheet = dynamic(load.savedReview, { ssr: false, loading: () => null })

/** Lo que más se toca primero: un turno y las semanas */
export const HOURLY_PRELOADS = [
  load.entryModal, load.payWeeksList, load.weekHistory, load.weeklySummary, load.exportCard,
  load.rateCalculator, load.companySearch, load.companyManager, load.payrollReport, load.reviewedPay, load.savedReview, loadDutyCelebration,
] as const
