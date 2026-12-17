'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Zap, Mail, Scale, MessageCircle, Sparkles, ChevronLeft, ChevronRight, ChevronDown,
  SquarePen, LifeBuoy, X,
} from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import { toast } from '@/components/ui/Toast'
import { haptic } from '@/components/ui/haptic'
import { cn, timeAgo } from '@/lib/utils'
import { openQuickAdd } from '@/lib/quick-add'
import RichText from '@/components/RichText'
import GrowthReviewCard, { type GrowthReview } from '@/components/GrowthReviewCard'
import ChatPlanButton from '@/components/ChatPlanButton'
import {
  ChatBubble, ChatComposer, CopyButton, TypingIndicator,
  CHAT_MESSAGE_LIMIT, type ChatMsg,
} from './chat-ui'

interface Report {
  id: string
  type: string
  content_md: string
  generated_at: string
  week_start: string | null
}

interface Letter {
  id: string
  content: string
  written_at: string
  target_deliver_date: string
  delivered_at: string | null
  ai_reply_text: string | null
}

export type CoachTab = 'pull' | 'tribunal' | 'chat' | 'letters'

interface Props {
  userId: string
  reports: Report[]
  letters: Letter[]
  lastConversation: any
  /** The latest growth review, if one has been written. */
  growthReview: GrowthReview | null
  /** Which model the review runs on right now. */
  deepModel: 'gemini' | 'anthropic' | 'cloudflare'
  /** Tab to open on (from /coach?tab=…). */
  initialTab?: CoachTab
}

const TABS = [
  { key: 'pull', label: "Today's Pull", icon: Zap },
  { key: 'tribunal', label: 'Tribunal', icon: Scale },
  { key: 'chat', label: 'Ask NAFS', icon: MessageCircle },
  { key: 'letters', label: 'Letters', icon: Mail },
] as const

const STARTERS = [
  'What am I neglecting the most?',
  'Which streak am I closest to breaking?',
  'Is my sleep hurting my score?',
  'Give me a plan for tomorrow based on my data',
]

const FOLLOW_UPS = [
  'What should I fix first?',
  'Turn that into a plan for tomorrow',
  'Where am I actually improving?',
  'Be more direct with me',
]

const DRAFT_KEY = 'nafs:coach-draft'

// Bottom offset of the pinned composer: above the dock, or above the keyboard
// when it is open (--kb is the height the keyboard covers).
const COMPOSER_BOTTOM =
  'max(calc(var(--safe-bottom) + var(--dock-space) + 0.75rem), calc(var(--kb, 0px) + 0.5rem))'
// Fills the screen below the header and tabs so the composer rests at the
// bottom even when the conversation is short.
const CHAT_MIN_HEIGHT =
  'calc(100dvh - var(--safe-top) - var(--safe-bottom) - var(--dock-space) - 13rem)'

