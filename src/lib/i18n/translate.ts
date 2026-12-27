// Traduce al inglés un texto de la app. Busca, en orden:
//   1. el texto exacto en el diccionario (también con otra mayúscula inicial o en MAYÚSCULAS)
//   2. un texto con huecos: "{0} trabajos" → "{0} jobs" (lo que llena el hueco también se traduce)
//   3. "3 trabajos", "8 de 8", "Pago $165.00": números y montos con palabras del diccionario
//   4. partes separadas por " · ", " — ", " → " o saltos de línea, cada una por su lado
//   5. listas: "fecha, horario y propina" → "date, schedule and tip" (si cada cosa se traduce entera)
//   6. "Etiqueta: valor", "Algo (aparte)" y varias frases seguidas, cada pedazo por su lado
//   7. fechas: "Jueves 24 dic 2026" → "Thursday, Dec 24, 2026"
// Si nada sirve devuelve null y el texto se queda como está (un nombre, una dirección, una nota).
// Nada se traduce a medias: si lo que queda sigue siendo una frase en español, se deja entera.
// No usa nada del navegador: se prueba con node directamente.

export interface Dictionary {
  /** Texto exacto → inglés */
  readonly exact: Readonly<Record<string, string>>
  /** Con huecos {0}, {1}… en el orden en que aparecen: "{0} trabajos" → "{0} jobs" */
  readonly patterns: Readonly<Record<string, string>>
}

export type Translate = (text: string) => string | null

interface Pattern {
  readonly regex: RegExp
  /** El pedazo fijo más largo: si el texto no lo tiene, ni se prueba */
  readonly anchor: string
  /** Letras fijas: el más específico gana */
  readonly weight: number
  /** El texto fijo trae " · " u otro separador: sus huecos pueden tenerlo */
  readonly splits: boolean
  /** Por hueco: tiene texto fijo a los dos lados ("el {0} ({1})"), así que puede llevar un " · " adentro */
  readonly enclosed: readonly boolean[]
  /** Por hueco: va entre comillas («{0}»): es lo que escribió alguien y se queda como está */
  readonly quoted: readonly boolean[]
  /** Termina en un hueco ("Propina de {0}") */
  readonly trailing: boolean
  /** Empieza con texto, no con un hueco ("Cada {0}", no "{0} te pagó") */
  readonly opens: boolean
  readonly english: string
}

const LETTER = /[A-Za-zÁÉÍÓÚÑÜáéíóúñü]/
const SEPARATORS = /( · | — | – | • | → | \| |\n)/
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
// Los días, los meses, "I" y las siglas siguen con mayúscula en inglés
const KEEPS_CAPITAL = /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*|I|[A-Z]{2,}|[A-Z]\d)\b/
const uncapitalize = (text: string) => (KEEPS_CAPITAL.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1))
/** Con los espacios de los lados del original */
const spaced = (original: string, text: string) => (/^\s/.test(original) ? ' ' : '') + text + (/\s$/.test(original) ? ' ' : '')

// Palabras que solo tiene una frase en español: con dos o más, lo que quedó es español corrido
// (una nota, o una frase que el diccionario no tiene) y no se traduce a medias
const SPANISH_WORDS = /(?<![\p{L}])(?:de|del|la|las|el|los|que|en|con|por|para|se|es|un|una|y|lo|le|su|sus|al|más|ya|muy|pero|como|cuando|sin|hay|fue|está|están|tiene|tienes)(?![\p{L}])/giu
export function spanishProse(text: string): boolean {
  return (text.match(SPANISH_WORDS)?.length ?? 0) >= 2
}
const SPANISH_LETTERS = /[\p{L}]*[áéíóúñ¿¡][\p{L}]*/giu
/** Cuánto español se ve en un texto (palabras de enlace y con tilde o ñ), para elegir la traducción que deja menos */
export function spanishLeft(text: string): number {
  return (text.match(SPANISH_WORDS)?.length ?? 0) + (text.match(SPANISH_LETTERS)?.length ?? 0)
}
// En un texto con huecos muy corto ("El {0}", "Con {0}") lo que no se tradujo tiene que ser un
// nombre (empieza con mayúscula, un número o un símbolo), un correo o una palabra que la app ya
// dice en inglés ("Editar flat rate"): no el resto de una nota
const SHORT_PATTERN = 6
const ENGLISH_TERMS = /^(?:flat rate|parking|tolls?|gratuity|misc(?:ellaneous)?|driving time|overtime|cash|std grat|trip total)$/i
const looksLikeName = (value: string) => value.includes('@') || ENGLISH_TERMS.test(value.trim()) || !/^\p{Ll}/u.test(value.trim())

