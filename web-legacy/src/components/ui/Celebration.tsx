'use client'

import { useEffect, useRef } from 'react'
import { haptic } from './haptic'

export interface CelebrateOptions {
  /** Burst origin as a fraction of the viewport (0..1). Default centre, a third down. */
  x?: number
  y?: number
  /** Number of pieces. Default 64. */
  count?: number
  colors?: string[]
}

const COLORS = ['#C9A227', '#E0BC45', '#F4E3A1', '#2DD4BF', '#1A6B7E', '#F8FAFC']
const DURATION = 1500

/**
 * One short confetti burst on a throwaway canvas over the page. Never blocks
 * input, removes itself, and does nothing when the user prefers reduced
 * motion. Keep it for real milestones (streak hit, goal done, all habits in).
 *
 *   celebrate()                       // centre
 *   celebrate({ x: 0.5, y: 0.8 })     // from near the bottom
 */
export function celebrate(options: CelebrateOptions = {}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  haptic('success')
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  if (document.querySelector('canvas[data-nafs-confetti]')) return

  const { x = 0.5, y = 0.36, count = 64, colors = COLORS } = options
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = window.innerWidth
  const h = window.innerHeight
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  canvas.setAttribute('data-nafs-confetti', '')
  canvas.setAttribute('aria-hidden', 'true')
  Object.assign(canvas.style, {
    position: 'fixed', left: '0', top: '0', width: `${w}px`, height: `${h}px`,
    pointerEvents: 'none', zIndex: '80',
  })
  document.body.appendChild(canvas)
  ctx.scale(dpr, dpr)

  const pieces = Array.from({ length: Math.max(1, Math.min(160, count)) }, (_, i) => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15
    const speed = 5 + Math.random() * 9
    return {
      x: x * w,
      y: y * h,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2,
      size: 5 + Math.random() * 5,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.4,
      color: colors[i % colors.length],
      round: i % 4 === 0,
    }
  })

  const t0 = performance.now()
  let last = t0
  let raf = 0

  const frame = (now: number) => {
    const elapsed = now - t0
    const step = Math.min(2.5, (now - last) / 16.67)
    last = now
    ctx.clearRect(0, 0, w, h)
    ctx.globalAlpha = elapsed > DURATION * 0.6 ? Math.max(0, 1 - (elapsed - DURATION * 0.6) / (DURATION * 0.4)) : 1

    for (const p of pieces) {
      p.vx *= Math.pow(0.985, step)
      p.vy = p.vy * Math.pow(0.985, step) + 0.32 * step
      p.x += p.vx * step
      p.y += p.vy * step
      p.rot += p.vr * step
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(p.rot)
      ctx.fillStyle = p.color
      if (p.round) {
        ctx.beginPath()
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2)
        ctx.fill()
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
      }
      ctx.restore()
    }

    if (elapsed < DURATION) raf = requestAnimationFrame(frame)
    else canvas.remove()
  }
  raf = requestAnimationFrame(frame)

  // Belt and braces: a backgrounded tab pauses rAF.
  window.setTimeout(() => {
    cancelAnimationFrame(raf)
    canvas.remove()
  }, DURATION + 1500)
}

/**
 * Declarative form: fires once each time `trigger` changes to a truthy value
 * (never on first mount, so a reload of an already-complete day stays quiet).
 *
 *   <Celebration trigger={allDone} />
 */
export default function Celebration({ trigger, ...options }: CelebrateOptions & { trigger: unknown }) {
  const prev = useRef(trigger)
  const opts = useRef(options)
  useEffect(() => { opts.current = options })
  useEffect(() => {
    if (prev.current === trigger) return
    prev.current = trigger
    if (trigger) celebrate(opts.current)
  }, [trigger])
  return null
}