function cleanMessages(raw: unknown): ChatMsg[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((m): m is ChatMsg =>
    !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export default function CoachClient({
  userId, reports, letters, lastConversation, growthReview, deepModel, initialTab = 'pull',
}: Props) {
  const [activeTab, setActiveTab] = useState<CoachTab>(initialTab)
  const [messages, setMessages] = useState<ChatMsg[]>(() => cleanMessages(lastConversation?.messages))
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  const [selectedReport, setSelectedReport] = useState<Report | null>(null)
  const [farFromLatest, setFarFromLatest] = useState(false)

  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const lastBubbleRef = useRef<HTMLDivElement | null>(null)
  // Messages that were already there on load do not animate in.
  const loadedCount = useRef(messages.length)
  const draftReady = useRef(false)

  const pullReports = useMemo(() => reports.filter((r) => r.type === 'pull'), [reports])
  const tribunalReports = useMemo(() => reports.filter((r) => r.type === 'tribunal'), [reports])
  const latestPull = pullReports[0]
  const olderPulls = pullReports.slice(1, 6)

  const tooLong = messages.length + 1 >= CHAT_MESSAGE_LIMIT

  // ---- Tabs ----
  function selectTab(tab: CoachTab) {
    if (tab === activeTab) return
    haptic('light')
    setActiveTab(tab)
    // Keep the tab across a refresh without a navigation.
    try {
      window.history.replaceState(null, '', tab === 'pull' ? '/coach' : `/coach?tab=${tab}`)
    } catch {
      /* history unavailable — the tab still switches */
    }
  }

  // ---- Draft: an unsent message survives leaving the page ----
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DRAFT_KEY)
      if (saved) setInput((current) => current || saved)
    } catch {
      /* storage blocked */
    }
    draftReady.current = true
  }, [])

  useEffect(() => {
    if (!draftReady.current) return
    try {
      if (input) window.localStorage.setItem(DRAFT_KEY, input)
      else window.localStorage.removeItem(DRAFT_KEY)
    } catch {
      /* storage blocked */
    }
  }, [input])

  // ---- Scrolling: the document scrolls, the composer is pinned ----
  const scrollToLatest = useCallback((smooth: boolean) => {
    window.scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto',
    })
  }, [])

  // Opening the chat lands on the newest message.
  useEffect(() => {
    if (activeTab !== 'chat' || messages.length === 0) return
    const raf = requestAnimationFrame(() => scrollToLatest(false))
    return () => cancelAnimationFrame(raf)
    // Only when the tab is entered; new messages are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab])

  // A new message: follow it. A long reply is shown from its first line
  // rather than its last.
  const seenCount = useRef(messages.length)
  useEffect(() => {
    if (activeTab !== 'chat') { seenCount.current = messages.length; return }
    if (messages.length === seenCount.current && !sending) return
    const grew = messages.length > seenCount.current
    seenCount.current = messages.length
    const raf = requestAnimationFrame(() => {
      const last = messages[messages.length - 1]
      const el = lastBubbleRef.current
      if (grew && last?.role === 'assistant' && el && el.offsetHeight > window.innerHeight * 0.55) {
        el.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      } else {
        scrollToLatest(true)
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [messages, sending, activeTab, scrollToLatest])

  // Offer a way back down once the newest message is out of view.
  useEffect(() => {
    if (activeTab !== 'chat') { setFarFromLatest(false); return }
    let raf = 0
    const measure = () => {
      const doc = document.documentElement
      setFarFromLatest(doc.scrollHeight - (window.scrollY + window.innerHeight) > 260)
    }
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [activeTab, messages.length])

  // ---- Sending ----
  async function sendMessage(preset?: string) {
    const userMessage = (preset ?? input).trim()
    if (!userMessage || sending || tooLong) return
    const previous = messages
    const newMessages: ChatMsg[] = [...previous, { role: 'user', content: userMessage }]
    // A tapped suggestion must not throw away a draft that is being typed.
    if (!preset) setInput('')
    setChatError(null)
    setSending(true)
    setMessages(newMessages)

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: newMessages, userId }),
      })
      const data = await res.json().catch(() => ({} as any))
      if (!res.ok || typeof data.reply !== 'string' || !data.reply.trim()) {
        throw new Error(data?.error ?? 'The coach could not answer right now.')
      }
      setMessages([...newMessages, { role: 'assistant', content: data.reply }])
      haptic('light')
    } catch (error: unknown) {
      // Never lose what was typed: the message goes back into the field.
      setMessages(previous)
      setInput((current) => current || userMessage)
      setChatError(
        error instanceof TypeError
          ? 'Not sent — check your connection and try again.'
          : error instanceof Error ? error.message : 'Not sent — check your connection and try again.',
      )
      haptic('error')
    } finally {
      setSending(false)
    }
  }

  function startNewChat() {
    if (sending || messages.length === 0) return
    const previous = messages
    setMessages([])
    setChatError(null)
    loadedCount.current = 0
    window.scrollTo({ top: 0, behavior: 'auto' })
    toast({
      title: 'New chat started',
      description: 'Your earlier conversation is still saved.',
      action: {
        label: 'Undo',
        onClick: () => {
          loadedCount.current = previous.length
          setMessages(previous)
        },
      },
    })
  }

  const showFollowUps = messages.length > 0 && !sending && !input.trim() && !tooLong
    && messages[messages.length - 1]?.role === 'assistant'

  return (
    <div className="page-shell page-stack">
      <PageHeader
        title="Coach"
        subtitle="Your data. Your verdict."
        actions={activeTab === 'chat' && messages.length > 0 ? (
          <button type="button" onClick={startNewChat} disabled={sending}
            aria-label="Start a new chat" className="icon-btn icon-btn-solid">
            <SquarePen size={18} aria-hidden />
          </button>
        ) : undefined}
      />

      {/* Tabs */}
      <div className="segmented" role="tablist" aria-label="Coach sections">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`coach-tab-${key}`}
            aria-selected={activeTab === key}
            aria-controls="coach-panel"
            onClick={() => selectTab(key)}
            className="segmented-item min-h-[48px] min-w-0 flex-col gap-1 px-1 text-[11px] md:min-h-[44px] md:flex-row md:gap-2 md:text-[13px]"
          >
            <Icon size={16} aria-hidden className={activeTab === key ? 'text-gold' : undefined} />
            <span className="max-w-full truncate md:hidden">{label.split(' ')[0]}</span>
            <span className="hidden truncate md:inline">{label}</span>
          </button>
        ))}
      </div>

      <div id="coach-panel" role="tabpanel" aria-labelledby={`coach-tab-${activeTab}`} className="min-w-0">

        {/* Today's Pull. Kept mounted (only hidden) so a growth review that is
            being written is not lost by looking at another tab. */}
        <div className={cn('space-y-4 md:space-y-5', activeTab !== 'pull' && 'hidden')}>
          {/* Growth review — improving, lacking, the pattern, three rules, one question */}
          <GrowthReviewCard initial={growthReview} deepModel={deepModel} className="" />

          {latestPull ? (
            <article className="nafs-card-gold p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-gold">
                  <Zap size={16} aria-hidden className="flex-shrink-0" />
                  <span className="truncate">Today&apos;s verdict</span>
                </h2>
                <span className="flex-shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>
                  {timeAgo(latestPull.generated_at)}
                </span>
              </div>
              <div className="selectable max-w-prose text-[15px] leading-relaxed text-foreground">
                <RichText text={latestPull.content_md} />
              </div>
              <div className="-mb-2 mt-2 flex flex-wrap items-center gap-x-2">
                <CopyButton text={latestPull.content_md} className="-ml-2" />
                <button type="button" onClick={() => selectTab('chat')}
                  className="pressable-dim inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-gold">
                  <MessageCircle size={14} aria-hidden /> Ask about this
                </button>
              </div>
            </article>
          ) : (
            <EmptyState
              icon={<Zap size={24} />}
              title="No verdict yet today"
              description="Log your day to get your Today's Pull verdict."
            />
          )}

          {olderPulls.length > 0 && (
            <section>
              <div className="section-row"><h2 className="section-header">Earlier</h2></div>
              <div className="page-grid-2">
                {olderPulls.map((r) => (
                  <article key={r.id} className="nafs-card p-4">
                    <p className="mb-1.5 text-xs text-muted-foreground" suppressHydrationWarning>{timeAgo(r.generated_at)}</p>
                    <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{r.content_md}</p>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Tribunal */}
        {activeTab === 'tribunal' && (
          <div>
            {selectedReport ? (
              <div className="anim-fade">
                <button
                  type="button"
                  onClick={() => setSelectedReport(null)}
                  className="btn btn-ghost -ml-3 mb-2 px-3"
                >
                  <ChevronLeft size={18} aria-hidden /> Back to tribunal archive
                </button>
                <article className="nafs-card p-5">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-gold">
                      <Scale size={16} aria-hidden className="flex-shrink-0" />
                      <span className="truncate">Weekly Tribunal</span>
                    </h2>
                    <span className="flex-shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>{timeAgo(selectedReport.generated_at)}</span>
                  </div>
                  <div className="selectable max-w-prose text-[15px] leading-relaxed text-foreground">
                    <RichText text={selectedReport.content_md} />
                  </div>
                  <CopyButton text={selectedReport.content_md} className="-mb-2 -ml-2 mt-2" />
                </article>
              </div>
            ) : tribunalReports.length === 0 ? (
              <EmptyState
                icon={<Scale size={24} />}
                title="No tribunal yet"
                description="The Weekly Tribunal runs every Sunday at 8 PM."
              />
            ) : (
              <div className="page-grid-2">
                {tribunalReports.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedReport(r)}
                    className="nafs-card nafs-card-interactive w-full p-5 text-left"
                  >
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-gold">
                        <Scale size={16} aria-hidden className="flex-shrink-0" />
                        <span className="truncate">Weekly Tribunal</span>
                      </span>
                      <span className="flex flex-shrink-0 items-center gap-1 text-xs text-muted-foreground" suppressHydrationWarning>
                        {timeAgo(r.generated_at)}
                        <ChevronRight size={14} aria-hidden />
                      </span>
                    </div>
                    <p className="line-clamp-4 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                      {r.content_md.length > 250 ? `${r.content_md.slice(0, 250)}…` : r.content_md}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Ask NAFS — the page scrolls like a message thread; the composer
            stays pinned above the dock, or above the keyboard while typing. */}
        {activeTab === 'chat' && (
          <div className="mx-auto flex w-full max-w-2xl flex-col" style={{ minHeight: CHAT_MIN_HEIGHT }}>
            <div
              role="log"
              aria-live="polite"
              aria-label="Conversation with the coach"
              className={cn('flex flex-1 flex-col gap-3 pb-4', messages.length === 0 && 'justify-center')}
            >
              {messages.length === 0 && !sending && (
                <div className="anim-fade py-2 text-center">
                  <div className="icon-tile icon-tile-gold mx-auto h-14 w-14 rounded-2xl" aria-hidden>
                    <Sparkles size={24} />
                  </div>
                  <h2 className="mt-3 text-lg font-semibold text-foreground">Ask your coach anything</h2>
                  <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">
                    It answers from your real habits, tasks, health and goals — not generic advice.
                  </p>
                  <div className="mt-5 grid grid-cols-1 gap-2 text-left md:grid-cols-2">
                    {STARTERS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => sendMessage(q)}
                        className="pressable flex min-h-[52px] w-full items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-2.5 text-left text-[15px] leading-snug text-foreground active:bg-white/10"
                      >
                        <span className="min-w-0">{q}</span>
                        <ChevronRight size={16} aria-hidden className="flex-shrink-0 text-muted-foreground" />
                      </button>
                    ))}
                  </div>
                  {/* Slipped into something? That is a plan, not a chat. */}
                  <button
                    type="button"
                    onClick={() => openQuickAdd({ mode: 'plan', planMode: 'overcome' })}
                    className="pressable-dim mx-auto mt-3 inline-flex min-h-[44px] items-center gap-2 px-3 text-[13px] font-semibold text-gold"
                  >
                    <LifeBuoy size={15} aria-hidden className="flex-shrink-0" />
                    I&apos;ve slipped into something — plan a way out
                  </button>
                </div>
              )}

              {messages.map((m, i) => (
                <div key={i} className="scroll-mt-[calc(var(--safe-top)+1rem)]"
                  ref={i === messages.length - 1 ? lastBubbleRef : undefined}>
                  <ChatBubble message={m} avatar animate={i >= loadedCount.current} />
                </div>
              ))}

              {sending && <TypingIndicator avatar />}

              {/* Turn what was just discussed into tasks and habits, in place */}
              {messages.length > 0 && (
                <div className="pt-2">
                  <ChatPlanButton messages={messages} />
                </div>
              )}
            </div>

            {/* Composer */}
            <div
              className="sticky z-20 -mx-4 border-t border-white/[0.08] bg-background px-4 pb-2 pt-2.5 md:mx-0 md:rounded-[28px] md:border md:p-2"
              style={{ bottom: COMPOSER_BOTTOM }}
            >
              {farFromLatest && messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => scrollToLatest(true)}
                  aria-label="Scroll to the latest message"
                  className="anim-pop absolute -top-14 right-4 flex h-11 w-11 items-center justify-center rounded-full border border-white/[0.14] bg-[hsl(var(--popover))] text-foreground shadow-[0_8px_22px_rgba(0,0,0,0.45)] transition-transform duration-150 active:scale-90 md:right-2"
                >
                  <ChevronDown size={20} aria-hidden />
                </button>
              )}

              {chatError && (
                <div role="alert" className="notice notice-error mb-2 items-center py-1.5 pr-1">
                  <span className="min-w-0 flex-1">{chatError}</span>
                  <button type="button" onClick={() => setChatError(null)} aria-label="Dismiss"
                    className="icon-btn -my-1 text-red-200">
                    <X size={16} aria-hidden />
                  </button>
                </div>
              )}

              {tooLong && (
                <div className="notice notice-gold mb-2 flex-col" role="status">
                  <p>This conversation has reached its length limit. Start a new chat to keep going — this one stays saved.</p>
                  <button type="button" onClick={startNewChat} className="btn btn-sm btn-secondary">
                    <SquarePen size={14} aria-hidden /> New chat
                  </button>
                </div>
              )}

              {showFollowUps && (
                <div className="scroll-x -mx-4 mb-2 px-4 md:mx-0 md:px-1" aria-label="Suggested follow-ups">
                  {FOLLOW_UPS.map((q) => (
                    <button key={q} type="button" onClick={() => sendMessage(q)} className="chip min-h-[40px]">
                      {q}
                    </button>
                  ))}
                </div>
              )}

              <ChatComposer
                value={input}
                onChange={setInput}
                onSend={() => sendMessage()}
                busy={sending}
                disabled={tooLong}
                inputRef={inputRef}
                placeholder="Ask about your data…"
                label="Ask the coach about your data"
              />
            </div>
          </div>
        )}

        {/* Future Self Letters */}
        {activeTab === 'letters' && (
          letters.length === 0 ? (
            <EmptyState
              icon={<Mail size={24} />}
              title="No letters yet"
              description="Write a letter to your future self during onboarding."
            />
          ) : (
            <div className="page-grid-2 items-start">
              {letters.map((letter) => (
                <article key={letter.id} className="nafs-card space-y-4 p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-gold">
                      <Mail size={16} aria-hidden className="flex-shrink-0" />
                      <span className="truncate">Letter from the past</span>
                    </h2>
                    <p className="flex-shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>{timeAgo(letter.written_at)}</p>
                  </div>
                  <p className="selectable whitespace-pre-wrap text-[15px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
                    {letter.content}
                  </p>
                  {letter.ai_reply_text && (
                    <div className="surface-inset p-4">
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gold">
                        <Sparkles size={13} aria-hidden className="flex-shrink-0" />
                        NAFS reply — based on your current data
                      </p>
                      <p className="selectable text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                        {letter.ai_reply_text}
                      </p>
                    </div>
                  )}
                  {!letter.delivered_at && (
                    <p className="text-xs tabular-nums text-muted-foreground">
                      Delivers on {letter.target_deliver_date}
                    </p>
                  )}
                </article>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  )
}
