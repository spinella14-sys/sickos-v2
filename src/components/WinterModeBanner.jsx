import { useAuth } from '../context/AuthContext'
import './WinterModeBanner.css'

// Shown on every page while the signed-in manager's team is frozen. Admins
// see it too, with a note that their own calls still go through -- they are
// the one actor the server lets past the guard.
export default function WinterModeBanner() {
  const { winterMode, isAdmin, teamAbbrev } = useAuth()
  if (!winterMode?.frozen) return null

  return (
    <div className="wm-banner" role="status">
      <span className="wm-tag">Winter Mode</span>
      <span className="wm-text">
        {teamAbbrev}'s {winterMode.season} season is over. Rosters are locked until
        July 15 — no adds, drops, bids, trades or lineup changes.
        {isAdmin && <em className="wm-admin"> Admin actions still go through.</em>}
      </span>
    </div>
  )
}
