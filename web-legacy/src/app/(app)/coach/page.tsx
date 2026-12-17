import { createClient } from '@/lib/supabase/server'
import { requireUser } from '@/lib/supabase/require-user'
import CoachClient, { type CoachTab } from './CoachClient'
import { deepProvider } from '@/lib/ai'

const TAB_KEYS: readonly CoachTab[] = ['pull', 'tribunal', 'chat', 'letters']

export default async function CoachPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>
}) {
  // /coach?tab=chat opens straight onto the conversation.
  const { tab } = await searchParams
  const initialTab = TAB_KEYS.find((k) => k === tab) ?? 'pull'

  const supabase = await createClient()
  const user = await requireUser(supabase)

  // Four independent reads, run together rather than one after another.
  const [
    // The latest growth review on its own, so it is found however many
    // verdicts have been generated since.
    { data: growth },
    { data: reports },
    { data: letters },
    { data: conversations },
  ] = await Promise.all([
    supabase
      .from('ai_reports')
      .select('id, content_md, generated_at, model_used')
      .eq('user_id', user.id)
      .eq('type', 'growth')
      .order('generated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('ai_reports')
      .select('*')
      .eq('user_id', user.id)
      .order('generated_at', { ascending: false })
      .limit(10),
    supabase
      .from('future_self_letters')
      .select('*')
      .eq('user_id', user.id)
      .order('written_at', { ascending: false }),
    supabase
      .from('ai_conversations')
      .select('*')
      .eq('user_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(1)
      .single(),
  ])

  return (
    <CoachClient
      userId={user.id}
      reports={reports ?? []}
      letters={letters ?? []}
      lastConversation={conversations}
      growthReview={growth ?? null}
      deepModel={deepProvider()}
      initialTab={initialTab}
    />
  )
}
