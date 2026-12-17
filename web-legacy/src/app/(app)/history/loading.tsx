// Skeleton for /history: tabs, four tiles, the chart and the feature list.
export default function HistoryLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading history">
      <div className="page-header">
        <div className="space-y-2">
          <div className="skeleton h-7 w-28" />
          <div className="skeleton h-3 w-44 opacity-70" />
        </div>
        <div className="skeleton h-11 w-24 rounded-xl" />
      </div>

      <div className="flex gap-2 overflow-hidden">
        {['w-24', 'w-24', 'w-20', 'w-28', 'w-24'].map((w, i) => (
          <div key={i} className={`skeleton h-11 flex-shrink-0 rounded-full ${w}`} />
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="stat-tile">
            <div className="skeleton h-5 w-12" />
            <div className="skeleton h-2.5 w-16 opacity-70" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-5">
        <div className="nafs-card space-y-3 p-4 md:p-5 lg:col-span-3">
          <div className="skeleton h-3 w-40" />
          <div className="skeleton h-32 w-full opacity-60 md:h-40" />
          <div className="flex justify-between">
            <div className="skeleton h-2.5 w-16 opacity-70" />
            <div className="skeleton h-2.5 w-10 opacity-70" />
          </div>
        </div>
        <div className="nafs-card list-group lg:col-span-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex min-h-[56px] items-center gap-3 px-4 py-3">
              <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="skeleton h-3.5 w-1/3" />
                <div className="skeleton h-3 w-2/3 opacity-70" />
              </div>
              <div className="skeleton h-7 w-20 opacity-60" />
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
