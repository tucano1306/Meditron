// La app en inglés: traduce lo que se ve en la página sin tocar los datos.
//
// Se carga solo si el teléfono tiene elegido English. Recorre el texto de la
// página y lo que React vaya pintando después (MutationObserver): cada texto se
// cambia por su inglés del diccionario y se guarda el original, para volver al
// español sin recargar. Lo que no está en el diccionario (nombres, direcciones,
// notas) se queda igual. Un elemento con translate="no" no se toca (salvo <html>,
// que lo lleva para que no traduzca Chrome); uno con data-en="…" usa ese inglés
// (letras de los días, palabras que dependen del lugar).

import { createTranslator, spanishLeft, type Translate } from './translate'
import { english } from './en'

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'aria-description', 'aria-valuetext']
const SKIP = ':not(html)[translate="no"], .notranslate, script, style, noscript, textarea, code, pre, [contenteditable=""], [contenteditable="true"]'

let translate: Translate | null = null
let observer: MutationObserver | null = null
// El texto en español de cada pedazo y lo que se escribió en su lugar
let originals = new WeakMap<Text, string>()
let written = new WeakMap<Text, string>()
let attrs = new WeakMap<Element, Map<string, { original: string; written: string }>>()
let titleOriginal: string | null = null
const nativeDialogs = typeof window === 'undefined' ? null : { alert: window.alert, confirm: window.confirm, prompt: window.prompt }

const hasText = (value: string) => /\S/.test(value)
const skipped = (element: Element) => element.closest(SKIP) !== null

function englishOf(text: string, owner: Element | null): string | null {
  const forced = owner?.getAttribute('data-en')
  if (forced) return forced
  return translate ? translate(text) : null
}

/** Mismos espacios alrededor que el original */
function spaced(original: string, text: string): string {
  const lead = /^\s*/.exec(original)?.[0] ?? ''
  const trail = /\s*$/.exec(original)?.[0] ?? ''
  return lead + text + trail
}

/** El español de un pedazo de texto; si React escribió otra cosa, eso es lo nuevo */
function originalOf(node: Text): string {
  const value = node.nodeValue ?? ''
  if (written.has(node) && written.get(node) === value) return originals.get(node) ?? value
  originals.set(node, value)
  written.delete(node)
  return value
}

function write(node: Text, value: string) {
  written.set(node, value)
  if (node.nodeValue !== value) node.nodeValue = value
}

// Un elemento con solo texto adentro ("3" y " trabajos" pintados por separado) se traduce junto
function textChildren(parent: Element): Text[] | null {
  const texts: Text[] = []
  for (const child of parent.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) texts.push(child as Text)
    else if (child.nodeType !== Node.COMMENT_NODE) return null
  }
  return texts.length > 1 ? texts : null
}

function translateGroup(parent: Element, nodes: Text[]) {
  const pieces = nodes.map(originalOf)
  const joined = pieces.join('')
  if (!hasText(joined)) return
  const en = englishOf(joined.trim(), parent)
  if (en === null) {
    // Sin inglés el texto entero: cada pedazo por su lado ("· " y "en curso" → "· in progress").
    // Lo que no tiene inglés vuelve a su español
    nodes.forEach((node, i) => translateSingle(node, pieces[i], parent))
    return
  }
  nodes.forEach((node, i) => write(node, i === 0 ? spaced(joined, en) : ''))
}

/** Los pedazos de texto seguidos, sin un elemento en medio, de los que este es parte */
function textRun(node: Text): Text[] {
  const run: Text[] = [node]
  const inRun = (sibling: ChildNode) => sibling.nodeType === Node.TEXT_NODE || sibling.nodeType === Node.COMMENT_NODE
  for (let s = node.previousSibling; s && inRun(s); s = s.previousSibling) if (s.nodeType === Node.TEXT_NODE) run.unshift(s as Text)
  for (let s = node.nextSibling; s && inRun(s); s = s.nextSibling) if (s.nodeType === Node.TEXT_NODE) run.push(s as Text)
  return run
}

function translateSingle(node: Text, original: string, parent: Element, en = singleEnglish(original, parent)) {
  if (en !== null) {
    write(node, spaced(original, en))
  } else if (node.nodeValue !== original) {
    // Era parte de un texto junto que ya no está, o su texto ya no tiene inglés
    node.nodeValue = original
    written.delete(node)
  }
}

const singleEnglish = (original: string, parent: Element) => (hasText(original) ? englishOf(original.trim(), parent) : null)

// Junto a un ícono o una negrita ("<svg/> Ver {n} más"): los pedazos seguidos se prueban
// juntos ("See 3 more"). Si así no hay inglés, o queda más español que traduciendo cada
// pedazo por su lado, cada uno por su lado
function translateRun(parent: Element, nodes: Text[]) {
  const pieces = nodes.map(originalOf)
  const joined = pieces.join('')
  const en = hasText(joined) ? englishOf(joined.trim(), parent) : null
  const each = pieces.map(piece => singleEnglish(piece, parent))
  const separate = pieces.map((piece, i) => (each[i] === null ? piece : spaced(piece, each[i]))).join('')
  if (en !== null && spanishLeft(en) <= spanishLeft(separate)) {
    nodes.forEach((node, i) => write(node, i === 0 ? spaced(joined, en) : ''))
    return
  }
  nodes.forEach((node, i) => translateSingle(node, pieces[i], parent, each[i]))
}

