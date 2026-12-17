/**
 * Shareable NAFS cards, drawn on a canvas.
 *
 * One renderer, several callers: the progress card and the badge card on
 * Profile, and the period card on Reports. A caller describes *what* to show
 * (`ShareCardSpec`); this module decides how it looks, so every image that
 * leaves the app carries the same brand.
 *
 * Browser only. Nothing here runs at import time, so the module is safe to
 * import from a client component that is also server-rendered.
 */

export type ShareFormat = 'post' | 'story'

export const SHARE_FORMATS: Record<ShareFormat, { width: number; height: number; label: string }> = {
  post: { width: 1080, height: 1350, label: 'Post' },
  story: { width: 1080, height: 1920, label: 'Story' },
}

export interface ShareCardBar {
  /** 0–100, or null for a day with nothing recorded. */
  pct: number | null
  /** Short label under the bar (weekday letter). Omit on dense charts. */
  label?: string
  /** Drawn in solid gold: today, or the best day. */
  accent?: boolean
}

export interface ShareCardSpec {
  name: string
  /** Under the name, e.g. "Level 5 · One month". */
  subtitle?: string
  avatarUrl?: string | null
  /** Small caps line above the hero, e.g. "MY PROGRESS". */
  eyebrow: string
  hero:
    | { kind: 'number'; value: string; unit?: string; label: string }
    | { kind: 'emoji'; emoji: string; title: string; label: string; tint: string }
  /** One or two lines of supporting text under the hero. */
  caption?: string
  /** Up to three tiles. */
  stats: { label: string; value: string }[]
  chart?: { title: string; note?: string; bars: ShareCardBar[] }
  /** Top-right, e.g. "17 Dec 2026". Pass it in: the caller owns the clock. */
  dateLabel: string
}

const W = 1080
const P = 72
const GOLD = '#C9A227'
const GOLD_HI = '#F0D27A'
const FG = '#F1F5F9'
const MUTED = 'rgba(203, 213, 225, 0.72)'
const NAVY = '#0B1A2B'
const SYSTEM = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
const EMOJI = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
const TAGLINE = 'Self-accountability, one day at a time.'

type Ctx = CanvasRenderingContext2D
interface Fonts { display: string; body: string }

function resolveFonts(): Fonts {
  let display = ''
  let inter = ''
  try {
    const cs = getComputedStyle(document.body)
    display = cs.getPropertyValue('--font-display').trim()
    inter = cs.getPropertyValue('--font-inter').trim()
  } catch {}
  return {
    display: [display, inter, SYSTEM].filter(Boolean).join(', '),
    body: [inter, SYSTEM].filter(Boolean).join(', '),
  }
}

/** Make sure the web fonts are decoded before the first fillText, or the
 *  first card would be drawn in the fallback face. Never blocks for long. */
async function ensureFonts(fonts: Fonts) {
  try {
    if (!document.fonts?.load) return
    await Promise.race([
      Promise.all([
        document.fonts.load(`700 64px ${fonts.display}`),
        document.fonts.load(`600 64px ${fonts.display}`),
        document.fonts.load(`500 32px ${fonts.body}`),
        document.fonts.load(`600 32px ${fonts.body}`),
      ]),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ])
  } catch {}
}

/** Loads the avatar with CORS so it never taints the canvas. Null on any failure. */
function loadAvatar(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const done = (img: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      resolve(img)
    }
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.decoding = 'async'
      img.onload = () => done(img.naturalWidth > 0 ? img : null)
      img.onerror = () => done(null)
      // A separate cache entry: Safari will not reuse a response it fetched
      // without CORS (the <img> on the page) for a CORS request.
      img.src = url.startsWith('data:') || url.startsWith('blob:')
        ? url
        : `${url}${url.includes('?') ? '&' : '?'}card=1`
      setTimeout(() => done(null), 4000)
    } catch {
      done(null)
    }
  })
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function radial(ctx: Ctx, cx: number, cy: number, r: number, color: string, H: number) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
  g.addColorStop(0, color)
  g.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

