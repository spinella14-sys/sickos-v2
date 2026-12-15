import { useState, useEffect } from 'react'
import { TEAMS, LOGOS } from '../data/league'
import './DraftOrderPage.css'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api'
const SEASON   = 2027

function TeamCell({ abbrev, muted }) {
  const team = TEAMS.find(t => t.abbrev === abbrev)
  return (
    <span className={`do-team ${muted ? 'do-team--muted' : ''}`}>
      {LOGOS[abbrev]
        ? <img className="do-logo" src={LOGOS[abbrev]} alt="" loading="lazy" />
        : <span className="do-logo do-logo--ph" />}
      <span className="do-tname">{team?.name || abbrev}</span>
    </span>
  )
}

export default function DraftOrderPage() {
  const [data,    setData]    = useState(null)
  const [loading, setLoading] = useState(true)
  const [err,     setErr]     = useState(null)

  useEffect(() => {
    fetch(`${API_BASE}/draft-picks/order?season=${SEASON}`)
      .then(async r => {
        const d = await r.json().catch(() => null)
        if (!r.ok) throw new Error(d?.error || `HTTP ${r.status}`)
        return d
      })
      .then(d => { setData(d); setLoading(false) })
      .catch(e => { setErr(e.message); setLoading(false) })
  }, [])

  if (loading) return <div className="do-wrap"><div className="do-note">Loading draft order…</div></div>
  if (err)     return <div className="do-wrap"><div className="do-note do-note--err">{err}</div></div>

  const rounds = [...new Set(data.picks.map(p => p.round))].sort((a, b) => a - b)

  return (
    <div className="do-wrap">
      <h1 className="do-title">{data.season} Draft Order</h1>
      <p className="do-sub">
        Set by the {data.basis_season} finish. Slots belong to the team that earned
        them — a traded pick keeps its position and changes hands.
      </p>

      {!data.order_final && (
        <div className="do-banner">
          Picks 1–{data.picks.filter(p => p.round === rounds[0] && !p.pending).length} are
          final. The last {data.teams_pending.length} are provisional until the championship —
          playoff teams are ordered by when they are eliminated, champion last.
        </div>
      )}

      {rounds.map(round => (
        <section key={round} className="do-round">
          <h2 className="do-round-h">Round {round}</h2>
          <table className="do-table">
            <thead>
              <tr><th className="do-num">#</th><th>Pick belongs to</th><th>Held by</th></tr>
            </thead>
            <tbody>
              {data.picks.filter(p => p.round === round).map(p => (
                <tr key={p.overall} className={p.pending ? 'do-row--pending' : ''}>
                  <td className="do-num">
                    {p.pick_in_round}
                    <em className="do-overall">{p.overall}</em>
                  </td>
                  <td><TeamCell abbrev={p.original_team} muted={p.traded} /></td>
                  <td>
                    {p.traded
                      ? <TeamCell abbrev={p.current_owner} />
                      : <span className="do-own">—</span>}
                    {p.pending   && <span className="do-tag do-tag--pending">TBD</span>}
                    {p.is_used   && <span className="do-tag">used</span>}
                    {p.missing_row && <span className="do-tag do-tag--warn">no pick row</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  )
}
