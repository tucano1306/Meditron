import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { overtimeRulesOf, singleRateOf, tracksJobDetails, weekLabel, type Company } from './companies'
import { extrasNames } from './job-pay'
import { capitalize, payFrequencyOf, periodWords } from './pay-schedule'
import type { PayPeriodSummary, PeriodEntry } from './pay-periods'
import type { ReportIdentity } from './report-identity'
import {
  breakLabel, dailyTotals, dayName, formatKeyLong, formatKeyShort, formatKeyUS, formatTime12, hoursDecimal, money, noteText,
} from './report-format'

// Hoja carta vertical
const PAGE_WIDTH = 612
const PAGE_HEIGHT = 792
const MARGIN = 40
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const ROW_HEIGHT = 18
const FONT_SIZE = 9
const CELL_PADDING = 4
const FOOTER_SPACE = 36
const MIN_NOTE_WIDTH = 60

const INK = rgb(0.216, 0.208, 0.184) // #37352f
const MUTED = rgb(0.47, 0.467, 0.455) // #787774
const LINE = rgb(0.85, 0.85, 0.84)
const STRIPE = rgb(0.97, 0.97, 0.965)
const WHITE = rgb(1, 1, 1)

type Align = 'left' | 'right'

interface Column {
  header: string
  width: number
  align?: Align
  value: (entry: PeriodEntry) => string
}

const serviceLabel = (type: string | null) => {
  if (!type) return ''
  return type === 'point-to-point' ? 'P2P' : 'Hourly'
}

/** Columnas según lo que registra la compañía; la nota ocupa el espacio que sobra. */
function buildColumns(company: Company, period: PayPeriodSummary): Column[] {
  const hasOvertime = overtimeRulesOf(period.rule) !== null || period.overtimeSeconds > 0
  const columns: Column[] = [{ header: 'Fecha', width: 58, value: e => formatKeyUS(e.date.slice(0, 10)) }]
  if (!tracksJobDetails(company)) columns.push({ header: 'Día', width: 52, value: e => dayName(e.date.slice(0, 10)) })
  if (company.trackJobNumber) columns.push({ header: 'Job #', width: 54, value: e => e.jobNumber ?? '' })
  if (company.trackVehicle) columns.push({ header: 'Vehículo', width: 64, value: e => e.vehicle ?? '' })
  if (company.trackServiceType) columns.push({ header: 'Servicio', width: 46, value: e => serviceLabel(e.serviceType) })
  columns.push(
    { header: 'Entrada', width: 54, value: e => formatTime12(e.startTime) },
    { header: 'Salida', width: 54, value: e => (e.endTime ? formatTime12(e.endTime) : '') },
  )
  // Break sin pago: solo si alguna vez se descontó en la semana
  if (period.breakSeconds > 0) {
    columns.push({ header: 'Break', width: 42, align: 'right', value: e => (e.breakSeconds > 0 ? breakLabel(e.breakSeconds) : '—') })
  }
  columns.push({ header: 'Horas', width: 42, align: 'right', value: e => hoursDecimal(e.duration ?? 0) })
  if (hasOvertime) {
    columns.push(
      { header: 'Regular', width: 46, align: 'right', value: e => hoursDecimal(e.regularSeconds) },
      { header: 'Extra', width: 42, align: 'right', value: e => (e.overtimeSeconds > 0 ? hoursDecimal(e.overtimeSeconds) : '—') },
    )
  }
  // Garantía de horas, driving time y propina que paga la compañía: solo si los hubo en el periodo
  if (period.entries.some(e => (e.guaranteePay ?? 0) > 0)) {
    columns.push({ header: 'Garantía', width: 50, align: 'right', value: e => ((e.guaranteePay ?? 0) > 0 ? money(e.guaranteePay ?? 0) : '—') })
  }
  if (period.entries.some(e => e.drivePay > 0 || e.gratuity > 0)) {
    columns.push(
      { header: 'Driving', width: 50, align: 'right', value: e => (e.drivePay > 0 ? money(e.drivePay) : '—') },
      { header: 'Propina', width: 50, align: 'right', value: e => (e.gratuity > 0 ? money(e.gratuity) : '—') },
    )
  }
  columns.push({ header: 'Monto', width: 62, align: 'right', value: e => money(e.amount) })
  if (company.trackCompanyPaid) {
    columns.push({ header: 'Pagado', width: 62, align: 'right', value: e => (e.companyPaid == null ? '—' : money(e.companyPaid)) })
  }

  const used = columns.reduce((sum, c) => sum + c.width, 0)
  const remaining = CONTENT_WIDTH - used
  if (remaining >= MIN_NOTE_WIDTH) {
    columns.push({ header: 'Nota', width: remaining, value: e => noteText(e.observation) })
  } else {
    // Sin espacio para la nota: las columnas se ensanchan para llenar la hoja
    const scale = CONTENT_WIDTH / used
    for (const c of columns) c.width *= scale
  }
  return columns
}

