// Saca del código los textos que la app muestra (para el diccionario de inglés).
//
// Uso:
//   node scripts/i18n-extract.mjs                 → resumen y los textos que aún no tienen inglés
//   node scripts/i18n-extract.mjs --json salida.json → todos los textos, con dónde aparecen
//
// Lee cada archivo con el compilador de TypeScript y junta:
//   · el texto de JSX (<span>Por cobrar</span>)
//   · los textos entre comillas que parecen para leer ('Guardado', "Toca para editar")
//   · las plantillas con huecos (`${n} trabajos` → "{0} trabajos")
//   · los hijos de un elemento hechos de texto y huecos (<b>{n} trabajos</b> → "{0} trabajos")
// Deja fuera clases de CSS, claves, rutas, comparaciones y lo que no es para leer.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src')

// Archivos que no muestran nada en la app: leen correos y fotos, arman correos y PDF, o son del servidor
const SKIP_FILES = [
  /\/lib\/i18n\//,
  /\/lib\/(email-html|weekly-report-email|weekly-report-pdf|mailer|dispatch-mail|job-email|english-text|fare-reader|fuel-reader|payroll-reader|trip-meter-reader|ai-vision|prisma|rate-limit|auth|auth-utils|review-email|holiday)\.ts$/,
  /-schema\.ts$/,
  /\.test\.tsx?$/,
  /\.d\.ts$/,
]

// Atributos de JSX que no son texto para leer
const SKIP_ATTRS = new Set([
  'className', 'class', 'id', 'key', 'type', 'role', 'href', 'src', 'name', 'rel', 'target', 'method', 'action',
  'autoComplete', 'inputMode', 'enterKeyHint', 'pattern', 'accept', 'capture', 'viewBox', 'd', 'fill', 'stroke',
  'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'fillRule', 'clipRule', 'xmlns', 'transform', 'points', 'width',
  'height', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'x2', 'y1', 'y2', 'offset', 'stopColor', 'stopOpacity',
  'gradientUnits', 'gradientTransform', 'preserveAspectRatio', 'shapeRendering', 'lang', 'translate', 'dir',
  'htmlFor', 'form', 'step', 'min', 'max', 'value', 'defaultValue', 'tint', 'accent', 'color', 'guide', 'side',
  'align', 'variant', 'size', 'mode', 'tone', 'kind', 'icon', 'as', 'sizes', 'media', 'crossOrigin', 'decoding',
  'loading', 'fetchPriority', 'referrerPolicy', 'sandbox', 'allow', 'download', 'charSet', 'content', 'property',
  'httpEquiv', 'nonce', 'style', 'tabIndex', 'dateTime', 'unit', 'currency', 'format', 'locale', 'timeZone',
])
const SKIP_CALLS = new Set([
  'cn', 'clsx', 'twMerge', 'cva', 'require', 'fetch', 'getItem', 'setItem', 'removeItem', 'querySelector',
  'querySelectorAll', 'getElementById', 'closest', 'matches', 'addEventListener', 'removeEventListener',
  'dispatchEvent', 'postMessage', 'startsWith', 'endsWith', 'includes', 'indexOf', 'split', 'join', 'match',
  'matchAll', 'test', 'search', 'replace', 'replaceAll', 'padStart', 'padEnd', 'toLocaleString',
  'toLocaleDateString', 'toLocaleTimeString', 'DateTimeFormat', 'NumberFormat', 'RegExp', 'URL', 'URLSearchParams',
  'get', 'has', 'delete', 'append', 'set', 'toggle', 'contains', 'add', 'remove', 'setAttribute', 'getAttribute',
  'hasAttribute', 'removeAttribute', 'createElement', 'createElementNS', 'log', 'warn', 'error', 'info', 'debug',
  'redirect', 'push', 'replaceState', 'pushState', 'prefetch', 'revalidatePath', 'revalidateTag', 'dynamic',
  'cookies', 'headers', 'json', 'Response', 'NextResponse', 'Blob', 'File', 'Error', 'Symbol', 'localeCompare',
  'normalize', 'animate', 'scrollTo', 'scrollIntoView', 'matchMedia', 'open', 'vibrate', 'share', 'canShare',
  'writeText', 'Notification', 'subscribe', 'register', 'getRegistration', 'caches', 'keys', 'Intl',
])
// Llamadas cuyo primer texto sí se muestra aunque su nombre esté arriba (p. ej. new Error('...') llega a la app)
const UI_CALL_ARGS = new Set(['Error'])

