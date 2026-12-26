// Genera src/app/theme-colors.css: los colores de la app en claro y en oscuro.
//
// Tailwind pinta con variables (ver tailwind.config.ts) en lugar de colores
// fijos, una por papel: fondo (bg), letra (tx) y borde (bd). En claro valen lo
// mismo que la paleta de Tailwind, así que nada cambia; con la clase .dark en
// <html> los fondos claros (bg-*-50…300, bg-white) pasan a tonos oscuros del
// mismo color, las letras oscuras (text-*-600…950) a claras y los bordes claros
// a bordes suaves. Los colores fuertes (bg-emerald-500, el morado de la marca,
// los degradados) no cambian. Dentro de una tarjeta de color (.keep-light,
// .bg-hero, .week-hero, .card-night) todo vuelve a los valores de claro: esas
// tarjetas se ven igual en los dos modos.
//
// Uso: node scripts/theme-colors.mjs

import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const palette = require('tailwindcss/colors')
// Qué tonos cambian en oscuro, por papel (lo mismo lee tailwind.config.ts)
const { grays: GRAYS, colored: COLORED, shades: SHADES } = require('./theme-shades.json')

// Las superficies en oscuro: el fondo de la página y el de las tarjetas
const CANVAS = [14, 15, 23]
const SURFACE = [26, 27, 39]
const WHITE = [255, 255, 255]

const rgb = hex => {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
/** `share` de `a` sobre `b` */
const mix = (a, b, share) => a.map((v, i) => Math.round(v * share + b[i] * (1 - share)))
const channels = c => c.join(' ')

/** El tono en oscuro de un color de Tailwind, por papel */
function darkOf(role, hue, shade) {
  const gray = GRAYS.includes(hue)
  const of = s => rgb(palette[hue][s])
  if (role === 'bg') {
    if (gray) return mix(WHITE, SURFACE, { 50: 0.035, 100: 0.06, 200: 0.1, 300: 0.17, 700: 0.24, 800: 0.19, 900: 0.14, 950: 0.1 }[shade])
    return mix(of(500), SURFACE, { 50: 0.12, 100: 0.18, 200: 0.28, 300: 0.42 }[shade])
  }
  if (role === 'tx') {
    if (gray) return of({ 300: 600, 400: 500, 500: 400, 600: 300, 700: 200, 800: 200, 900: 100, 950: 50 }[shade])
    return of({ 600: 400, 700: 300, 800: 200, 900: 100, 950: 50 }[shade])
  }
  if (gray) return mix(WHITE, SURFACE, { 50: 0.05, 100: 0.07, 200: 0.1, 300: 0.15, 400: 0.25, 900: 0.8 }[shade])
  return mix(of(500), SURFACE, { 50: 0.16, 100: 0.22, 200: 0.32, 300: 0.46 }[shade])
}

function vars(mode) {
  const out = []
  for (const role of Object.keys(SHADES)) {
    for (const hue of [...GRAYS, ...COLORED]) {
      for (const shade of SHADES[role][GRAYS.includes(hue) ? 'gray' : 'colored']) {
        const value = mode === 'light' ? rgb(palette[hue][shade]) : darkOf(role, hue, shade)
        out.push(`--${role}-${hue}-${shade}: ${channels(value)};`)
      }
    }
  }
  return out
}

// La tinta, el fondo, la superficie (bg-white) y la marca
const BASE = {
  light: {
    '--ink': '20 20 43', '--ink-2': '92 96 120', '--ink-3': '138 143 166', '--ink-4': '184 188 205',
    '--canvas': '244 245 251', '--brand-soft': '238 235 255', '--bg-white': '255 255 255', '--tx-brand': '91 61 245',
    '--surface': '255 255 255', '--bd-gray-default': channels(rgb(palette.gray[200])),
    // El gris casi negro de las compañías (#37352f); en oscuro, un gris claro que se vea
    '--company-ink': '55 53 47',
  },
  dark: {
    '--ink': '236 237 246', '--ink-2': '170 174 196', '--ink-3': '126 131 156', '--ink-4': '86 90 114',
    '--canvas': channels(CANVAS), '--brand-soft': channels(mix([91, 61, 245], SURFACE, 0.22)), '--bg-white': channels(SURFACE), '--tx-brand': '160 146 255',
    '--surface': channels(SURFACE), '--bd-gray-default': channels(mix(WHITE, SURFACE, 0.1)),
    '--company-ink': '196 199 214',
  },
}

const block = (selector, mode, extra = []) => [
  `${selector} {`,
  ...Object.entries(BASE[mode]).map(([k, v]) => `  ${k}: ${v};`),
  ...vars(mode).map(line => `  ${line}`),
  ...extra.map(line => `  ${line}`),
  '}',
].join('\n')

const css = [
  '/* Generado por scripts/theme-colors.mjs: no editar a mano. */',
  '',
  block(':root', 'light'),
  '',
  block('.dark', 'dark', ['color-scheme: dark;']),
  '',
  '/* Las tarjetas de color se ven igual en claro y en oscuro */',
  block('.dark :is(.keep-light, .bg-hero, .week-hero, .card-night, .bg-brand-gradient)', 'light', ['color-scheme: light;']),
  '',
].join('\n')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = new URL('../src/app/theme-colors.css', import.meta.url)
  writeFileSync(target, css)
  console.log(`theme-colors.css: ${css.split('\n').length} líneas`)
}
