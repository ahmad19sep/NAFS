'use client'

import { useState, useRef, useEffect, useMemo } from 'react'
import { Send, Zap, Mail, Scale, Trash2, MessageCircle, Sparkles, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import EmptyState from '@/components/ui/EmptyState'
import { timeAgo } from '@/lib/utils'
import RichText from '@/components/RichText'
import GrowthReviewCard, { type GrowthReview } from '@/components/GrowthReviewCard'
import ChatPlanButton from '@/components/ChatPlanButton'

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

interface Message {
  role: 'user' | 'assistant'
  content: string
}

interface Props {
  userId: string
  reports: Report[]
  letters: Letter[]
  lastConversation: any
  /** The latest growth review, if one has been written. */
  growthReview: GrowthReview | null
  /** Which model the review runs on right now. */
  deepModel: 'gemini' | 'anthropic' | 'cloudflare'
}

type TabKey = 'pull' | 'tribunal' | 'chat' | 'letters'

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

export default function CoachClient({ userId, reports, letters, lastConversation, growthReview, deepModel }: Props) {
  const [activeTab, setActiveTab] = useState<TabKey>('pull')
  const [messages, setMessages] = useState<Message[]>(
    lastConversation?.messages ?? []
  )
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  const [selectedReport, setSelectedReport] = useState<Report | null>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Keep the newest message (and the composer) in view, also when the chat
  // tab is opened onto an existing conversation.
  useEffect(() => {
    if (activeTab !== 'chat' || messages.length === 0) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    chatEndRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'end' })
  }, [messages, sending, activeTab])

  const pullReports = useMemo(() => reports.filter((r) => r.type === 'pull'), [reports])
  const tribunalReports = useMemo(() => reports.filter((r) => r.type === 'tribunal'), [reports])
  const latestPull = pullReports[0]
  const olderPulls = pullReports.slice(1, 6)

  async function sendMessage() {
    if (!input.trim() || sending) return
    const userMessage = input.trim()
    const newMessages: Message[] = [...messages, { role: 'user', content: userMessage }]
    setInput('')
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
    } catch (error: unknown) {
      setMessages(messages)
      setInput(userMessage)
      setChatError(error instanceof Error ? error.message : 'Check your connection and retry.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="page-shell page-stack">
      <PageHeader title="AI Coach" subtitle="Your data. Your verdict." />

      {/* Growth review — improving, lacking, the pattern, three rules, one question */}
      <GrowthReviewCard initial={growthReview} deepModel={deepModel} />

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
            onClick={() => setActiveTab(key)}
            className="segmented-item min-h-[48px] min-w-0 flex-col gap-1 px-1 text-[11px] md:min-h-[44px] md:flex-row md:gap-2 md:text-[13px]"
          >
            <Icon size={16} aria-hidden className={activeTab === key ? 'text-gold' : undefined} />
            <span className="max-w-full truncate md:hidden">{label.split(' ')[0]}</span>
            <span className="hidden truncate md:inline">{label}</span>
          </button>
        ))}
      </div>

      <div id="coach-panel" role="tabpanel" aria-labelledby={`coach-tab-${activeTab}`} className="min-w-0">

        {/* Today's Pull */}
        {activeTab === 'pull' && (
          <div className="space-y-4 md:space-y-5">
            {latestPull ? (
              <article className="nafs-card-gold p-5">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-gold">
                    <Zap size={16} aria-hidden className="flex-shrink-0" />
                    <span className="truncate">Today&apos;s verdict</span>
                  </h2>
                  <span className="flex-shrink-0 text-xs text-muted-foreground">{timeAgo(latestPull.generated_at)}</span>
                </div>
                <div className="max-w-prose whitespace-pre-wrap text-[15px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
                  {latestPull.content_md}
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
                      <p className="mb-1.5 text-xs text-muted-foreground">{timeAgo(r.generated_at)}</p>
                      <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{r.content_md}</p>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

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
                    <span className="flex-shrink-0 text-xs text-muted-foreground">{timeAgo(selectedReport.generated_at)}</span>
                  </div>
                  <div className="max-w-prose whitespace-pre-wrap text-[15px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
                    {selectedReport.content_md}
                  </div>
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
                      <span className="flex flex-shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        {timeAgo(r.generated_at)}
                        <ChevronRight size={14} aria-hidden />
                      </span>
                    </div>
                    <p className="line-clamp-4 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                      {r.content_md.slice(0, 250)}…
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Ask NAFS Chat — the page scrolls; the composer stays pinned
            just above the dock. */}
        {activeTab === 'chat' && (
          <div className="mx-auto flex w-full max-w-2xl flex-col">
            <div className="space-y-3 pb-3" role="log" aria-live="polite">
              {messages.length === 0 && (
                <div className="py-4 text-center">
                  <div className="icon-tile icon-tile-gold mx-auto h-14 w-14 rounded-2xl" aria-hidden>
                    <Sparkles size={24} />
                  </div>
                  <p className="mt-3 text-base font-semibold text-foreground">Ask your coach anything</p>
                  <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">
                    It answers from your real habits, tasks, health and goals — not generic advice.
                  </p>
                  <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
                    {STARTERS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => { setInput(q); inputRef.current?.focus() }}
                        className="pressable flex min-h-[48px] w-full items-center rounded-xl border border-white/10 bg-white/5
                                   px-4 py-2.5 text-left text-sm leading-snug text-foreground active:bg-white/10"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.length > 0 && (
                <div className="flex justify-end">
                  <button type="button" disabled={sending} onClick={() => { setMessages([]); setChatError(null) }}
                    className="btn btn-ghost btn-sm -mr-2 active:text-red-300">
                    <Trash2 size={14} aria-hidden /> Clear chat
                  </button>
                </div>
              )}

              {messages.map((m, i) => (
                <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]
                    ${m.role === 'user'
                      ? 'whitespace-pre-wrap rounded-br-md bg-primary text-white'
                      : 'rounded-bl-md border border-white/10 bg-white/[0.07] text-foreground'}`}>
                    {m.role === 'assistant' ? <RichText text={m.content} /> : m.content}
                  </div>
                </div>
              ))}

              {sending && (
                <div className="flex justify-start" role="status" aria-label="The coach is replying">
                  <div className="flex items-center gap-1 rounded-2xl rounded-bl-md border border-white/10 bg-white/[0.07] px-4 py-4">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground"
                        style={{ animationDelay: `${i * 160}ms` }} />
                    ))}
                  </div>
                </div>
              )}

              {/* Turn what was just discussed into tasks and habits, in place */}
              {messages.length > 0 && (
                <div className="pt-1">
                  <ChatPlanButton messages={messages} />
                </div>
              )}
            </div>

            {/* Composer: solid, pinned above the dock while the page scrolls */}
            <div className="bottom-dock sticky z-20 -mx-4 border-t border-white/[0.08] bg-background px-4 pb-2 pt-3 md:-mx-0 md:rounded-2xl md:border md:px-3 md:pb-3">
              {chatError && (
                <div role="alert" className="notice notice-gold mb-2 text-amber-200">{chatError}</div>
              )}
              <div className="flex gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  disabled={sending}
                  maxLength={4000}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) sendMessage() }}
                  placeholder="Ask about your data…"
                  aria-label="Ask about your data"
                  enterKeyHint="send"
                  autoComplete="off"
                  className="log-input min-w-0 flex-1"
                />
                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={!input.trim() || sending}
                  aria-label="Send"
                  className="btn btn-gold h-12 w-12 flex-shrink-0 px-0"
                >
                  {sending ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Send size={18} aria-hidden />}
                </button>
              </div>
            </div>
            {/* The scroll margin matches the page's dock clearance, so scrolling
                here leaves the composer in its natural place instead of
                letting it ride up over the newest message. */}
            <div
              ref={chatEndRef}
              aria-hidden
              style={{ scrollMarginBottom: 'calc(var(--safe-bottom) + var(--dock-space) + 1.5rem)' }}
            />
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
                    <p className="flex-shrink-0 text-xs text-muted-foreground">{timeAgo(letter.written_at)}</p>
                  </div>
                  <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-foreground [overflow-wrap:anywhere]">
                    {letter.content}
                  </p>
                  {letter.ai_reply_text && (
                    <div className="surface-inset p-4">
                      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gold">
                        <Sparkles size={13} aria-hidden className="flex-shrink-0" />
                        NAFS reply — based on your current data
                      </p>
                      <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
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
