import { useState, useEffect, useMemo, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import PlayerLink from '../components/PlayerCard/PlayerLink'
import DefenseRankBadge, { OppRankCell } from '../components/DefenseRankBadge'
import NewsCard from '../components/NewsCard'
import { headshotUrl } from '../hooks/useSleeper'
import { normalizeTeamAbbrev } from '../utils/defenseRankUtils'
import './FreeAgentsPage.css'
import '../components/DefenseRankBadge.css'
import '../components/NewsCard.css'

const API_BASE       = import.meta.env.VITE_API_URL || 'http://localhost:3001/api'
const CURRENT_SEASON = new Date().getFullYear()

const POSITIONS = ['All', 'QB', 'RB', 'WR', 'TE']
const POS_COLOR = { QB: '#e8822a', RB: '#3dba6e', WR: '#3a9fd4', TE: '#d4a843' }

const NFL_TEAMS = [
  'All','ARI','ATL','BAL','BUF','CAR','CHI','CIN','CLE',
  'DAL','DEN','DET','GB','HOU','IND','JAX','KC','LA',
  'LAC','LV','MIA','MIN','NE','NO','NYG','NYJ','PHI',
  'PIT','SEA','SF','TB','TEN','WAS','FA'
]

const INJ_COLOR = { Q:'#d4a843', D:'#d94f4f', O:'#d94f4f', IR:'#d94f4f', PUP:'#d94f4f' }

function fmt1(n) {
  if (n == null || n === 0) return '—'
  return Number(n).toFixed(1)
}

export default function FreeAgentsPage() {
  // NFL schedule + defense rankings (real-world NFL schedule, not fantasy matchups)
  const [opponents,   setOpponents]   = useState({})   // { TEAM: { opponent, is_home } }
  const [defRankings, setDefRankings] = useState(null) // { QB:{TEAM:{rank,ppg,total_teams}}, ... }
  const [schedWeek,   setSchedWeek]   = useState(null)
  const [schedSeason, setSchedSeason] = useState(null)
  const [transNewsIds, setTransNewsIds] = useState(new Set())
  const [newsModal,    setNewsModal]    = useState(null) // { sleeperId, name, tab }

  useEffect(() => {
    fetch(`${API_BASE}/news/transactions-active?days=14`)
      .then(r => r.ok ? r.json() : [])
      .then(ids => setTransNewsIds(new Set(ids)))
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetch(`${API_BASE}/schedule/current-week`)
      .then(r => r.json())
      .then(({ season, week }) => {
        setSchedSeason(season)
        setSchedWeek(week)
        fetch(`${API_BASE}/schedule/opponents?season=${season}&week=${week}`)
          .then(r => r.ok ? r.json() : {})
          .then(setOpponents)
          .catch(() => {})
        fetch(`${API_BASE}/schedule/defense-rankings?season=${season}`)
          .then(r => r.ok ? r.json() : null)
          .then(d => setDefRankings(d?.rankings || null))
          .catch(() => {})
      })
      .catch(() => {})
  }, [])

  const { manager, winterMode } = useAuth()
  const [myBids, setMyBids] = useState([])
  const [bidsBusy, setBidsBusy] = useState(false)
  const myTeam = manager?.team_abbrev

  const loadMyBids = useCallback(() => {
    if (!myTeam) return
    fetch(`${API_BASE}/bids?team=${myTeam}&status=pending`)
      .then(r => r.ok ? r.json() : [])
      .then(d => setMyBids(Array.isArray(d) ? d : (d.bids || [])))
      .catch(() => {})
  }, [myTeam])

  useEffect(() => { loadMyBids() }, [loadMyBids])

  async function withdrawBid(id, name) {
    if (!window.confirm(`Withdraw your bid on ${name}?`)) return
    setBidsBusy(true)
    try {
      const r = await fetch(`${API_BASE}/bids/${id}`, {
        method: 'DELETE',
        headers: { 'x-team-abbrev': myTeam },
      })
      if (!r.ok) throw new Error('Withdraw failed')
      loadMyBids()
    } catch (e) {
      window.alert(e.message)
    } finally {
      setBidsBusy(false)
    }
  }

  const [allPlayers,   setAllPlayers]   = useState([])
  const [statsMap,     setStatsMap]     = useState({})

  const [rosteredIds,  setRosteredIds]  = useState(new Set())
  const [rfaMap,       setRfaMap]       = useState({})   // { sleeper_id: incumbent_team }
  const [rfaFilter,    setRfaFilter]    = useState('all') // 'all' | 'rfa' | 'my-rfa'
  const [watchlist,    setWatchlist]    = useState(new Set())
  const [wlBusy,       setWlBusy]       = useState({})
  const [loading,      setLoading]      = useState(true)
  const [search,       setSearch]       = useState('')
  const [pos,          setPos]          = useState('All')
  const [nflTeam,      setNflTeam]      = useState('All')
  const [showRostered, setShowRostered] = useState(false)
  const [sortKey,      setSortKey]      = useState('pts_pg')
  const [sortDir,      setSortDir]      = useState('desc')

  useEffect(() => {
    setLoading(true)
    fetch(`${API_BASE}/players?mode=fa`)
      .then(r => r.ok ? r.json() : { players: [] })
      .then(d => { setAllPlayers(d.players || []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [])

  useEffect(() => {
    const fetchStats = async () => {
      const [qbRes, flexRes] = await Promise.all([
        fetch(`${API_BASE}/stats/leaderboard?position=QB&season=${CURRENT_SEASON}&window=season&min_games=0`).then(r => r.ok ? r.json() : []),
        fetch(`${API_BASE}/stats/leaderboard?position=FLEX&season=${CURRENT_SEASON}&window=season&min_games=0`).then(r => r.ok ? r.json() : []),
      ])
      const all = [...(Array.isArray(qbRes) ? qbRes : []), ...(Array.isArray(flexRes) ? flexRes : [])]
      const byPos = {}
      all.forEach(p => { if (!byPos[p.position]) byPos[p.position] = []; byPos[p.position].push(p) })
      Object.values(byPos).forEach(g => g.sort((a, b) => b.pts_pg - a.pts_pg))
      const map = {}
      Object.entries(byPos).forEach(([pos, group]) => {
        group.forEach((p, i) => { map[p.sleeper_id] = { fantasy_pts: p.fantasy_pts, pts_pg: p.pts_pg, games: p.games, pos_rank: i + 1 } })
      })
      setStatsMap(map)
    }
    fetchStats().catch(() => {})
  }, [])

  // New pool-stats fetch (ADP / %Owned+trend / custom-scored PROJ) --
  // separate from statsMap above, purely additive, general-purpose
  // endpoint shared across Free Agents/PlayerPage/PlayerCard/Roster.
  const [poolStatsMap, setPoolStatsMap] = useState({})

  // Season projections are the wrong number to bid on after week 1 -- what
  // matters is what the player does for you THIS week. pool-stats already
  // serves weekly rows when given a week; the page simply never asked.
  //
  // The week comes from the server's Tuesday-2am boundary rather than being
  // derived here, so a Wednesday or Thursday bid window shows the upcoming
  // week rather than one whose games have already been played.
  const [projWeek, setProjWeek] = useState(undefined)   // undefined = resolving
  useEffect(() => {
    fetch(`${API_BASE}/lineup/meta/current-week`)
      .then(r => r.ok ? r.json() : null)
      .then(d => setProjWeek(d?.week ?? d?.current_week ?? null))
      .catch(() => setProjWeek(null))
  }, [])

  useEffect(() => {
    if (projWeek === undefined) return      // don't flash season numbers first
    fetch(`${API_BASE}/players/pool-stats${projWeek ? `?week=${projWeek}` : ''}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const map = {}
        ;(d?.players || []).forEach(p => { map[p.sleeper_id] = p })
        setPoolStatsMap(map)
      })
      .catch(() => {})
  }, [projWeek])



  useEffect(() => {
    fetch(`${API_BASE}/contracts?season=${CURRENT_SEASON}`)
      .then(r => r.ok ? r.json() : [])
      .then(contracts => setRosteredIds(new Set((contracts || []).map(c => c.sleeper_id))))
      .catch(() => {})
  }, [])

  // RFA pool -- shows which free agents are actually RFA-tagged and which
  // team holds retention rights, so managers can see their own RFAs (this
  // was previously only visible in the admin-only RFA Draft module).
  useEffect(() => {
    fetch(`${API_BASE}/rfa/pool`)
      .then(r => r.ok ? r.json() : [])
      .then(pool => {
        const map = {}
        ;(pool || []).forEach(p => { map[p.sleeper_id] = p.incumbent_team })
        setRfaMap(map)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!myTeam) return
    fetch(`${API_BASE}/watchlist`, { headers: { 'x-team-abbrev': myTeam } })
      .then(r => r.ok ? r.json() : [])
      .then(wl => setWatchlist(new Set((Array.isArray(wl) ? wl : []).map(e => e.sleeper_id))))
      .catch(() => {})
  }, [myTeam])

  async function toggleWatchlist(sleeperId, e) {
    e.preventDefault(); e.stopPropagation()
    if (!myTeam || wlBusy[sleeperId]) return
    setWlBusy(p => ({ ...p, [sleeperId]: true }))
    try {
      if (watchlist.has(sleeperId)) {
        await fetch(`${API_BASE}/watchlist/${sleeperId}`, { method: 'DELETE', headers: { 'x-team-abbrev': myTeam } })
        setWatchlist(prev => { const n = new Set(prev); n.delete(sleeperId); return n })
      } else {
        await fetch(`${API_BASE}/watchlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-team-abbrev': myTeam },
          body: JSON.stringify({ sleeper_id: sleeperId }),
        })
        setWatchlist(prev => new Set([...prev, sleeperId]))
      }
    } catch { /* ignore */ }
    setWlBusy(p => ({ ...p, [sleeperId]: false }))
  }

  function toggleSort(key) {
    if (sortKey === key) setSortDir(d => d === 'desc' ? 'asc' : 'desc')
    else { setSortKey(key); setSortDir('desc') }
  }

  const filtered = useMemo(() => {
    let rows = allPlayers.filter(p => {
      if (rosteredIds.has(p.sleeper_id)) return false
      if (rfaFilter === 'rfa' && !rfaMap[p.sleeper_id]) return false
      if (rfaFilter === 'ufa' && rfaMap[p.sleeper_id]) return false
      if (pos !== 'All' && p.position !== pos) return false
      if (nflTeam === 'FA') { if (p.nfl_team) return false }
      else if (nflTeam !== 'All') { if (p.nfl_team !== nflTeam) return false }
      if (search) {
        const q = search.toLowerCase()
        return p.full_name?.toLowerCase().includes(q) || p.nfl_team?.toLowerCase().includes(q)
      }
      return true
    })

    rows = [...rows].sort((a, b) => {
      let av, bv
      if (sortKey === 'pts_pg') {
        av = statsMap[a.sleeper_id]?.pts_pg ?? -1
        bv = statsMap[b.sleeper_id]?.pts_pg ?? -1
      } else if (sortKey === 'fantasy_pts') {
        av = statsMap[a.sleeper_id]?.fantasy_pts ?? -1
        bv = statsMap[b.sleeper_id]?.fantasy_pts ?? -1

      } else if (sortKey === 'proj_pts') {
        av = poolStatsMap[a.sleeper_id]?.proj_pts ?? -1
        bv = poolStatsMap[b.sleeper_id]?.proj_pts ?? -1
      } else if (sortKey === 'adp') {
        // Lower ADP = better, same inverted-comparison pattern as pos_rank below.
        av = poolStatsMap[a.sleeper_id]?.adp_dynasty_2qb ?? 9999
        bv = poolStatsMap[b.sleeper_id]?.adp_dynasty_2qb ?? 9999
        return sortDir === 'asc' ? bv - av : av - bv
      } else if (sortKey === 'owned_pct') {
        av = poolStatsMap[a.sleeper_id]?.owned_pct ?? -1
        bv = poolStatsMap[b.sleeper_id]?.owned_pct ?? -1
      } else if (sortKey === 'pos_rank') {
        av = statsMap[a.sleeper_id]?.pos_rank ?? 9999
        bv = statsMap[b.sleeper_id]?.pos_rank ?? 9999
        return sortDir === 'asc' ? bv - av : av - bv
      } else if (sortKey === 'name') {
        av = a.full_name || ''; bv = b.full_name || ''
        return sortDir === 'asc' ? bv.localeCompare(av) : av.localeCompare(bv)
      } else if (sortKey === 'age') {
        av = a.age ?? 99; bv = b.age ?? 99
      } else {
        av = a.search_rank ?? 9999; bv = b.search_rank ?? 9999
        return av - bv
      }
      return sortDir === 'desc' ? bv - av : av - bv
    })
    return rows
  }, [allPlayers, rosteredIds, pos, nflTeam, search, rfaFilter, rfaMap, sortKey, sortDir, statsMap])

  const availableCount = allPlayers.filter(p => !rosteredIds.has(p.sleeper_id)).length

  function SortHeader({ colKey, label, title }) {
    const active = sortKey === colKey
    return (
      <span className={`fa-th-sortable ${active ? 'fa-th--active' : ''}`}
        onClick={() => toggleSort(colKey)} title={title}>
        {label}{active ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
      </span>
    )
  }

  return (
    <div className="fa-root">
      <div className="fa-header">
        <div className="fa-header-inner">
          <div>
            <h1 className="fa-title">Free Agents</h1>
            <p className="fa-sub">
              {loading ? 'Loading…' : `${availableCount.toLocaleString()} available · ${allPlayers.length.toLocaleString()} in pool`}
            </p>
          </div>
          <Link to="/fa-bid" className="fa-bid-btn">Submit FA Bid →</Link>
        </div>
      </div>

      {myBids.length > 0 && (
        <div className="fa-pending">
          <div className="fa-pending-head">
            Your pending bids ({myBids.length})
            <span className="fa-pending-note">Sealed until the window closes</span>
          </div>
          {myBids.map(b => (
            <div key={b.id} className="fa-pending-row">
              <span className="fa-pending-name">{b.player_name}</span>
              <span className="fa-pending-terms">
                {b.years}yr &middot; ${parseFloat(b.salary).toFixed(2)}
                {b.signing_bonus > 0 ? ` + $${parseFloat(b.signing_bonus).toFixed(2)} SB` : ''}
                {b.drop_name ? ` \u00b7 drops ${b.drop_name}` : ''}
              </span>
              <button className="fa-pending-withdraw"
                disabled={bidsBusy}
                onClick={() => withdrawBid(b.id, b.player_name)}>
                WITHDRAW
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="fa-filters">
        <div className="fa-filters-inner">
          <input className="fa-search" placeholder="Search players or NFL teams…"
            value={search} onChange={e => setSearch(e.target.value)} />
          <div className="fa-pos-tabs">
            {POSITIONS.map(p => (
              <button key={p} className={`fa-pos-tab ${pos === p ? 'active' : ''}`}
                onClick={() => setPos(p)}
                style={pos === p && POS_COLOR[p] ? { borderColor: POS_COLOR[p], color: POS_COLOR[p] } : {}}>
                {p}
              </button>
            ))}
          </div>
          <select className="fa-team-select" value={nflTeam} onChange={e => setNflTeam(e.target.value)}>
            {NFL_TEAMS.map(t => (
              <option key={t} value={t}>
                {t === 'All' ? 'All NFL Teams' : t === 'FA' ? 'Real-life FAs Only' : t}
              </option>
            ))}
          </select>
          <select className="fa-team-select" value={rfaFilter} onChange={e => setRfaFilter(e.target.value)}>
            <option value="all">All FA</option>
            <option value="rfa">RFA</option>
            <option value="ufa">UFA</option>
          </select>
        </div>
      </div>

      <div className="fa-content">
        {loading ? (
          <div className="fa-loading"><div className="fa-spinner" /><span>Loading player pool…</span></div>
        ) : (
          <>
            <div className="fa-count">{filtered.length.toLocaleString()} players</div>
            <div className="fa-table-wrap">
              <table className="fa-table">
                <thead>
                  <tr className="fa-thead-row">
                    {/* Player column — name + injury status underneath */}
                    <th className="fa-th fa-th-player"><SortHeader colKey="name" label="PLAYER" title="Player Name" /></th>
                    <th className="fa-th">POS</th>
                    <th className="fa-th">RFA</th>
                    <th className="fa-th"><SortHeader colKey="age" label="AGE" title="Age" /></th>
                    <th className="fa-th">EXP</th>
                    <th className="fa-th"><SortHeader colKey="fantasy_pts" label="PTS" title="Season Fantasy Points" /></th>
                    <th className="fa-th"><SortHeader colKey="pts_pg" label="PTS/G" title="Fantasy Points Per Game" /></th>
                    <th className="fa-th"><SortHeader colKey="pos_rank" label="POS RK" title="Position Rank by PTS/G" /></th>
                    <th className="fa-th"><SortHeader colKey="proj_pts" label="PROJ" title={projWeek ? `Week ${projWeek} projected fantasy points` : '2026 projected fantasy points'} /></th>
                    <th className="fa-th"><SortHeader colKey="adp" label="ADP" title="Average Draft Position in standard redraft leagues" /></th>
                    <th className="fa-th"><SortHeader colKey="owned_pct" label="%OWNED" title="Percent Owned + Trend" /></th>

                    <th className="fa-th">BYE</th>
                    <th className="fa-th">OPP</th>
                    <th className="fa-th">OPP RNK</th>
                    {/* ACTION — merged: watchlist star + bid button (no separate STATUS column) */}
                    <th className="fa-th fa-th-action">ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, 500).map(p => {
                    const isRostered = rosteredIds.has(p.sleeper_id)
                    const onWl       = watchlist.has(p.sleeper_id)
                    const st         = statsMap[p.sleeper_id]
                    const ps         = poolStatsMap[p.sleeper_id]
                    return (
                      <tr key={p.sleeper_id} className={`fa-row${isRostered?' fa-row--rostered':''}`}>
                        <td className="fa-td fa-td-player">
                          <div className="fa-player-cell">
                            <img
                              src={`https://sleepercdn.com/content/nfl/players/thumb/${p.sleeper_id}.jpg`}
                              alt="" className="fa-headshot"
                              onError={e => e.target.style.opacity = 0}
                            />
                            <div className="fa-player-info">
                              <div style={{display:'flex', alignItems:'center', gap:6, flexWrap:'wrap'}}>
                                <PlayerLink playerId={p.sleeper_id} onClick={e => e.stopPropagation()} style={{textDecoration:'none',color:'inherit'}}>
                                  {p.full_name || '—'}
                                </PlayerLink>
                                {rfaMap[p.sleeper_id] && (
                                  <span style={{fontSize:9, fontWeight:800, letterSpacing:'0.06em', color:'#d94f4f'}}>
                                    RFA
                                  </span>
                                )}
                                <span style={{color: p.position==='QB'?'#e8822a':p.position==='RB'?'#3dba6e':p.position==='WR'?'#3a9fd4':'#d4a843', fontWeight:800, fontSize:10}}>
                                  {p.position}
                                </span>
                                {p.nfl_team && <span style={{color:'var(--text-muted)',fontSize:10}}>{p.nfl_team}</span>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="fa-td fa-td-center">{p.position || '—'}</td>
                        <td className="fa-td fa-td-center">{rfaMap[p.sleeper_id] || '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">{p.age || '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">{p.years_exp != null ? p.years_exp : '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">{st?.fantasy_pts > 0 ? st.fantasy_pts.toFixed(1) : '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">{st?.pts_pg > 0 ? st.pts_pg.toFixed(1) : '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">{st?.pos_rank || '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">{ps?.proj_pts > 0 ? ps.proj_pts.toFixed(1) : '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">{ps?.adp_dynasty_2qb != null ? ps.adp_dynasty_2qb.toFixed(1) : '—'}</td>
                        <td className="fa-td fa-td-center fa-stat">
                          {ps?.owned_pct != null
                            ? <>
                                {ps.owned_pct.toFixed(1)}%
                                {ps.owned_trend > 0 && <span style={{color:'var(--green,#3dba6e)'}}> ▲{ps.owned_trend.toFixed(1)}</span>}
                                {ps.owned_trend < 0 && <span style={{color:'var(--red,#d94f4f)'}}> ▼{Math.abs(ps.owned_trend).toFixed(1)}</span>}
                              </>
                            : '—'}
                        </td>
                        <td className="fa-td fa-td-center fa-stat">{p.bye_week || '—'}</td>
                        <td className="fa-td fa-td-center fa-stat fa-opp">
                          <DefenseRankBadge
                            opponent={opponents[normalizeTeamAbbrev(p.nfl_team)]?.opponent}
                            isBye={!!opponents[normalizeTeamAbbrev(p.nfl_team)] && opponents[normalizeTeamAbbrev(p.nfl_team)].opponent === null}
                            rankings={defRankings}
                          />
                        </td>
                        <td className="fa-td fa-td-center fa-stat">
                          <OppRankCell
                            opponent={opponents[normalizeTeamAbbrev(p.nfl_team)]?.opponent}
                            position={p.position}
                            rankings={defRankings}
                          />
                        </td>

                        {/* Single ACTION column: watchlist star + bid/rostered */}
                        <td className="fa-td fa-col-action">
                          {myTeam && (
                            <button
                              className={`fa-wl-btn ${onWl ? 'fa-wl-btn--active' : ''}`}
                              onClick={e => toggleWatchlist(p.sleeper_id, e)}
                              disabled={!!wlBusy[p.sleeper_id]}
                              title={onWl ? 'Remove from Watchlist' : 'Add to Watchlist'}
                            >
                              {wlBusy[p.sleeper_id] ? '…' : onWl ? '★' : '☆'}
                            </button>
                          )}
                          {isRostered ? (
                            <span className="fa-rostered-badge">Rostered</span>
                          ) : winterMode?.frozen ? (
                            <span className="fa-bid-row-btn fa-bid-row-btn--off"
                                  title="Winter Mode — your season is over, rosters are locked until July 15">
                              Bid
                            </span>
                          ) : (
                            <Link
                              to={`/fa-bid?player=${p.sleeper_id}&name=${encodeURIComponent(p.full_name || '')}`}
                              className="fa-bid-row-btn"
                              onClick={e => e.stopPropagation()}
                            >Bid</Link>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>

              {filtered.length > 500 && (
                <div className="fa-overflow-note">
                  Showing 500 of {filtered.length.toLocaleString()} — refine filters to narrow results.
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {newsModal && (
        <NewsCard
          sleeperId={newsModal.sleeperId}
          playerName={newsModal.name}
          defaultTab={newsModal.tab}
          onClose={() => setNewsModal(null)}
        />
      )}
    </div>
  )
}