function compile(spanish: string, english: string): Pattern | null {
  const key = normalize(spanish)
  const pieces = key.split(/\{\d+\}/)
  const literal = pieces.join('')
  if (!LETTER.test(literal)) return null
  const anchor = pieces.reduce((best, piece) => (piece.length > best.length ? piece : best), '')
  const holes = Array.from({ length: pieces.length - 1 }, (_, i) => [pieces[i], pieces[i + 1]] as const)
  return {
    regex: new RegExp(`^${pieces.map(escapeRegex).join('(.*?)')}$`, 'u'),
    anchor,
    weight: literal.replace(/\s/g, '').length,
    splits: SEPARATORS.test(literal),
    enclosed: holes.map(([before, after]) => before.trim() !== '' && after.trim() !== ''),
    quoted: holes.map(([before, after]) => /[«"“]$/.test(before) && /^[»"”]/.test(after)),
    trailing: pieces[pieces.length - 1] === '' && pieces.length > 1,
    opens: pieces[0] !== '',
    english,
  }
}

// ── Fechas ────────────────────────────────────────────────────────────────
const WEEKDAYS: Record<string, string> = {
  lunes: 'Monday', martes: 'Tuesday', miércoles: 'Wednesday', miercoles: 'Wednesday', jueves: 'Thursday',
  viernes: 'Friday', sábado: 'Saturday', sabado: 'Saturday', domingo: 'Sunday',
  lun: 'Mon', mar: 'Tue', mié: 'Wed', mie: 'Wed', jue: 'Thu', vie: 'Fri', sáb: 'Sat', sab: 'Sat', dom: 'Sun',
}
const MONTHS: Record<string, string> = {
  enero: 'January', febrero: 'February', marzo: 'March', abril: 'April', mayo: 'May', junio: 'June', julio: 'July',
  agosto: 'August', septiembre: 'September', setiembre: 'September', octubre: 'October', noviembre: 'November', diciembre: 'December',
  ene: 'Jan', feb: 'Feb', mar: 'Mar', abr: 'Apr', may: 'May', jun: 'Jun', jul: 'Jul', ago: 'Aug', sep: 'Sep', sept: 'Sep',
  oct: 'Oct', nov: 'Nov', dic: 'Dec',
}
const WD = '(lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo|lun|mar|mi[ée]|jue|vie|s[áa]b|dom)'
const MO = '(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sept|sep|oct|nov|dic)'
const B = '(?<![\\p{L}])'
const E = '(?![\\p{L}])'

/** El nombre en inglés con la forma del original: DIC → DEC; dic → Dec */
function shaped(word: string, english: string): string {
  return word.length > 1 && word === word.toUpperCase() ? english.toUpperCase() : english
}
const weekday = (word: string) => shaped(word, WEEKDAYS[word.toLowerCase()] ?? word)
const month = (word: string) => shaped(word, MONTHS[word.toLowerCase()] ?? word)

