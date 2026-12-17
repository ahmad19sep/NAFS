import BottomNav from '@/components/BottomNav'
import CoachBubble from '@/components/CoachBubble'
import PushNotificationSetup from '@/components/PushNotificationSetup'
import PullToRefresh from '@/components/ui/PullToRefresh'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    // lg+: BottomNav becomes a 15rem left sidebar, so content is offset by it.
    <div className="min-h-app flex flex-col lg:pl-60">
      <PushNotificationSetup />
      {/* Keeps scrolled content out from under the clock / Dynamic Island. */}
      <div className="statusbar-scrim lg:hidden" aria-hidden />
      {/* Pull down at the top of any page to re-fetch it (see useOnRefresh). */}
      <PullToRefresh />
      {/* The document scrolls (not <main>), so position:sticky headers and
          iOS momentum / status-bar tap-to-top work. */}
      <main id="main" className="page-container min-w-0 flex-1">
        {children}
      </main>
      {/* Reachable from every page; hides itself on /coach. */}
      <CoachBubble />
      <BottomNav />
    </div>
  )
}