function goldFill(ctx: Ctx, y0: number, y1: number) {
  const g = ctx.createLinearGradient(0, y0, 0, y1)
  g.addColorStop(0, GOLD_HI)
  g.addColorStop(1, GOLD)
  return g
}

/** Width of `text` drawn with extra tracking. */
function spacedWidth(ctx: Ctx, text: string, spacing: number) {
  let w = 0
  for (const ch of text) w += ctx.measureText(ch).width + spacing
  return Math.max(0, w - spacing)
}

/** fillText with letter-spacing (canvas letterSpacing is not on older Safari). */
function spacedText(ctx: Ctx, text: string, x: number, y: number, spacing: number, align: 'left' | 'right' = 'left') {
  const prev = ctx.textAlign
  ctx.textAlign = 'left'
  let cx = align === 'right' ? x - spacedWidth(ctx, text, spacing) : x
  for (const ch of text) {
    ctx.fillText(ch, cx, y)
    cx += ctx.measureText(ch).width + spacing
  }
  ctx.textAlign = prev
}

function truncate(ctx: Ctx, text: string, maxWidth: number) {
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = Array.from(text)
  while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxWidth) chars.pop()
  return chars.join('').trimEnd() + '…'
}

/** Greedy word wrap, at most `maxLines`; the last line is ellipsised. */
function wrap(ctx: Ctx, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i]
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next
      continue
    }
    if (lines.length === maxLines - 1) {
      lines.push(truncate(ctx, `${line} ${words.slice(i).join(' ')}`, maxWidth))
      return lines
    }
    lines.push(line)
    line = words[i]
  }
  if (line) lines.push(truncate(ctx, line, maxWidth))
  return lines
}

/** Largest size (stepping down from `start`) at which `text` fits `maxWidth`. */
function fitSize(ctx: Ctx, text: string, font: (px: number) => string, start: number, min: number, maxWidth: number) {
  let px = start
  ctx.font = font(px)
  while (px > min && ctx.measureText(text).width > maxWidth) {
    px -= 4
    ctx.font = font(px)
  }
  return px
}

interface Block { h: number; gap: number; draw: (y: number) => void }

