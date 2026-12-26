// Busca los textos de la app que todavía no tienen inglés.
//
// Uso: node scripts/i18n-check.mjs
//
// Saca los textos del código (scripts/i18n-extract.mjs), los pasa por el
// traductor con el diccionario de src/lib/i18n/en y lista los que siguen en
// español. Los huecos se prueban con números ("{0} trabajos" → "3 trabajos").
// Lo que no parece español (Flat Rate, Zelle, MPG) no se lista. Si sale un
// texto, se agrega al archivo de su parte en src/lib/i18n/en/ (exact o patterns).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-')), 'textos.json')
execFileSync(process.execPath, [path.join(ROOT, 'scripts/i18n-extract.mjs'), '--json', tmp], { stdio: 'ignore' })
const items = JSON.parse(fs.readFileSync(tmp, 'utf8'))
fs.rmSync(path.dirname(tmp), { recursive: true, force: true })

// Las partes del diccionario en el orden de index.ts (la última manda), una por una:
// index.ts las importa sin extensión, como pide Next, y node no las encontraría
const { createTranslator } = await import(path.join(ROOT, 'src/lib/i18n/translate.ts'))
const DICT = path.join(ROOT, 'src/lib/i18n/en')
const order = /const parts = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(DICT, 'index.ts'), 'utf8'))[1].split(',').map(name => name.trim())
const parts = []
for (const name of order) parts.push(await import(path.join(DICT, `${name}.ts`)))
const translate = createTranslator({
  exact: Object.assign({}, ...parts.map(part => part.exact)),
  patterns: Object.assign({}, ...parts.map(part => part.patterns)),
})

const SPANISH = /[áéíóúñ¿¡]|(?<![\p{L}])(?:de|del|la|las|el|los|que|en|con|por|para|sin|se|un|una|tu|tus|su|sus|al|más|ya|hoy|y|o|es|está|toca|ver|cada|semana|trabajos?|horas?|días?)(?![\p{L}])/iu
const SAMPLES = ['3', '12', '7', '5', '9', '2', '4', '8']
const sample = text => text.replace(/\{(\d+)\}/g, (_, i) => SAMPLES[Number(i)] ?? '1')

// Clases de CSS y valores de estilo ("pan-y pinch-zoom", "-translate-y-1/2") no son texto para leer
const cssLike = text => text.split(/\s+/).filter(token => /^-?[a-z]+(?:-[\w[\]/.%:]+)+$/.test(token)).length >= 2
// Se quedan como están a propósito (el nombre de un idioma se escribe en ese idioma)
const SAME = new Set(['Español'])
// Pedazos de un texto que se traduce entero: sus hermanos son solo texto y la capa los junta
// ("La mañana en que empieza" + "una semana nueva" + "sale el reporte"…)
const PIECES = new Set(['; después podrás marcarl', '¿Ya te pagó {0} {1}?', '{0} {1} Es aproximado; cuadra exacto cuando llenes el tanque.', 'de la', 'La mañana en que empieza', 'los', 'Márcal', 'ó', 'o como pagado', 'que terminó, sin tocar nada.', 'sale el reporte', 'Ya {0} cobré'])
const missing = items.filter(item => SPANISH.test(item.text) && !cssLike(item.text) && !SAME.has(item.text) && !PIECES.has(item.text) && translate(sample(item.text)) === null)
for (const item of missing) console.log(`${item.text}\n    ${item.files.slice(0, 2).join(', ')}`)
console.log(`\n${items.length} textos · ${missing.length} sin inglés`)
process.exitCode = missing.length > 0 ? 1 : 0
