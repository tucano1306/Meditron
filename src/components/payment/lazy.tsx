'use client'

import dynamic from 'next/dynamic'
import { PanelSkeleton } from '@/components/ui/PanelSkeleton'
import { loadDutyCelebration } from '@/components/duty/lazy'

// Pestañas y hojas de Por Pago que no se ven al abrir: su código se baja
// aparte para que la primera pantalla cargue rápido, y se precarga cuando el
// teléfono queda libre (PAYMENT_PRELOADS con usePreloadOnIdle).

const load = {
  collect: () => import('./PaymentCollectPanel').then(m => m.PaymentCollectPanel),
  insights: () => import('./PaymentInsightsPanel').then(m => m.PaymentInsightsPanel),
  search: () => import('./PaymentSearchPanel').then(m => m.PaymentSearchPanel),
  fuel: () => import('@/components/fuel/FuelPanel').then(m => m.FuelPanel),
  expenses: () => import('./ExpensesTab').then(m => m.ExpensesTab),
  tips: () => import('./CashTipsPanel').then(m => m.CashTipsPanel),
  jobSheet: () => import('./PaymentJobSheet').then(m => m.PaymentJobSheet),
  dayTotalSheet: () => import('./DayTotalSheet').then(m => m.DayTotalSheet),
  companies: () => import('./PayCompanyManager').then(m => m.PayCompanyManager),
  companyMenu: () => import('./PayCompanyMenu').then(m => m.PayCompanyMenu),
  fareImport: () => import('@/components/fare/FareImportSheet').then(m => m.FareImportSheet),
  payrollReport: () => import('@/components/payroll/PayrollReportSheet').then(m => m.PayrollReportSheet),
  payrollImport: () => import('@/components/fare/PayrollImportSheet').then(m => m.PayrollImportSheet),
}

export const PaymentCollectPanel = dynamic(load.collect, { ssr: false, loading: PanelSkeleton })
export const PaymentInsightsPanel = dynamic(load.insights, { ssr: false, loading: PanelSkeleton })
export const PaymentSearchPanel = dynamic(load.search, { ssr: false, loading: PanelSkeleton })
export const FuelPanel = dynamic(load.fuel, { ssr: false, loading: PanelSkeleton })
export const ExpensesTab = dynamic(load.expenses, { ssr: false, loading: PanelSkeleton })
export const CashTipsPanel = dynamic(load.tips, { ssr: false, loading: PanelSkeleton })
export const PaymentJobSheet = dynamic(load.jobSheet, { ssr: false, loading: () => null })
export const DayTotalSheet = dynamic(load.dayTotalSheet, { ssr: false, loading: () => null })
export const PayCompanyManager = dynamic(load.companies, { ssr: false, loading: () => null })
export const PayCompanyMenu = dynamic(load.companyMenu, { ssr: false, loading: () => null })
export const FareImportSheet = dynamic(load.fareImport, { ssr: false, loading: () => null })
export const PayrollReportSheet = dynamic(load.payrollReport, { ssr: false, loading: () => null })
export const PayrollImportSheet = dynamic(load.payrollImport, { ssr: false, loading: () => null })

/** Lo que más se toca primero: la hoja del trabajo y Cobros */
export const PAYMENT_PRELOADS = [
  load.jobSheet, load.dayTotalSheet, load.collect, load.insights, load.search, load.fuel, load.expenses, load.tips,
  load.companies, load.companyMenu, load.fareImport, load.payrollReport, load.payrollImport, loadDutyCelebration,
] as const