interface Fonts {
  regular: PDFFont
  bold: PDFFont
}

// Las fuentes estándar de PDF solo cubren WinAnsi (latín): se descartan los
// caracteres que no se pueden dibujar (emojis, flechas...) y los saltos de línea.
function makeSanitizer(font: PDFFont) {
  const supported = new Set(font.getCharacterSet())
  return (text: string) =>
    [...text.replaceAll(/\s+/g, ' ')]
      .filter(ch => supported.has(ch.codePointAt(0) ?? 0))
      .join('')
      .trim()
}

function fitText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text
  let cut = text
  while (cut.length > 0 && font.widthOfTextAtSize(`${cut}…`, size) > maxWidth) {
    cut = cut.slice(0, -1)
  }
  return cut ? `${cut.trimEnd()}…` : ''
}

function drawCell(page: PDFPage, text: string, x: number, width: number, baseline: number, font: PDFFont, color = INK, align: Align = 'left') {
  const fitted = fitText(text, font, FONT_SIZE, width - CELL_PADDING * 2)
  const textWidth = font.widthOfTextAtSize(fitted, FONT_SIZE)
  const textX = align === 'right' ? x + width - CELL_PADDING - textWidth : x + CELL_PADDING
  page.drawText(fitted, { x: textX, y: baseline, size: FONT_SIZE, font, color })
}

function drawHeaderRow(page: PDFPage, columns: Column[], top: number, fonts: Fonts) {
  page.drawRectangle({ x: MARGIN, y: top - ROW_HEIGHT, width: CONTENT_WIDTH, height: ROW_HEIGHT, color: INK })
  let x = MARGIN
  for (const col of columns) {
    drawCell(page, col.header, x, col.width, top - 12.5, fonts.bold, WHITE, col.align)
    x += col.width
  }
}

function summaryRows(company: Company, period: PayPeriodSummary): { label: string; value: string; strong?: boolean }[] {
  const ot = overtimeRulesOf(period.rule)
  // Las horas ya vienen sin el break: se aclara cuánto se descontó
  const breakRow = period.breakSeconds > 0
    ? [{ label: 'Break sin pago (ya descontado de las horas)', value: `${hoursDecimal(period.breakSeconds)} h` }]
    : []
  // Lo que pagó la empresa por la semana y la diferencia con lo calculado
  const payment = period.payment
  const paymentRows = payment
    ? [
        { label: `Pagado por ${company.name} (${formatKeyUS(payment.paidOn)})`, value: money(payment.amount) },
        { label: 'Diferencia (pagado - calculado)', value: signedMoney(payment.amount - period.totalPay) },
      ]
    : []
  const extrasRow = period.extrasPay > 0
    ? [{ label: extrasNames(period.entries), value: money(period.extrasPay) }]
    : []
  if (ot) {
    const unit = period.rule.payType === 'daily_overtime' ? 'día' : 'semana'
    // Con una hora por vehículo no hay un solo precio: cada trabajo va con el suyo
    const rate = singleRateOf(period.rule, company.trackVehicle)
    const times = (value: number) => (rate === null ? '' : ` × ${money(value)}`)
    return [
      ...breakRow,
      { label: 'Horas totales', value: `${hoursDecimal(period.totalSeconds)} h` },
      { label: `Horas regulares (hasta ${ot.thresholdHours} h/${unit})${times(rate ?? 0)}`, value: `${hoursDecimal(period.regularSeconds)} h = ${money(period.regularPay)}` },
      { label: `Horas extra (${ot.multiplier}x)${times((rate ?? 0) * ot.multiplier)}`, value: `${hoursDecimal(period.overtimeSeconds)} h = ${money(period.overtimePay)}` },
      ...extrasRow,
      { label: 'TOTAL A COBRAR', value: money(period.totalPay), strong: true },
      ...paymentRows,
    ]
  }
  const rows: { label: string; value: string; strong?: boolean }[] = [
    { label: 'Trabajos', value: String(period.entries.length) },
    ...breakRow,
    { label: 'Horas totales', value: `${hoursDecimal(period.totalSeconds)} h` },
    ...extrasRow,
    { label: 'Total calculado', value: money(period.totalPay), strong: true },
  ]
  if (payment) {
    rows.push(...paymentRows)
  } else if (company.trackCompanyPaid && period.companyPaidTotal > 0) {
    const diff = period.companyPaidTotal - period.totalPay
    rows.push(
      { label: 'Pagado por la empresa', value: money(period.companyPaidTotal) },
      { label: 'Diferencia', value: signedMoney(diff) },
    )
  }
  return rows
}

