// Route skeleton for Challenges: header, progress card, challenge cards.
export default function ChallengesLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading challenges">
      <div className="page-header">
        <div className="space-y-2">
          <div className="skeleton h-7 w-36" />
          <div className="skeleton h-3 w-44 opacity-70" />
        </div>
        <div className="skeleton h-11 w-20 rounded-xl" />
      </div>

      <div className="nafs-card space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="skeleton h-4 w-44" />
            <div className="skeleton h-3 w-36 opacity-70" />
          </div>
          <div className="skeleton h-7 w-12" />
        </div>
        <div className="skeleton h-1.5 w-full" />
      </div>

      <div className="page-grid-2">
        {[0, 1].map((i) => (
          <div key={i} className="nafs-card space-y-4 p-4 sm:p-5">
            <div className="flex items-start gap-3">
              <div className="skeleton h-11 w-11 flex-shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="skeleton h-4 w-16 rounded-full opacity-70" />
                <div className="skeleton h-4 w-2/3" />
              </div>
            </div>
            <div className="skeleton h-3 w-full opacity-70" />
            <div className="skeleton h-11 w-full rounded-xl opacity-70" />
            <div className="skeleton h-2 w-full" />
            <div className="grid grid-cols-[2fr_1fr] gap-2.5">
              <div className="skeleton h-12 rounded-xl" />
              <div className="skeleton h-12 rounded-xl" />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
