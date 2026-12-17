// Route skeleton for Goals: header, progress card, type chips, goal cards.
export default function GoalsLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading goals">
      <div className="page-header">
        <div className="space-y-2">
          <div className="skeleton h-7 w-24" />
          <div className="skeleton h-3 w-36 opacity-70" />
        </div>
        <div className="skeleton h-11 w-20 rounded-xl" />
      </div>

      <div className="nafs-card space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="skeleton h-4 w-32" />
            <div className="skeleton h-3 w-40 opacity-70" />
          </div>
          <div className="skeleton h-7 w-12" />
        </div>
        <div className="skeleton h-1.5 w-full" />
      </div>

      <div className="flex gap-2 overflow-hidden">
        {[16, 24, 24, 28, 24].map((w, i) => (
          <div key={i} className="skeleton h-10 flex-shrink-0 rounded-full" style={{ width: `${w * 4}px` }} />
        ))}
      </div>

      <div className="page-grid-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="nafs-card space-y-3 p-4">
            <div className="flex items-start gap-3">
              <div className="skeleton h-9 w-9 flex-shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="skeleton h-4 w-20 rounded-full opacity-70" />
                <div className="skeleton h-4 w-3/4" />
                <div className="skeleton h-3 w-1/2 opacity-70" />
              </div>
              <div className="skeleton h-5 w-10" />
            </div>
            <div className="skeleton h-2 w-full" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
