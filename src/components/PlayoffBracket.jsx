import { useState, useEffect } from 'react'
import { TEAMS, LOGOS } from '../data/league'
import './PlayoffBracket.css'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api'

// Six teams, three rounds: seeds 1 and 2 bye into the semifinals, 3v6 and 4v5
// play the wildcard round. Rounds that do not exist yet are drawn as empty
// slots rather than hidden, so the shape of the bracket reads from the moment
// it is seeded -- and the two byes are seated in the semifinal column from
// day one, the way the CFP graphic seats its top four.
function TeamRow({ abbrev, seed, score, isWinner, dim }) {
  if (!abbrev) return <div className="pb-row pb-row--tbd"><span>TBD</span></div>
  const team = TEAMS.find(t => t.abbrev === abbrev)
  return (
    <div className={`pb-row ${isWinner ? 'pb-row--win' : ''} ${dim ? 'pb-row--dim' : ''}`}>
      <span className="pb-seed">{seed ?? ''}</span>
      {LOGOS[abbrev]
        ? <img className="pb-logo" src={LOGOS[abbrev]} alt="" loading="lazy" />
        : <span className="pb-logo pb-logo--ph" />}
      <span className="pb-name">{team?.name || abbrev}</span>
      <span className="pb-score">{score == null ? '' : score.toFixed(2)}</span>
    </div>
  )
}

function GameBox({ game, seedOf, label, byeTeam }) {
  if (!game) {
    return (
      <div className="pb-game pb-game--empty">
        <span className="pb-game-label">{label}</span>
        <TeamRow abbrev={byeTeam} seed={seedOf[byeTeam]} />
        <TeamRow />
      </div>
    )
  }
  const hs = parseFloat(game.home_score || 0)
  const as = parseFloat(game.away_score || 0)
  const isFinal = game.status === 'final'
  const isLive  = game.status === 'in_progress' || game.status === 'live'
  const played  = isFinal || hs > 0 || as > 0
  const state   = isFinal ? 'FINAL' : isLive ? 'LIVE' : null

  return (
    <div className={`pb-game ${isFinal ? 'pb-game--final' : ''} ${isLive ? 'pb-game--live' : ''}`}>
      <span className="pb-game-label">
        {label}{state && <em className="pb-state">{state}</em>}
      </span>
      <TeamRow abbrev={game.home_team} seed={seedOf[game.home_team]}
               score={played ? hs : null}
               isWinner={isFinal && hs > as} dim={isFinal && hs < as} />
      <TeamRow abbrev={game.away_team} seed={seedOf[game.away_team]}
               score={played ? as : null}
               isWinner={isFinal && as > hs} dim={isFinal && as < hs} />
    </div>
  )
}

export default function PlayoffBracket({ season }) {
  const [games,  setGames]  = useState([])
  const [seedOf, setSeedOf] = useState({})

  useEffect(() => {
    fetch(`${API_BASE}/matchups?season=${season}&sort=asc`)
      .then(r => r.ok ? r.json() : [])
      .then(d => setGames((Array.isArray(d) ? d : []).filter(m => m.week >= 15)))
      .catch(() => {})

    // Seeds come from the standings order, which is rankTeams output -- the
    // same function the seeding endpoint uses. Reading them off the notes
    // strings would be a second source of truth that could disagree with it.
    fetch(`${API_BASE}/standings?season=${season}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const rows = Array.isArray(d) ? d : (d?.standings || d?.teams || [])
        const m = {}
        rows.slice(0, 6).forEach((t, i) => {
          const ab = t.team_abbrev || t.abbrev || t.team
          if (ab) m[ab] = i + 1
        })
        setSeedOf(m)
      })
      .catch(() => {})
  }, [season])

  const seedNum = ab => seedOf[ab] ?? 99
  const wc = games.filter(g => g.week === 15)
                  .sort((a, b) => seedNum(a.home_team) - seedNum(b.home_team))
  const sf = games.filter(g => g.week === 16)
                  .sort((a, b) => seedNum(a.home_team) - seedNum(b.home_team))
  const ch = games.find(g => g.week === 17)

  const byeFor = n => Object.keys(seedOf).find(a => seedOf[a] === n)

  if (!games.length && !Object.keys(seedOf).length) return null

  return (
    <div className="pb">
      <div className="pb-col">
        <span className="pb-round">Wildcard</span>
        <GameBox game={wc[0]} seedOf={seedOf} label="3 vs 6" />
        <GameBox game={wc[1]} seedOf={seedOf} label="4 vs 5" />
      </div>

      <div className="pb-col pb-col--sf">
        <span className="pb-round">Semifinals</span>
        <GameBox game={sf[0]} seedOf={seedOf} label="1 seed" byeTeam={byeFor(1)} />
        <GameBox game={sf[1]} seedOf={seedOf} label="2 seed" byeTeam={byeFor(2)} />
      </div>

      <div className="pb-col pb-col--ch">
        <span className="pb-round">Championship</span>
        <GameBox game={ch} seedOf={seedOf} label="Title" />
      </div>
    </div>
  )
}