function paint(ctx: Ctx, spec: ShareCardSpec, H: number, fonts: Fonts, avatar: HTMLImageElement | null) {
  const inner = W - P * 2
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'

  // ---- Backdrop ----
  const bg = ctx.createLinearGradient(0, 0, W * 0.35, H)
  bg.addColorStop(0, '#0E2238')
  bg.addColorStop(1, '#07131F')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  radial(ctx, W * 0.94, -40, W * 0.9, 'rgba(201, 162, 39, 0.26)', H)
  radial(ctx, -60, H + 40, W * 0.95, 'rgba(15, 76, 92, 0.62)', H)
  ctx.lineWidth = 2
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)'
  for (const r of [250, 400, 550, 700]) {
    ctx.beginPath()
    ctx.arc(W * 0.94, -40, r, 0, Math.PI * 2)
    ctx.stroke()
  }

  // ---- Header: mark + wordmark, date ----
  const markSize = 56
  roundRect(ctx, P, P, markSize, markSize, 16)
  ctx.fillStyle = goldFill(ctx, P, P + markSize)
  ctx.fill()
  ctx.fillStyle = NAVY
  ctx.font = `700 36px ${fonts.display}`
  ctx.textAlign = 'center'
  ctx.fillText('N', P + markSize / 2, P + 41)
  ctx.textAlign = 'left'
  ctx.fillStyle = FG
  ctx.font = `700 34px ${fonts.display}`
  spacedText(ctx, 'NAFS', P + markSize + 20, P + 41, 9)
  ctx.fillStyle = MUTED
  ctx.font = `500 28px ${fonts.body}`
  ctx.textAlign = 'right'
  ctx.fillText(spec.dateLabel, W - P, P + 39)
  ctx.textAlign = 'left'

  // ---- Footer ----
  ctx.fillStyle = 'rgba(255, 255, 255, 0.1)'
  ctx.fillRect(P, H - P - 62, inner, 2)
  ctx.fillStyle = MUTED
  ctx.font = `500 28px ${fonts.body}`
  ctx.fillText(TAGLINE, P, H - P - 8)

  // ---- Body blocks, laid out top to bottom then centred ----
  const blocks: Block[] = []

  // Identity
  const avatarD = 112
  blocks.push({
    h: avatarD,
    gap: 56,
    draw: (y) => {
      const cx = P + avatarD / 2
      const cy = y + avatarD / 2
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, avatarD / 2, 0, Math.PI * 2)
      ctx.closePath()
      ctx.clip()
      if (avatar) {
        const s = Math.min(avatar.naturalWidth, avatar.naturalHeight)
        ctx.drawImage(
          avatar,
          (avatar.naturalWidth - s) / 2, (avatar.naturalHeight - s) / 2, s, s,
          P, y, avatarD, avatarD,
        )
      } else {
        const g = ctx.createLinearGradient(P, y, P + avatarD, y + avatarD)
        g.addColorStop(0, '#0F4C5C')
        g.addColorStop(1, '#1A6478')
        ctx.fillStyle = g
        ctx.fillRect(P, y, avatarD, avatarD)
        ctx.fillStyle = GOLD_HI
        ctx.font = `700 54px ${fonts.display}`
        ctx.textAlign = 'center'
        const initial = (Array.from(spec.name.trim())[0] ?? 'N').toUpperCase()
        ctx.fillText(initial, cx, cy + 19)
        ctx.textAlign = 'left'
      }
      ctx.restore()
      ctx.lineWidth = 3
      ctx.strokeStyle = 'rgba(201, 162, 39, 0.55)'
      ctx.beginPath()
      ctx.arc(cx, cy, avatarD / 2 - 1.5, 0, Math.PI * 2)
      ctx.stroke()

      const tx = P + avatarD + 28
      const tw = W - P - tx
      ctx.fillStyle = FG
      ctx.font = `700 50px ${fonts.display}`
      ctx.fillText(truncate(ctx, spec.name, tw), tx, spec.subtitle ? y + 50 : y + 73)
      if (spec.subtitle) {
        ctx.fillStyle = MUTED
        ctx.font = `500 30px ${fonts.body}`
        ctx.fillText(truncate(ctx, spec.subtitle, tw), tx, y + 96)
      }
    },
  })

  // Eyebrow
  blocks.push({
    h: 26,
    gap: 22,
    draw: (y) => {
      ctx.fillStyle = GOLD
      ctx.font = `600 24px ${fonts.body}`
      spacedText(ctx, spec.eyebrow.toUpperCase(), P, y + 24, 6)
    },
  })

  // Hero
  const hero = spec.hero
  if (hero.kind === 'number') {
    const unitText = hero.unit ?? ''
    const font = (px: number) => `700 ${px}px ${fonts.display}`
    // Leave room for the unit beside the number.
    let size = 224
    for (; size > 96; size -= 8) {
      ctx.font = font(size)
      const vw = ctx.measureText(hero.value).width
      ctx.font = `600 ${Math.round(size * 0.28)}px ${fonts.display}`
      const uw = unitText ? ctx.measureText(unitText).width + size * 0.08 : 0
      if (vw + uw <= inner) break
    }
    const numH = Math.round(size * 0.74)
    blocks.push({
      h: numH + 70,
      gap: spec.caption ? 20 : 56,
      draw: (y) => {
        const base = y + numH
        ctx.font = font(size)
        ctx.fillStyle = goldFill(ctx, y, base)
        // Pull the first glyph's side bearing back so it aligns with the margin.
        ctx.fillText(hero.value, P - size * 0.03, base)
        const vw = ctx.measureText(hero.value).width
        if (unitText) {
          ctx.fillStyle = 'rgba(241, 245, 249, 0.9)'
          ctx.font = `600 ${Math.round(size * 0.28)}px ${fonts.display}`
          ctx.fillText(unitText, P - size * 0.03 + vw + size * 0.08, base)
        }
        ctx.fillStyle = FG
        ctx.font = `500 38px ${fonts.body}`
        ctx.fillText(truncate(ctx, hero.label, inner), P, base + 62)
      },
    })
  } else {
    const tile = 208
    const titleFont = (px: number) => `700 ${px}px ${fonts.display}`
    const titleSize = fitSize(ctx, hero.title, titleFont, 68, 44, inner)
    blocks.push({
      h: tile + 40 + 60 + 50,
      gap: spec.caption ? 20 : 56,
      draw: (y) => {
        roundRect(ctx, P, y, tile, tile, 52)
        ctx.globalAlpha = 0.16
        ctx.fillStyle = hero.tint
        ctx.fill()
        ctx.globalAlpha = 0.5
        ctx.lineWidth = 3
        ctx.strokeStyle = hero.tint
        ctx.stroke()
        ctx.globalAlpha = 1
        ctx.font = `116px ${EMOJI}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = FG
        ctx.fillText(hero.emoji, P + tile / 2, y + tile / 2 + 8)
        ctx.textAlign = 'left'
        ctx.textBaseline = 'alphabetic'

        ctx.fillStyle = FG
        ctx.font = titleFont(titleSize)
        ctx.fillText(truncate(ctx, hero.title, inner), P, y + tile + 40 + 54)
        ctx.fillStyle = hero.tint
        ctx.font = `600 26px ${fonts.body}`
        spacedText(ctx, hero.label.toUpperCase(), P, y + tile + 40 + 60 + 44, 5)
      },
    })
  }

  // Caption
  if (spec.caption) {
    ctx.font = `500 32px ${fonts.body}`
    const lines = wrap(ctx, spec.caption, inner, 2)
    blocks.push({
      h: lines.length * 44,
      gap: 56,
      draw: (y) => {
        ctx.fillStyle = MUTED
        ctx.font = `500 32px ${fonts.body}`
        lines.forEach((l, i) => ctx.fillText(l, P, y + 34 + i * 44))
      },
    })
  }

  // Stat tiles
  const stats = spec.stats.slice(0, 3)
  if (stats.length > 0) {
    const gapX = 24
    const tw = (inner - gapX * (stats.length - 1)) / stats.length
    const th = 152
    blocks.push({
      h: th,
      gap: 28,
      draw: (y) => {
        stats.forEach((s, i) => {
          const x = P + i * (tw + gapX)
          roundRect(ctx, x, y, tw, th, 32)
          ctx.fillStyle = 'rgba(255, 255, 255, 0.055)'
          ctx.fill()
          ctx.lineWidth = 2
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
          ctx.stroke()
          const font = (px: number) => `700 ${px}px ${fonts.display}`
          const px = fitSize(ctx, s.value, font, 54, 30, tw - 60)
          ctx.fillStyle = FG
          ctx.font = font(px)
          ctx.fillText(s.value, x + 30, y + 80)
          ctx.fillStyle = MUTED
          ctx.font = `600 21px ${fonts.body}`
          const label = s.label.toUpperCase()
          const spacing = spacedWidth(ctx, label, 2.5) <= tw - 56 ? 2.5 : 0
          spacedText(ctx, spacing ? label : truncate(ctx, label, tw - 56), x + 30, y + 120, spacing)
        })
      },
    })
  }

  // Chart
  const chart = spec.chart && spec.chart.bars.length > 0 ? spec.chart : null
  if (chart) {
    const ch = 276
    const pad = 34
    const labelled = chart.bars.some((b) => b.label)
    blocks.push({
      h: ch,
      gap: 0,
      draw: (y) => {
        roundRect(ctx, P, y, inner, ch, 32)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.055)'
        ctx.fill()
        ctx.lineWidth = 2
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
        ctx.stroke()

        ctx.fillStyle = MUTED
        ctx.font = `600 21px ${fonts.body}`
        spacedText(ctx, chart.title.toUpperCase(), P + pad, y + 54, 2.5)
        if (chart.note) {
          ctx.fillStyle = FG
          ctx.font = `600 26px ${fonts.body}`
          ctx.textAlign = 'right'
          ctx.fillText(chart.note, P + inner - pad, y + 55)
          ctx.textAlign = 'left'
        }

        const top = y + 84
        const areaH = labelled ? 118 : 156
        const n = chart.bars.length
        const gap = n <= 8 ? 20 : n <= 16 ? 10 : 6
        const aw = inner - pad * 2
        const bw = (aw - gap * (n - 1)) / n
        const radius = Math.min(bw / 2, 14)
        chart.bars.forEach((b, i) => {
          const x = P + pad + i * (bw + gap)
          roundRect(ctx, x, top, bw, areaH, radius)
          ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
          ctx.fill()
          if (b.pct != null) {
            const bh = Math.max(Math.min(bw, 16), (Math.min(100, Math.max(0, b.pct)) / 100) * areaH)
            roundRect(ctx, x, top + areaH - bh, bw, bh, radius)
            ctx.fillStyle = b.accent ? goldFill(ctx, top, top + areaH) : 'rgba(201, 162, 39, 0.5)'
            ctx.fill()
          }
          if (labelled && b.label) {
            ctx.fillStyle = b.accent ? FG : MUTED
            ctx.font = `${b.accent ? 700 : 500} 22px ${fonts.body}`
            ctx.textAlign = 'center'
            ctx.fillText(b.label, x + bw / 2, top + areaH + 38)
            ctx.textAlign = 'left'
          }
        })
      },
    })
  }

  // The last block carries no trailing gap.
  blocks[blocks.length - 1].gap = 0

  const regionTop = P + markSize + 44
  const regionBottom = H - P - 62 - 44
  const fixed = blocks.reduce((s, b) => s + b.h, 0)
  const gaps = blocks.reduce((s, b) => s + b.gap, 0)
  const room = regionBottom - regionTop - fixed
  // Taller formats breathe through the gaps instead of leaving dead space.
  const stretch = gaps > 0 ? Math.min(3, Math.max(0.6, room / gaps)) : 1
  let y = regionTop + Math.max(0, (room - gaps * stretch) / 2)
  for (const b of blocks) {
    b.draw(Math.round(y))
    y += b.h + b.gap * stretch
  }
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image'))), 'image/png')
    } catch (e) {
      reject(e)
    }
  })
}

/** Draws the card and returns it as a PNG. Rejects only if the canvas itself fails. */
export async function renderShareCard(spec: ShareCardSpec, format: ShareFormat = 'post'): Promise<Blob> {
  const H = SHARE_FORMATS[format].height
  const fonts = resolveFonts()
  const [avatar] = await Promise.all([loadAvatar(spec.avatarUrl), ensureFonts(fonts)])

  const make = (img: HTMLImageElement | null) => {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available')
    paint(ctx, spec, H, fonts, img)
    return canvas
  }

  try {
    return await toBlob(make(avatar))
  } catch (e) {
    // A tainted canvas (avatar host without CORS) cannot be exported: draw
    // again with the initial instead of failing the whole share.
    if (!avatar) throw e
    return toBlob(make(null))
  }
}

export function cardFile(blob: Blob, baseName: string): File {
  const safe = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'nafs-card'
  return new File([blob], `${safe}.png`, { type: 'image/png' })
}

/** True when the system share sheet accepts this file (iOS 15+, Android, recent desktop). */
export function canShareFile(file: File): boolean {
  try {
    return typeof navigator !== 'undefined'
      && typeof navigator.share === 'function'
      && typeof navigator.canShare === 'function'
      && navigator.canShare({ files: [file] })
  } catch {
    return false
  }
}

/**
 * Opens the system share sheet with the image. Must be called straight from a
 * tap (no awaits before it) or Safari refuses for lack of a user gesture.
 * Only the file and a title are sent: several iOS share targets drop the
 * image when text rides along with it.
 */
export async function shareFile(file: File, title: string): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    await navigator.share({ files: [file], title })
    return 'shared'
  } catch (e) {
    return (e as { name?: string } | null)?.name === 'AbortError' ? 'cancelled' : 'failed'
  }
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