const DATE_RULES: ReadonlyArray<readonly [RegExp, (...m: string[]) => string]> = [
  // "21–27 dic" → "Dec 21–27"
  [new RegExp(`${B}(\\d{1,2})\\s*([–-])\\s*(\\d{1,2})\\s+(?:de\\s+)?${MO}${E}`, 'giu'), (_, a, dash, b, mo) => `${month(mo)} ${a}${dash}${b}`],
  // "Jueves 24 dic 2026", "lun 21 dic", "Sábado, 26 de diciembre", "24 de diciembre de 2026"
  [new RegExp(`${B}(?:${WD},?\\s+)?(\\d{1,2})\\s+(?:de\\s+)?${MO}${E}(?:,?\\s+(?:de\\s+)?(\\d{4}))?`, 'giu'),
    (_, wd, day, mo, year) => `${wd ? `${weekday(wd)}, ` : ''}${month(mo)} ${day}${year ? `, ${year}` : ''}`],
  // "Diciembre 2026", "diciembre"
  [new RegExp(`${B}(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)${E}(?:\\s+(?:de\\s+)?(\\d{4}))?`, 'giu'),
    (_, mo, year) => `${month(mo)}${year ? ` ${year}` : ''}`],
  // "Mié 23" → "Wed 23"
  [new RegExp(`${B}${WD}\\.?\\s+(\\d{1,2})${E}(?!\\s*(?:de\\s+)?${MO}${E})`, 'giu'), (_, wd, day) => `${weekday(wd)} ${day}`],
  // "Jueves", "domingo"
  [new RegExp(`${B}(lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo)${E}`, 'giu'), (_, wd) => weekday(wd)],
]
// Abreviaturas sueltas ("Lun–Dom", "dic") solo si el texto entero es de fechas: "mar" o "dom" en una frase podrían ser otra cosa
const SHORT_ONLY = new RegExp(`^(?:\\s|[–\\-·,/()]|\\d|${WD}${E}|${MO}${E})+$`, 'iu')
const SHORT_WORD = new RegExp(`${B}(lun|mar|mi[ée]|jue|vie|s[áa]b|dom|ene|feb|abr|may|jun|jul|ago|sept|sep|oct|nov|dic)${E}`, 'giu')

// Lo ya traducido se guarda aparte mientras corren las demás reglas: "Mar 22" en inglés (marzo) no debe leerse como martes
const stashMark = (i: number) => `\uE000${String.fromCharCode(0xE100 + i)}\uE001`
const STASHED = /\uE000([\uE100-\uEFFF])\uE001/g

export function translateDates(text: string): string | null {
  const stash: string[] = []
  let out = text
  for (const [regex, replace] of DATE_RULES) {
    out = out.replace(regex, (...m: string[]) => stashMark(stash.push((replace as (...a: string[]) => string)(...m)) - 1))
  }
  out = out.replace(STASHED, (_, c: string) => stash[c.charCodeAt(0) - 0xE100])
  if (out === text && SHORT_ONLY.test(text)) {
    // "Lun–Dom": días; "dic" o "ene–feb" solos: meses
    const days = /lun|mar|mi[ée]|jue|vie|s[áa]b|dom/i.test(text) && !/ene|feb|abr|may|jun|jul|ago|sep|oct|nov|dic/i.test(text)
    out = text.replace(SHORT_WORD, word => (days ? weekday(word) : month(word)))
  }
  return out === text ? null : out
}

// ── El traductor ───────────────────────────────────────────────────────────
const MAX_DEPTH = 4
const LIST_ITEM = 40

/** Las cosas de una lista ("fecha, horario y propina"), o null si no lo parece */
function listItems(text: string): { readonly items: string[]; readonly and: boolean } | null {
  const last = text.lastIndexOf(' y ')
  const head = last > 0 ? text.slice(0, last) : text
  const items = head.split(', ')
  if (last > 0) items.push(text.slice(last + 3))
  if (items.length < 2 || items.some(item => !item.trim() || item.length > LIST_ITEM)) return null
  return { items: items.map(item => item.trim()), and: last > 0 }
}