function translateNode(node: Text, done: Set<Node>) {
  const parent = node.parentElement
  if (!parent || skipped(parent)) return
  if (parent.tagName === 'TITLE' && parent.closest('head')) return translateTitle()
  const group = textChildren(parent)
  if (group) {
    if (!done.has(parent)) {
      done.add(parent)
      translateGroup(parent, group)
    }
    return
  }
  const run = textRun(node)
  if (run.length > 1) {
    if (!done.has(run[0])) {
      done.add(run[0])
      translateRun(parent, run)
    }
    return
  }
  translateSingle(node, originalOf(node), parent)
}

function translateAttr(element: Element, name: string) {
  const value = element.getAttribute(name)
  const state = attrs.get(element)
  const before = state?.get(name)
  if (value === null || !hasText(value)) {
    state?.delete(name)
    return
  }
  if (before && before.written === value) return
  const en = translate ? translate(value) : null
  if (en === null) {
    state?.delete(name)
    return
  }
  const map = state ?? new Map<string, { original: string; written: string }>()
  map.set(name, { original: value, written: en })
  attrs.set(element, map)
  element.setAttribute(name, en)
}

function translateElement(element: Element) {
  if (skipped(element)) return
  for (const name of ATTRS) if (element.hasAttribute(name)) translateAttr(element, name)
}

function translateTree(root: Node, groups: Set<Node>) {
  if (root.nodeType === Node.TEXT_NODE) return translateNode(root as Text, groups)
  if (root.nodeType !== Node.ELEMENT_NODE) return
  const element = root as Element
  if (skipped(element)) return
  translateElement(element)
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => (node.nodeType === Node.ELEMENT_NODE && (node as Element).matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) translateNode(node as Text, groups)
    else translateElement(node as Element)
  }
}

function translateTitle() {
  if (!translate) return
  const current = document.title
  if (titleOriginal !== null && current === translate(titleOriginal)) return
  titleOriginal = current
  const en = translate(current)
  if (en !== null && en !== current) document.title = en
}

function onMutations(records: MutationRecord[]) {
  const groups = new Set<Node>()
  for (const record of records) {
    if (record.type === 'characterData') {
      translateNode(record.target as Text, groups)
    } else if (record.type === 'childList') {
      record.addedNodes.forEach(node => translateTree(node, groups))
      // Se fue o llegó un pedazo al lado de un texto junto (una negrita que aparece en medio):
      // el texto de alrededor se traduce otra vez
      if (record.target.nodeType === Node.ELEMENT_NODE) {
        const parent = record.target as Element
        if (!skipped(parent)) {
          for (const child of parent.childNodes) if (child.nodeType === Node.TEXT_NODE) translateNode(child as Text, groups)
        }
      }
    } else if (record.type === 'attributes' && record.attributeName) {
      const element = record.target as Element
      if (!skipped(element)) translateAttr(element, record.attributeName)
    }
  }
}

// alert / confirm / prompt también en inglés (línea por línea)
function dialogText(message: unknown): unknown {
  if (typeof message !== 'string' || !translate) return message
  const t = translate
  return message.split('\n').map(line => (hasText(line) ? t(line) ?? line : line)).join('\n')
}

function wrapDialogs() {
  if (!nativeDialogs) return
  window.alert = (message?: unknown) => nativeDialogs.alert.call(window, dialogText(message))
  window.confirm = (message?: string) => nativeDialogs.confirm.call(window, dialogText(message) as string | undefined)
  window.prompt = (message?: string, value?: string) => nativeDialogs.prompt.call(window, dialogText(message) as string | undefined, value)
}

function unwrapDialogs() {
  if (!nativeDialogs) return
  window.alert = nativeDialogs.alert
  window.confirm = nativeDialogs.confirm
  window.prompt = nativeDialogs.prompt
}

/** Pone la app en inglés (y la deja así con lo que se pinte después) */
export function startEnglish(): void {
  if (typeof document === 'undefined') return
  translate ??= createTranslator(english)
  document.documentElement.lang = 'en'
  if (!observer) {
    observer = new MutationObserver(onMutations)
    observer.observe(document.documentElement, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ATTRS,
    })
    wrapDialogs()
  }
  translateTree(document.body, new Set())
  translateTitle()
  document.documentElement.classList.remove('i18n-wait')
}

/** Vuelve al español: cada texto y atributo a su original */
export function stopEnglish(): void {
  if (typeof document === 'undefined') return
  observer?.disconnect()
  observer = null
  unwrapDialogs()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node as Text
      if (written.has(text) && written.get(text) === text.nodeValue) text.nodeValue = originals.get(text) ?? text.nodeValue
    } else {
      const state = attrs.get(node as Element)
      state?.forEach((value, name) => {
        if ((node as Element).getAttribute(name) === value.written) (node as Element).setAttribute(name, value.original)
      })
    }
  }
  if (titleOriginal !== null && translate && document.title === translate(titleOriginal)) document.title = titleOriginal
  originals = new WeakMap()
  written = new WeakMap()
  attrs = new WeakMap()
  titleOriginal = null
  document.documentElement.lang = 'es'
  document.documentElement.classList.remove('i18n-wait')
}
