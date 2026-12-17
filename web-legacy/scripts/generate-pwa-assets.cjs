/**
 * One-off generator for the PWA launch assets. Not part of the build.
 *
 *   node scripts/generate-pwa-assets.cjs
 *
 * Writes:
 *   public/splash/splash-<w>x<h>.png   iOS apple-touch-startup-image screens
 *   public/icons/shortcut-<name>-<size>.png   manifest shortcut icons
 *
 * Uses sharp, which is already installed as a dependency of next. If you add
 * a splash size here, add the matching entry to SPLASH in src/app/layout.tsx.
 */
const fs = require('fs')
const path = require('path')
const sharp = require('sharp')

const PUBLIC = path.join(__dirname, '..', 'public')
const NAVY = '#0B1A2B'

// [css width, css height, device pixel ratio] — portrait only (manifest locks orientation)
const SPLASH = [
  [440, 956, 3], // iPhone 16/17 Pro Max
  [430, 932, 3], // 14 Pro Max, 15/16 Plus, 15 Pro Max
  [428, 926, 3], // 12/13 Pro Max, 14 Plus
  [420, 912, 3], // iPhone Air
  [414, 896, 3], // XS Max, 11 Pro Max
  [414, 896, 2], // XR, 11
  [414, 736, 3], // 6/7/8 Plus
  [402, 874, 3], // 16 Pro, 17, 17 Pro
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [390, 844, 3], // 12, 13, 14
  [375, 812, 3], // X, XS, 11 Pro, 12/13 mini
  [375, 667, 2], // 6/7/8, SE 2/3
  [320, 568, 2], // SE 1
]

// Flat brand navy (the page background), so the hand-off from launch image to
// first frame has no visible seam, and the PNGs stay tiny.
function splashSvg(w, h) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${NAVY}"/></svg>`
}

async function splash() {
  const out = path.join(PUBLIC, 'splash')
  fs.mkdirSync(out, { recursive: true })
  const icon = path.join(PUBLIC, 'icons', 'icon-512.png')
  for (const [cw, ch, dpr] of SPLASH) {
    const w = cw * dpr
    const h = ch * dpr
    const size = Math.round(w * 0.26)
    const mark = await sharp(icon).resize(size, size).png().toBuffer()
    const file = path.join(out, `splash-${w}x${h}.png`)
    await sharp(Buffer.from(splashSvg(w, h)))
      .composite([{ input: mark, left: Math.round((w - size) / 2), top: Math.round((h - size) / 2 - h * 0.02) }])
      .png({ compressionLevel: 9, palette: true, quality: 90, effort: 10 })
      .toFile(file)
    console.log('splash', path.basename(file), `${Math.round(fs.statSync(file).size / 1024)} KB`)
  }
}

// Lucide outlines (24x24 viewBox), drawn in gold on the app's navy-to-teal tile.
const GLYPHS = {
  add: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  checkin: '<path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/>',
  coach:
    '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  focus: '<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>',
}

function shortcutSvg(glyph, size) {
  const pad = size * 0.27
  const scale = (size - pad * 2) / 24
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0c1f33"/>
      <stop offset="1" stop-color="#0F4C5C"/>
    </linearGradient>
    <linearGradient id="fg" gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2="22">
      <stop offset="0" stop-color="#EBCB55"/>
      <stop offset="1" stop-color="#C9A227"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${size * 0.22}" fill="url(#bg)"/>
  <g transform="translate(${pad} ${pad}) scale(${scale})" fill="none" stroke="url(#fg)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    ${glyph}
  </g>
</svg>`
}

async function shortcuts() {
  const out = path.join(PUBLIC, 'icons')
  for (const [name, glyph] of Object.entries(GLYPHS)) {
    for (const size of [96, 192]) {
      const file = path.join(out, `shortcut-${name}-${size}.png`)
      await sharp(Buffer.from(shortcutSvg(glyph, size))).png({ compressionLevel: 9 }).toFile(file)
      console.log('shortcut', path.basename(file))
    }
  }
}

splash()
  .then(shortcuts)
  .then(() => console.log('done'))
  .catch((err) => { console.error(err); process.exit(1) })