export function createTranslator(dictionary: Dictionary): Translate {
  const exact = new Map<string, string>()
  for (const [spanish, english] of Object.entries(dictionary.exact)) exact.set(normalize(spanish), english)
  const patterns = Object.entries(dictionary.patterns)
    .map(([spanish, english]) => compile(spanish, english))
    .filter((p): p is Pattern => p !== null)
    .sort((a, b) => b.weight - a.weight)
  const cache = new Map<string, string | null>()

  function lookup(text: string): string | null {
    const direct = exact.get(text)
    if (direct !== undefined) return direct
    const first = text.charAt(0)
    // "Semanas" cuando el diccionario tiene "semanas", y al revés
    if (first !== first.toLowerCase()) {
      const lower = exact.get(first.toLowerCase() + text.slice(1))
      if (lower !== undefined) return capitalize(lower)
    } else if (first !== first.toUpperCase()) {
      const upper = exact.get(first.toUpperCase() + text.slice(1))
      if (upper !== undefined) return uncapitalize(upper)
    }
    // EN MAYÚSCULAS
    if (text.length > 1 && text === text.toUpperCase() && text !== text.toLowerCase()) {
      const lower = text.toLowerCase()
      const found = exact.get(lower) ?? exact.get(capitalize(lower))
      if (found !== undefined) return found.toUpperCase()
    }
    return null
  }

  // Lo que llena un hueco: números y montos se quedan; las palabras se traducen si se puede
  function fill(value: string, depth: number): string {
    if (!/[A-Za-zÁÉÍÓÚÑÜáéíóúñü]{2}/.test(value)) return value
    const t = inner(normalize(value), depth + 1)
    return t === null ? value : spaced(value, t)
  }

  // opening: solo los que empiezan con texto (al probar con la otra mayúscula, la primera letra
  // es del texto del patrón y no de un hueco: "escribes cuánto te pagó" no es "{0} te pagó")
  function byPattern(text: string, depth: number, opening = false): string | null {
    for (const pattern of patterns) {
      if (opening && !pattern.opens) continue
      if (pattern.anchor && !text.includes(pattern.anchor)) continue
      const match = pattern.regex.exec(text)
      if (!match) continue
      const raw = match.slice(1)
      // El punto final es de la frase, no del hueco del final ("Propina de Sprinter:" → "Sprinter tip:")
      if (pattern.trailing && /[.:!?…]$/.test(raw[raw.length - 1])) continue
      // Un hueco abierto que se traga un " · " es otro texto pegado: mejor partirlo por ahí
      if (!pattern.splits && raw.some((v, i) => !pattern.enclosed[i] && SEPARATORS.test(` ${v} `))) continue
      const values = raw.map(v => fill(v, depth))
      // Solo cuentan los huecos que salen en el inglés ("marcarl{2}" no sale: "mark it as paid")
      const shown = (i: number) => !pattern.quoted[i] && pattern.english.includes(`{${i}}`)
      // Un hueco que quedó en español corrido no es para este texto ("El {0}" con una nota entera)
      if (values.some((v, i) => shown(i) && spanishProse(v))) continue
      if (pattern.weight <= SHORT_PATTERN && raw.some((v, i) => shown(i) && values[i] === v && /\p{L}{2}/u.test(v) && !looksLikeName(v))) continue
      return pattern.english.replace(/\{(\d+)\}/g, (_, i: string) => values[Number(i)] ?? '')
    }
    return null
  }

  function inner(text: string, depth: number): string | null {
    if (!text || depth > MAX_DEPTH) return null
    const cached = cache.get(text)
    if (cached !== undefined) return cached
    const result = compute(text, depth)
    cache.set(text, result)
    return result
  }

  function compute(text: string, depth: number): string | null {
    if (!LETTER.test(text)) return null
    const found = lookup(text)
    if (found !== null) return found
    const viaPattern = byPattern(text, depth)
    if (viaPattern !== null) return viaPattern
    // "Cada lunes por la mañana" con el texto "cada {0} por la mañana", y al revés
    const first = text.charAt(0)
    if (first !== first.toLowerCase()) {
      const lower = byPattern(first.toLowerCase() + text.slice(1), depth, true)
      if (lower !== null) return capitalize(lower)
    } else if (first !== first.toUpperCase()) {
      const upper = byPattern(first.toUpperCase() + text.slice(1), depth, true)
      if (upper !== null) return uncapitalize(upper)
    }

    // "3 trabajos", "1 captura"
    const counted = /^([−-]?\d[\d.,]*)\s+(.+)$/.exec(text)
    if (counted) {
      const noun = lookup(counted[2])
      if (noun !== null) return `${counted[1]} ${noun}`
    }
    // "8 de 8"
    const ofTotal = /^(\d[\d,.]*) de (\d[\d,.]*)$/.exec(text)
    if (ofTotal) return `${ofTotal[1]} of ${ofTotal[2]}`
    // "Pago $165.00": la palabra del diccionario y el monto
    const amount = /^(.+?)\s+([−-]?\$[\d,.]+(?:\/h)?)$/.exec(text)
    if (amount) {
      const label = lookup(amount[1])
      if (label !== null) return `${label} ${amount[2]}`
    }
    // ". Toca aquí para ponerlo." (lo que sigue a un nombre en negrita): sin lo de adelante
    const lead = /^([.,;:!?…)]+\s+)(\S.*)$/u.exec(text)
    if (lead) {
      const t = inner(lead[2], depth + 1)
      if (t !== null) return lead[1] + t
    }
    // "Guardado." → "Saved." (el texto sin el punto final está en el diccionario)
    const punct = /^(.+?)([.:!?…]+)$/.exec(text)
    if (punct) {
      const bare = lookup(punct[1])
      if (bare !== null) return bare + punct[2]
    }

    // Partes: "5 trabajos · 20h 40m", "Miércoles 23 dic 2026 · 9:00 AM → 2:45 PM"
    const parts = text.split(SEPARATORS)
    if (parts.length > 1) {
      let changed = false
      const out = parts.map((part, i) => {
        if (i % 2 === 1 || !part.trim()) return part
        const t = inner(part.trim(), depth + 1)
        if (t === null) return part
        changed = true
        return part.replace(part.trim(), t)
      })
      return changed ? out.join('') : null
    }

    // Listas: "fecha, horario y propina" → "date, schedule and tip". Solo si cada cosa se
    // traduce entera: si no, es una frase o un nombre y se deja como está
    const listed = listItems(text)
    if (listed) {
      const out = listed.items.map(item => inner(item, depth + 1))
      if (out.every((t): t is string => t !== null)) {
        return listed.and ? `${out.slice(0, -1).join(', ')} and ${out.at(-1)}` : out.join(', ')
      }
    }

    // "Etiqueta: valor" si la etiqueta está en el diccionario
    const labeled = /^([^:]{2,40}):\s(.+)$/.exec(text)
    if (labeled) {
      const label = lookup(`${labeled[1]}:`) ?? lookup(labeled[1])
      if (label !== null) return `${label.replace(/:$/, '')}: ${inner(labeled[2], depth + 1) ?? labeled[2]}`
    }
    // "(en 2 días)": lo de adentro
    const wrapped = /^\(([^()]+)\)$/.exec(text)
    if (wrapped) {
      const t = inner(wrapped[1], depth + 1)
      if (t !== null) return `(${t})`
    }
    // "Algo (aparte)": cada pedazo por su lado
    const paren = /^(.+?)\s(\([^()]+\))$/.exec(text)
    if (paren) {
      const main = inner(paren[1], depth + 1)
      const note = inner(paren[2], depth + 1) ?? inner(paren[2].slice(1, -1), depth + 1)
      if (main !== null || note !== null) {
        const noteText = note === null ? paren[2] : note.startsWith('(') ? note : `(${note})`
        return `${main ?? paren[1]} ${noteText}`
      }
    }
    // Varias frases seguidas ("… estos trabajos. Con la aguja: … Es aproximado; …"): cada una por su lado
    const sentences = text.split(/(?<=[.!?])\s+(?=[¿¡A-ZÁÉÍÓÚÑ])/u)
    if (sentences.length > 1) {
      let changed = false
      const out = sentences.map(sentence => {
        const t = inner(sentence, depth + 1)
        if (t === null) return sentence
        changed = true
        return t
      })
      if (changed) return out.join(' ')
    }
    // "Propina de Sprinter:" → "Sprinter tip:": el texto sin el punto final, con sus huecos
    if (punct) {
      const bare = inner(punct[1], depth + 1)
      if (bare !== null) return bare + punct[2]
    }
    // Las fechas al final, y lo que dan ya no se vuelve a leer ("Mar 22" en inglés es marzo).
    // Dentro de una frase en español no: quedaría a medias
    const dated = translateDates(text)
    if (dated !== null && !spanishProse(dated)) return dated
    return null
  }

  return (text: string) => inner(normalize(text), 0)
}
