// Instant route-transition skeleton for every (app) page.
// Renders the moment a tab is tapped, while the server fetches data.
// Mirrors the shared page shell so nothing jumps when the real page lands.
export default function AppLoading() {
  return (
    <div className="page-shell page-stack" role="status" aria-busy="true" aria-label="Loading">
      {/* Header row */}
      <div className="page-header">
        <div className="space-y-2">
          <div className="skeleton h-6 w-40" />
          <div className="skeleton h-3 w-28 opacity-70" />
        </div>
        <div className="skeleton skeleton-circle h-11 w-11" />
      </div>

      {/* Hero card */}
      <div className="nafs-card flex items-center gap-5 p-5">
        <div className="skeleton skeleton-circle h-24 w-24 flex-shrink-0" />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="skeleton h-4 w-2/3" />
          <div className="skeleton h-3 w-full opacity-70" />
          <div className="skeleton h-3 w-1/2 opacity-70" />
        </div>
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="stat-tile">
            <div className="skeleton h-5 w-10" />
            <div className="skeleton h-2.5 w-14 opacity-70" />
          </div>
        ))}
      </div>

      {/* Content cards */}
      <div className="page-grid-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="nafs-card space-y-3 p-4">
            <div className="flex items-center gap-3">
              <div className="skeleton h-10 w-10 flex-shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="skeleton h-4 w-1/2" />
                <div className="skeleton h-3 w-3/4 opacity-70" />
              </div>
            </div>
            <div className="skeleton h-3 w-full opacity-60" />
            <div className="skeleton h-3 w-2/3 opacity-60" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading</span>
    </div>
  )
}
