// Skeleton for /insights. Mirrors the real layout (lens chips, week card and
// tiles, calendar, two columns) so nothing jumps when the data lands.
export default function InsightsLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading insights">
      <div className="page-header">
        <div className="space-y-2">
          <div className="skeleton h-7 w-32" />
          <div className="skeleton h-3 w-44 opacity-70" />
        </div>
        <div className="skeleton h-11 w-24 rounded-xl" />
      </div>

      <div className="flex gap-2 overflow-hidden">
        {['w-24', 'w-24', 'w-20', 'w-24'].map((w, i) => (
          <div key={i} className={`skeleton h-11 flex-shrink-0 rounded-full ${w}`} />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-5">
        <div className="nafs-card space-y-5 p-4 md:p-5 lg:col-span-3">
          <div className="flex items-center gap-4">
            <div className="skeleton skeleton-circle h-[84px] w-[84px] flex-shrink-0" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="skeleton h-4 w-28" />
              <div className="skeleton h-3 w-full opacity-70" />
              <div className="skeleton h-3 w-1/2 opacity-70" />
            </div>
          </div>
          <div className="skeleton h-20 w-full opacity-60" />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:col-span-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="stat-tile">
              <div className="skeleton h-5 w-12" />
              <div className="skeleton h-2.5 w-20 opacity-70" />
            </div>
          ))}
        </div>
      </div>

      <div className="nafs-card space-y-4 p-4 md:p-5">
        <div className="skeleton h-4 w-40" />
        <div className="skeleton h-[136px] w-full opacity-60 md:h-[150px]" />
        <div className="skeleton h-3 w-48 opacity-70" />
        <div className="space-y-2 border-t border-white/[0.08] pt-4">
          <div className="skeleton h-3 w-28 opacity-70" />
          <div className="skeleton h-7 w-20" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-2">
        <div className="nafs-card space-y-4 p-4 md:p-5">
          <div className="skeleton h-4 w-28" />
          <div className="skeleton h-24 w-full opacity-60" />
        </div>
        <div className="nafs-card list-group">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex min-h-[56px] items-center gap-3 px-4 py-3">
              <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="skeleton h-3.5 w-1/2" />
                <div className="skeleton h-3 w-3/4 opacity-70" />
              </div>
              <div className="skeleton h-4 w-10" />
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
