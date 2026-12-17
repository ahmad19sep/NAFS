'use client'

import { useEffect, useRef, useState } from 'react'
import { Copy, Download, Loader2, RefreshCw, Share2 } from 'lucide-react'
import Sheet from '@/components/ui/Sheet'
import Segmented from '@/components/ui/Segmented'
import { useToast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { cn } from '@/lib/utils'
import {
  SHARE_FORMATS, canShareFile, cardFile, downloadFile, renderShareCard, shareFile,
  type ShareCardSpec, type ShareFormat,
} from '../_lib/share-card'

interface Props {
  open: boolean
  onClose: () => void
  /** What to draw. Keep the last value while closing so the exit animates. */
  spec: ShareCardSpec | null
  /** Sheet heading, e.g. "Share your progress". */
  title: string
  /** File name without extension, e.g. "nafs-progress-2026-12-17". */
  fileName: string
  /** Plain-text version, offered where images cannot be shared. */
  text: string
}

const FORMAT_OPTIONS = (Object.keys(SHARE_FORMATS) as ShareFormat[]).map((value) => ({
  value,
  label: SHARE_FORMATS[value].label,
}))

type Status = 'rendering' | 'ready' | 'error'

/**
 * Preview and share a NAFS card.
 *
 * The image is rendered when the sheet opens, not when Share is pressed:
 * Safari only opens the system share sheet straight from a tap, and awaiting a
 * canvas export first would lose that gesture.
 */
export default function ShareCardSheet({ open, onClose, spec, title, fileName, text }: Props) {
  const toast = useToast()
  const [format, setFormat] = useState<ShareFormat>('post')
  const [status, setStatus] = useState<Status>('rendering')
  const [preview, setPreview] = useState<string | null>(null)
  const [shareable, setShareable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const fileRef = useRef<File | null>(null)

  // Decide the footer before the sheet first opens, so it never flips from
  // "Download" to "Share" once the image is ready.
  useEffect(() => {
    try {
      setShareable(canShareFile(new File([new Uint8Array(1)], 'nafs.png', { type: 'image/png' })))
    } catch {
      setShareable(false)
    }
  }, [])

  useEffect(() => {
    if (!open || !spec) return
    let cancelled = false
    let url: string | null = null
    fileRef.current = null
    setStatus('rendering')

    renderShareCard(spec, format)
      .then((blob) => {
        if (cancelled) return
        const file = cardFile(blob, `${fileName}-${format}`)
        url = URL.createObjectURL(blob)
        fileRef.current = file
        setShareable(canShareFile(file))
        setPreview(url)
        setStatus('ready')
      })
      .catch(() => {
        if (!cancelled) setStatus('error')
      })

    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [open, spec, format, fileName, attempt])

  // Drop the stale preview once the sheet has finished closing.
  useEffect(() => {
    if (open) return
    const t = window.setTimeout(() => setPreview(null), 300)
    return () => window.clearTimeout(t)
  }, [open])

  function save() {
    const file = fileRef.current
    if (!file) return
    try {
      downloadFile(file)
      // The browser owns what happens next (a download, or a preview on
      // iPhone), so do not claim more than that it was handed over.
      toast({ title: 'Download started' })
    } catch {
      toast.error('Could not save the image')
    }
  }

  async function share() {
    const file = fileRef.current
    if (!file || busy) return
    setBusy(true)
    haptic('light')
    // No await before this call: see the note on the component.
    const result = await shareFile(file, title)
    setBusy(false)
    if (result === 'shared') {
      onClose()
    } else if (result === 'failed') {
      toast.error('Sharing did not open', {
        description: 'Save the image instead and share it from Photos.',
        action: { label: 'Save', onClick: save },
      })
    }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Summary copied')
    } catch {
      toast.error('Could not reach the clipboard')
    }
  }

  const ready = status === 'ready' && !!preview
  const { width, height } = SHARE_FORMATS[format]

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        shareable ? (
          <>
            <button type="button" onClick={save} disabled={!ready} className="btn btn-secondary flex-1">
              <Download size={16} aria-hidden /> Save
            </button>
            <button type="button" onClick={share} disabled={!ready || busy} aria-busy={busy}
              className="btn btn-gold flex-[2]">
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Share2 size={16} aria-hidden />}
              Share image
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={copyText} className="btn btn-secondary flex-1">
              <Copy size={16} aria-hidden /> Copy text
            </button>
            <button type="button" onClick={save} disabled={!ready} className="btn btn-gold flex-[2]">
              <Download size={16} aria-hidden /> Download PNG
            </button>
          </>
        )
      }
    >
      <Segmented label="Image format" value={format} onChange={setFormat} options={FORMAT_OPTIONS} />

      <div className="selectable relative mt-4 flex h-[min(46dvh,400px)] items-center justify-center" aria-live="polite">
        {status === 'error' ? (
          <div className="flex flex-col items-center gap-3 text-center">
            <p className="max-w-[240px] text-sm leading-relaxed text-muted-foreground">
              The image could not be drawn on this device.
            </p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn btn-secondary">
              <RefreshCw size={16} aria-hidden /> Try again
            </button>
          </div>
        ) : (
          <>
            {preview ? (
              // An <img> keeps its own ratio under both max constraints, so the
              // card is never cropped on a narrow phone.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview}
                alt={`Preview of the NAFS card for ${spec?.name ?? 'you'}`}
                className={cn(
                  'max-h-full max-w-full rounded-2xl border border-white/10 shadow-[0_12px_32px_rgba(0,0,0,0.4)] transition-opacity duration-200',
                  status === 'rendering' && 'opacity-40',
                )}
              />
            ) : (
              <div className="skeleton h-full max-w-full rounded-2xl"
                style={{ aspectRatio: `${width} / ${height}` }} aria-hidden />
            )}
            {status === 'rendering' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <Loader2 size={22} className="animate-spin text-gold" aria-hidden />
                <span className="sr-only">Drawing your card</span>
              </div>
            )}
          </>
        )}
      </div>

      <p className="mt-3 text-center text-xs leading-relaxed text-muted-foreground">
        {shareable
          ? 'Only the image is shared. Nothing else leaves your account.'
          : 'This browser cannot share images directly, so the card downloads as a PNG.'}
        <span className="[@media(hover:hover)]:hidden"> Touch and hold the preview to save it to Photos.</span>
      </p>
    </Sheet>
  )
}
