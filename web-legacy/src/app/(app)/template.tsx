// Re-mounted on every navigation between (app) routes, which replays the
// enter animation. Opacity only — see .route-enter in globals.css: a transform
// on this wrapper would become the containing block of every position:fixed
// element inside a page (floating buttons, legacy inline overlays).
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return <div className="route-enter">{children}</div>
}
