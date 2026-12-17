'use client'

import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUp, Check, Copy, Loader2, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import { haptic } from '@/components/ui/haptic'
import RichText from '@/components/RichText'

/**
 * The pieces of a coach conversation, shared by the Coach page and the
 * floating coach sheet so a message looks and behaves the same in both:
 * bubbles (with copy), the typing indicator and the composer.
 */

export interface ChatMsg {
  role: 'user' | 'assistant'
  content: string
}

/** The server refuses a conversation of 80 messages or more. */
export const CHAT_MESSAGE_LIMIT = 80
export const CHAT_INPUT_LIMIT = 4000

/** Copy text to the clipboard; resolves false when the browser refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}

/** Small "Copy" control that confirms in place. 44px tall hit area. */
export function CopyButton({ text, label = 'Copy', className }: {
  text: string
  label?: string
  className?: string
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function onCopy() {
    const ok = await copyText(text)
    if (ok) haptic('light')
    setState(ok ? 'copied' : 'failed')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 1600)
  }

  return (
    <button
      type="button"
      onClick={onCopy}
      className={cn(
        'pressable-dim inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground',
        state === 'copied' && 'text-emerald-300',
        state === 'failed' && 'text-red-300',
        className,
      )}
    >
      {state === 'copied'
        ? <Check size={14} aria-hidden className="anim-pop" />
        : <Copy size={14} aria-hidden />}
      <span aria-live="polite">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : label}
      </span>
    </button>
  )
}

function CoachAvatar() {
  return (
    <span
      aria-hidden
      className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-gold/25 bg-gold/10 text-gold"
    >
      <Sparkles size={14} />
    </span>
  )
}

interface BubbleProps {
  message: ChatMsg
  /** Show the coach avatar beside replies (full page); off in the compact sheet. */
  avatar?: boolean
  /** Rise in — only for messages that arrived while the screen was open. */
  animate?: boolean
  bubbleRef?: RefObject<HTMLDivElement | null>
}

function ChatBubbleImpl({ message, avatar, animate, bubbleRef }: BubbleProps) {
  const mine = message.role === 'user'

  if (mine) {
    return (
      <div ref={bubbleRef} className={cn('flex justify-end', animate && 'anim-up')}>
        <div className="selectable max-w-[85%] whitespace-pre-wrap rounded-[20px] rounded-br-md bg-primary px-4 py-2.5 text-[15px] leading-relaxed text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] [overflow-wrap:anywhere] md:max-w-[75%]">
          <span className="sr-only">You said: </span>
          {message.content}
        </div>
      </div>
    )
  }

  return (
    <div ref={bubbleRef} className={cn('flex items-start gap-2', animate && 'anim-up')}>
      {avatar && <CoachAvatar />}
      <div className="min-w-0 max-w-[88%] md:max-w-[80%]">
        <div className="selectable rounded-[20px] rounded-tl-md border border-white/10 bg-white/[0.07] px-4 py-3 text-[15px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
          <span className="sr-only">Coach said: </span>
          <RichText text={message.content} />
        </div>
        <CopyButton text={message.content} className="-mb-2 -mt-0.5" />
      </div>
    </div>
  )
}

/** A reply's text never changes, and chat lists re-render on every keystroke. */
export const ChatBubble = memo(ChatBubbleImpl)

/** Three breathing dots in a coach bubble. */
export function TypingIndicator({ avatar }: { avatar?: boolean }) {
  return (
    <div className="anim-fade flex items-start gap-2" role="status" aria-label="The coach is replying">
      {avatar && <CoachAvatar />}
      <div className="flex h-[42px] items-center gap-1.5 rounded-[20px] rounded-tl-md border border-white/10 bg-white/[0.07] px-4">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            aria-hidden
            className="h-2 w-2 rounded-full bg-muted-foreground"
            style={{ animation: 'nafs-pulse 1.1s ease-in-out infinite', animationDelay: `${i * 180}ms` }}
          />
        ))}
      </div>
    </div>
  )
}

interface ComposerProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  /** A reply is on its way: the field stays editable, sending is held. */
  busy?: boolean
  disabled?: boolean
  placeholder?: string
  label?: string
  inputRef?: RefObject<HTMLTextAreaElement | null>
  className?: string
}

/**
 * Message field that grows with its text (up to about five lines) with the
 * send button docked inside it. Enter sends, Shift+Enter breaks the line.
 */
export function ChatComposer({
  value, onChange, onSend, busy, disabled, placeholder = 'Message the coach…',
  label = 'Message the coach', inputRef, className,
}: ComposerProps) {
  const ownRef = useRef<HTMLTextAreaElement | null>(null)
  const ref = inputRef ?? ownRef

  // Fit the field to its content.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [value, ref])

  const canSend = !!value.trim() && !busy && !disabled
  const nearLimit = value.length > CHAT_INPUT_LIMIT - 200

  return (
    <div className={cn('min-w-0', className)}>
      <div
        className={cn(
          'flex items-end gap-1.5 rounded-[24px] border border-white/[0.12] bg-white/[0.06] p-1.5 transition-colors duration-150',
          'focus-within:border-gold/50 focus-within:bg-white/[0.08]',
          disabled && 'opacity-60',
        )}
      >
        <textarea
          ref={ref}
          value={value}
          rows={1}
          disabled={disabled}
          maxLength={CHAT_INPUT_LIMIT}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (canSend) onSend()
            }
          }}
          aria-label={label}
          placeholder={placeholder}
          enterKeyHint="send"
          autoComplete="off"
          className="max-h-[132px] min-h-[44px] min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-base leading-6 text-foreground outline-none placeholder:text-muted-foreground/70 focus-visible:outline-none"
        />
        <button
          type="button"
          onClick={onSend}
          disabled={!canSend}
          aria-label={busy ? 'The coach is replying' : 'Send message'}
          className={cn(
            'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full transition-[transform,background-color,color,opacity] duration-150 active:scale-90',
            canSend || busy ? 'btn-gold !rounded-full' : 'bg-white/[0.08] text-muted-foreground',
          )}
        >
          {busy
            ? <Loader2 size={18} className="animate-spin" aria-hidden />
            : <ArrowUp size={20} strokeWidth={2.5} aria-hidden />}
        </button>
      </div>
      {nearLimit && (
        <p className="mt-1 px-3 text-right text-[11px] tabular-nums text-muted-foreground" aria-live="polite">
          {value.length} / {CHAT_INPUT_LIMIT}
        </p>
      )}
    </div>
  )
}
