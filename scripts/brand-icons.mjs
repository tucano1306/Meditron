// Genera los íconos de la app (public/icons y src/app/favicon.ico) con el logo
// de src/components/brand/BrandLogo.tsx. Correr después de cambiar el logo:
//   node scripts/brand-icons.mjs
// Usa sharp, que viene con Next.

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const ROOT = path.resolve(import.meta.dirname, '..')
const ICONS = path.join(ROOT, 'public', 'icons')

// La marca, igual que BrandMark (dibujada en un lienzo de 512)
const MARK = `
  <path d="M353 312A112 112 0 1 1 353 200" stroke="#fff" stroke-width="34" stroke-linecap="round" fill="none"/>
  <path d="M256 190V256H316" stroke="#fff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  <circle cx="368" cy="256" r="22" fill="#34d399"/>`

/**
 * El logo en 512×512: el degradado de marca con sus brillos (como .bg-hero) y la marca.
 * `radius` redondea las esquinas (0 = lleno, para íconos que el sistema recorta);
 * `scale` agranda la marca (los favicons chicos la necesitan más grande).
 */
function logoSvg({ radius, scale = 1 }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#6d5cff"/>
      <stop offset="0.45" stop-color="#5b3df5"/>
      <stop offset="1" stop-color="#7c3aed"/>
    </linearGradient>
    <radialGradient id="shine" cx="1" cy="0" r="0.95">
      <stop offset="0" stop-color="#fff" stop-opacity="0.22"/>
      <stop offset="0.55" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="sky" cx="0" cy="1" r="0.85">
      <stop offset="0" stop-color="#38bdf8" stop-opacity="0.32"/>
      <stop offset="0.6" stop-color="#38bdf8" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="${radius}" fill="url(#brand)"/>
  <rect width="512" height="512" rx="${radius}" fill="url(#shine)"/>
  <rect width="512" height="512" rx="${radius}" fill="url(#sky)"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${MARK}</g>
</svg>`
}

const png = (svg, size) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer()

/** Un .ico con PNG adentro (lo leen todos los navegadores actuales) */
function ico(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  const entries = []
  let offset = 6 + images.length * 16
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size >= 256 ? 0 : size, 0)
    entry.writeUInt8(size >= 256 ? 0 : size, 1)
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(data.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(entry)
  }
  return Buffer.concat([header, ...entries, ...images.map(image => image.data)])
}

const rounded = logoSvg({ radius: 116 })
// Lleno: Android lo recorta a la forma del teléfono y iOS le pone sus esquinas
const full = logoSvg({ radius: 0 })
const favicon = logoSvg({ radius: 116, scale: 1.3 })

await mkdir(ICONS, { recursive: true })
await writeFile(path.join(ICONS, 'logo.svg'), rounded)
await writeFile(path.join(ICONS, 'icon-192.png'), await png(rounded, 192))
await writeFile(path.join(ICONS, 'icon-512.png'), await png(rounded, 512))
await writeFile(path.join(ICONS, 'maskable-192.png'), await png(full, 192))
await writeFile(path.join(ICONS, 'maskable-512.png'), await png(full, 512))
await writeFile(path.join(ICONS, 'apple-touch-icon.png'), await png(full, 180))
const small = await Promise.all([16, 32, 48].map(async size => ({ size, data: await png(favicon, size) })))
await writeFile(path.join(ROOT, 'src', 'app', 'favicon.ico'), ico(small))
console.log('Íconos listos en public/icons y src/app/favicon.ico')