/** "+$12.50" / "-$12.50" / "$0.00" */
function signedMoney(value: number): string {
  if (Math.abs(value) < 0.005) return money(0)
  return `${value > 0 ? '+' : '-'}${money(Math.abs(value))}`
}

export async function buildWeeklyReportPdf(
  period: PayPeriodSummary,
  company: Company,
  identity: ReportIdentity
): Promise<Uint8Array> {
  const columns = buildColumns(company, period)

  const pdf = await PDFDocument.create()
  pdf.setTitle(`${company.name} — ${identity.label} — ${period.start} al ${period.end}`)
  pdf.setAuthor(identity.label)
  pdf.setCreator('Meditron')
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  }
  const clean = makeSanitizer(fonts.regular)

  let page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
  let y = PAGE_HEIGHT - MARGIN

  // ── Encabezado ──
  page.drawText(clean(company.name.toUpperCase()), { x: MARGIN, y: y - 18, size: 20, font: fonts.bold, color: INK })
  const frequency = payFrequencyOf(company, period.start)
  const words = periodWords(frequency)
  page.drawText(`Relación ${words.adjective} de ${tracksJobDetails(company) ? 'trabajos' : 'horas'}`, {
    x: MARGIN, y: y - 34, size: 11, font: fonts.regular, color: MUTED,
  })
  y -= 56

  // El nombre completo (y la empresa) va en negrita: es lo primero que busca nómina
  const info: [string, string, PDFFont][] = [
    ['Nombre', identity.label, fonts.bold],
    ['Periodo', `${formatKeyLong(period.start)} – ${formatKeyLong(period.end)}`, fonts.regular],
    frequency === 'weekly'
      ? ['Semana', weekLabel(company.weekStartsOn), fonts.regular]
      : ['Pago', capitalize(words.adjective), fonts.regular],
  ]
  for (const [label, value, font] of info) {
    page.drawText(`${label}:`, { x: MARGIN, y, size: 10, font: fonts.bold, color: INK })
    page.drawText(fitText(clean(value), font, 10, CONTENT_WIDTH - 70), { x: MARGIN + 70, y, size: 10, font, color: INK })
    y -= 15
  }
  y -= 10

  // ── Tabla ──
  drawHeaderRow(page, columns, y, fonts)
  y -= ROW_HEIGHT

  if (period.entries.length === 0) {
    page.drawText(`No hay trabajos registrados en ${words.current}.`, {
      x: MARGIN + CELL_PADDING, y: y - 12.5, size: FONT_SIZE, font: fonts.regular, color: MUTED,
    })
    y -= ROW_HEIGHT
  }

  period.entries.forEach((entry, index) => {
    if (y - ROW_HEIGHT < MARGIN + FOOTER_SPACE) {
      page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
      y = PAGE_HEIGHT - MARGIN
      drawHeaderRow(page, columns, y, fonts)
      y -= ROW_HEIGHT
    }
    if (index % 2 === 1) {
      page.drawRectangle({ x: MARGIN, y: y - ROW_HEIGHT, width: CONTENT_WIDTH, height: ROW_HEIGHT, color: STRIPE })
    }
    let x = MARGIN
    for (const col of columns) {
      drawCell(page, clean(col.value(entry)), x, col.width, y - 12.5, fonts.regular, INK, col.align)
      x += col.width
    }
    page.drawLine({ start: { x: MARGIN, y: y - ROW_HEIGHT }, end: { x: MARGIN + CONTENT_WIDTH, y: y - ROW_HEIGHT }, thickness: 0.5, color: LINE })
    y -= ROW_HEIGHT
  })

  // Fila de totales
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + CONTENT_WIDTH, y }, thickness: 1, color: INK })
  const hoursColumn = columns.findIndex(c => c.header === 'Horas')
  const hoursX = MARGIN + columns.slice(0, hoursColumn).reduce((s, c) => s + c.width, 0)
  drawCell(page, `Total (${period.entries.length} ${period.entries.length === 1 ? 'registro' : 'registros'})`, MARGIN, hoursX - MARGIN, y - 12.5, fonts.bold)
  drawCell(page, hoursDecimal(period.totalSeconds), hoursX, columns[hoursColumn].width, y - 12.5, fonts.bold, INK, 'right')
  y -= ROW_HEIGHT + 16

  // ── Resumen por día (izquierda) y resumen de pago (derecha) ──
  const summary = summaryRows(company, period)
  const boxHeight = summary.length * 18 + 16
  const days = dailyTotals(period)
  const dayRow = 15
  const daysHeight = 18 + dayRow * (days.length + 2) + 6
  if (y - Math.max(boxHeight, daysHeight) < MARGIN + FOOTER_SPACE) {
    page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    y = PAGE_HEIGHT - MARGIN
  }
  const boxWidth = 330
  const boxX = MARGIN + CONTENT_WIDTH - boxWidth

  const daysWidth = boxX - MARGIN - 14
  const dayColumns = [
    { width: daysWidth * 0.44, align: 'left' as Align },
    { width: daysWidth * 0.22, align: 'right' as Align },
    { width: daysWidth * 0.34, align: 'right' as Align },
  ]
  const drawDayRow = (cells: string[], rowTop: number, font: PDFFont, color = INK) => {
    let cx = MARGIN
    cells.forEach((text, i) => {
      drawCell(page, clean(text), cx, dayColumns[i].width, rowTop - 11, font, color, dayColumns[i].align)
      cx += dayColumns[i].width
    })
  }
  page.drawText('Resumen por día', { x: MARGIN, y: y - 11, size: 10, font: fonts.bold, color: INK })
  let dayTop = y - 18
  page.drawRectangle({ x: MARGIN, y: dayTop - dayRow, width: daysWidth, height: dayRow, color: INK })
  drawDayRow(['Día', 'Horas', 'Monto'], dayTop, fonts.bold, WHITE)
  dayTop -= dayRow
  days.forEach((day, index) => {
    if (index % 2 === 1) page.drawRectangle({ x: MARGIN, y: dayTop - dayRow, width: daysWidth, height: dayRow, color: STRIPE })
    const worked = day.seconds > 0
    drawDayRow(
      [formatKeyShort(day.date), worked ? hoursDecimal(day.seconds) : '—', worked ? money(day.amount) : '—'],
      dayTop,
      fonts.regular,
      worked ? INK : MUTED,
    )
    dayTop -= dayRow
  })
  page.drawLine({ start: { x: MARGIN, y: dayTop }, end: { x: MARGIN + daysWidth, y: dayTop }, thickness: 1, color: INK })
  drawDayRow(
    [`${days.filter(d => d.seconds > 0).length} días trabajados`, hoursDecimal(period.totalSeconds), money(period.totalPay)],
    dayTop,
    fonts.bold,
  )

  page.drawRectangle({ x: boxX, y: y - boxHeight, width: boxWidth, height: boxHeight, borderColor: INK, borderWidth: 1 })
  let lineY = y - 20
  for (const row of summary) {
    const font = row.strong ? fonts.bold : fonts.regular
    const size = row.strong ? 11 : 10
    page.drawText(clean(row.label), { x: boxX + 10, y: lineY, size, font, color: INK })
    const valueWidth = font.widthOfTextAtSize(clean(row.value), size)
    page.drawText(clean(row.value), { x: boxX + boxWidth - 10 - valueWidth, y: lineY, size, font, color: INK })
    lineY -= 18
  }

  // ── Pie de página: cada hoja dice de quién es, por si se imprimen sueltas ──
  const pages = pdf.getPages()
  const generated = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York' })
  pages.forEach((p, i) => {
    const pageText = `Página ${i + 1} de ${pages.length}`
    const pageWidth = fonts.regular.widthOfTextAtSize(pageText, 8)
    const text = `${identity.label} · ${company.name} · ${period.start} al ${period.end} · Generado ${generated}`
    p.drawText(fitText(clean(text), fonts.regular, 8, CONTENT_WIDTH - pageWidth - 12), { x: MARGIN, y: MARGIN - 10, size: 8, font: fonts.regular, color: MUTED })
    p.drawText(pageText, { x: MARGIN + CONTENT_WIDTH - pageWidth, y: MARGIN - 10, size: 8, font: fonts.regular, color: MUTED })
  })

  return pdf.save()
}

/** "Larry's Private" → "Larrys-Private": texto apto para nombres de archivo */
function fileSlug(text: string): string {
  return text
    .normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '')
    .replaceAll(/['’]/g, '')
    .replaceAll(/[^a-zA-Z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
}

export function companyFileSlug(company: Company): string {
  return fileSlug(company.name) || 'compania'
}

/** "Larrys-Private_Leonardo-Canepa_2026-10-04_al_2026-10-10.pdf": en nómina se sabe de quién es sin abrirlo */
export function weeklyReportFileName(period: PayPeriodSummary, company: Company, identity: ReportIdentity): string {
  const person = fileSlug(identity.name)
  return `${companyFileSlug(company)}${person ? `_${person}` : ''}_${period.start}_al_${period.end}.pdf`
}