const ACCENTED = /[áéíóúñü¿¡ÁÉÍÓÚÑÜ]/
const SPANISH_WORDS = new Set(('de la el los las un una unos unas y o u en con por para que del al se tu te tus su sus sin más ya no es son hay ' +
  'este esta estos estas ese esa eso aquí ahí allá lo le les me mi mis nos ni si sí muy cada todo toda todos todas ' +
  'otro otra otros otras hoy ayer mañana semana semanas mes meses año años día días hora horas trabajo trabajos ' +
  'compañía compañías pago pagos cobro cobros gasto gastos propina propinas gasolina total guardar cancelar listo ' +
  'cerrar abrir agregar quitar borrar editar buscar ver tocar toca elige elegir cambiar nuevo nueva antes después ' +
  'desde hasta entre como cuando donde qué cuánto cuánta cuántos cuántas también pero porque aunque mientras').split(' '))

const looksSpanish = text => {
  if (ACCENTED.test(text)) return true
  const words = text.toLowerCase().match(/[a-záéíóúñü]+/g) ?? []
  return words.some(w => SPANISH_WORDS.has(w))
}

// Parece para leer: tiene letras, y es una frase, o una palabra con mayúscula inicial, o tiene acentos
function looksLikeText(raw) {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!/[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(text)) return false
  if (text.length > 400) return false
  if (/^(https?:|mailto:|tel:|data:|\/|\.\/|#|@|\$\{|var\(|rgb|hsl|calc\()/.test(text)) return false
  if (/^[a-z][a-zA-Z0-9]*$/.test(text) && !ACCENTED.test(text)) return false            // camelCase / una palabra en minúscula
  if (/^[A-Za-z0-9]+([_.:/-][A-Za-z0-9]+)+$/.test(text)) return false                    // snake_case, kebab-case, a.b.c, rutas
  if (/^[A-Z][a-z]+[A-Z][A-Za-z]*$/.test(text)) return false                              // PascalCase
  if (/^[A-Z0-9_]+$/.test(text) && text.length > 1 && !looksSpanish(text)) return false  // CONSTANTES (y siglas en inglés)
  if (/^(bg|text|border|ring|shadow|flex|grid|h|w|p|m|px|py|mt|mb|ml|mr|gap|rounded|font|items|justify)-/.test(text)) return false
  if (/(^|\s)(bg|text|border|ring|shadow|flex|grid|rounded|font|items|justify|hover|active|focus|dark|sm|md|lg)[:-][a-z0-9[]/.test(text) && !looksSpanish(text)) return false
  if (/^[\w.-]+\.(png|jpe?g|svg|webp|heic|pdf|csv|json|js|ts|tsx|css|ico|mp3|wav)$/i.test(text)) return false
  if (/<\/?[a-z][a-z0-9]*[\s>]|&[a-z]+;/i.test(text)) return false                       // HTML
  if (/[a-z-]+:\s*[^;]+;/.test(text) && !looksSpanish(text)) return false                 // CSS
  if (/cubic-bezier|^--|\[aria-|\[role=|dialog\[|(^|\s)(from|via|to)-[a-z]+-\d/.test(text)) return false
  if (/^[\d.]+(px|rem|em|ms|s|%|deg)(\s[\d.]+(px|rem|em|ms|s|%|deg))*$/.test(text)) return false
  return true
}

const normalize = text => text.replace(/\s+/g, ' ').trim()

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name) && !SKIP_FILES.some(re => re.test(full))) out.push(full)
  }
  return out
}

const found = new Map() // texto → { kind, files:Set }
function record(text, kind, file) {
  const key = normalize(text)
  if (!key || !looksLikeText(key.replace(/\{\d+\}/g, ''))) return
  if (kind === 'pattern' && !/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,}/.test(key.replace(/\{\d+\}/g, ''))) return
  const item = found.get(key) ?? { kind, files: new Set() }
  item.files.add(path.relative(ROOT, file))
  found.set(key, item)
}

function calleeName(node) {
  const callee = node.expression
  if (ts.isIdentifier(callee)) return callee.text
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  return ''
}

// ¿El texto está en un sitio que no se muestra?
function skippedContext(node) {
  let child = node
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isImportTypeNode?.(parent)) return true
    if (ts.isLiteralTypeNode(parent)) return true
    if (ts.isJsxAttribute(parent)) {
      const name = parent.name.getText()
      return SKIP_ATTRS.has(name) || name.startsWith('data-') || (name.startsWith('aria-') && name !== 'aria-label' && name !== 'aria-description' && name !== 'aria-roledescription' && name !== 'aria-valuetext')
    }
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const name = ts.isCallExpression(parent) ? calleeName(parent) : (ts.isIdentifier(parent.expression) ? parent.expression.text : '')
      if (UI_CALL_ARGS.has(name)) return false
      if (SKIP_CALLS.has(name)) return true
      if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && ['console', 'localStorage', 'sessionStorage', 'document', 'window', 'navigator', 'caches', 'Response', 'NextResponse', 'prisma'].includes(parent.expression.expression.getText())) return true
    }
    if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword].includes(parent.operatorToken.kind)) return true
    if (ts.isCaseClause(parent) && parent.expression === child) return true
    if (ts.isPropertyAssignment(parent) && parent.name === child) return true
    if (ts.isElementAccessExpression(parent) && parent.argumentExpression === child) return true
    if (ts.isPropertyAssignment(parent) && ['className', 'class', 'href', 'src', 'id', 'key', 'type', 'role', 'path', 'url', 'icon', 'color', 'tint', 'accent', 'value', 'mode', 'kind', 'status', 'state', 'chip', 'border', 'button', 'header', 'dot', 'bar', 'ring', 'glow', 'tone', 'look', 'background', 'gradient', 'shadow'].includes(parent.name.getText().replace(/['"]/g, ''))) return true
    if (ts.isTaggedTemplateExpression(parent)) return true
    if (ts.isBlock(parent) || ts.isSourceFile(parent)) return false
  }
  return false
}

// plural(n, 'trabajo', 'trabajos') o n === 1 ? 'trabajo' : 'trabajos': palabras en minúscula que sí se ven
function isPluralWord(node) {
  const parent = node.parent
  if (!/^[a-záéíóúñü]+( [a-záéíóúñü]+)*$/.test(node.text)) return false
  if (ts.isCallExpression(parent) && calleeName(parent) === 'plural') return true
  if (ts.isConditionalExpression(parent) && parent.condition && /=== ?1\b|!== ?1\b|> ?1\b/.test(parent.condition.getText())) return true
  return false
}

function recordWord(text, file) {
  const key = normalize(text)
  const item = found.get(key) ?? { kind: 'text', files: new Set() }
  item.files.add(path.relative(ROOT, file))
  found.set(key, item)
}

function templatePattern(node) {
  let text = node.head.text
  node.templateSpans.forEach((span, i) => { text += `{${i}}` + span.literal.text })
  return text
}

// Hijos de un elemento hechos solo de texto y huecos {…}: en la página quedan juntos
function childrenPattern(element) {
  const children = element.children.filter(c => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces))
  if (children.length < 2) return null
  if (!children.every(c => ts.isJsxText(c) || (ts.isJsxExpression(c) && c.expression && !ts.isJsxElement(c.expression) && !ts.isJsxFragment(c.expression) && !ts.isJsxSelfClosingElement(c.expression)))) return null
  if (!children.some(c => ts.isJsxText(c))) return null
  let n = 0
  return children.map(c => ts.isJsxText(c) ? c.text : (ts.isStringLiteral(c.expression) ? c.expression.text : `{${n++}}`)).join('')
}

const files = walk(SRC)
for (const file of files) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visit = node => {
    if (ts.isJsxText(node) && !node.containsOnlyTriviaWhiteSpaces) {
      record(node.text, 'text', file)
    } else if (ts.isJsxElement(node)) {
      const pattern = childrenPattern(node)
      if (pattern) record(pattern, 'pattern', file)
    } else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && isPluralWord(node)) {
      recordWord(node.text, file)
    } else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !skippedContext(node)) {
      record(node.text, 'text', file)
    } else if (ts.isTemplateExpression(node) && !skippedContext(node)) {
      record(templatePattern(node), 'pattern', file)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const items = [...found.entries()].map(([text, v]) => ({ text, kind: v.kind, files: [...v.files] }))
items.sort((a, b) => a.text.localeCompare(b.text, 'es'))

const outIndex = process.argv.indexOf('--json')
if (outIndex > 0) {
  fs.writeFileSync(process.argv[outIndex + 1], JSON.stringify(items, null, 1))
  console.log(`${items.length} textos → ${process.argv[outIndex + 1]}`)
} else {
  // Sin diccionario cargado aquí: solo el resumen (la revisión del diccionario la hace scripts/i18n-check.mjs)
  console.log(`${items.length} textos en ${files.length} archivos (${items.filter(i => i.kind === 'pattern').length} con huecos)`)
}
