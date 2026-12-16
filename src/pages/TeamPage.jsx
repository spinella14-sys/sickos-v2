import { useState, useEffect, useMemo, useCallback } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { TEAMS, LOGOS, CAP } from '../data/league'
import { useTeamColors } from '../hooks/useTeamColors'
import PendingTradesWidget from '../components/PendingTradesWidget'
import { useAuth } from '../context/AuthContext'
import { headshotUrl, nflTeamLogoUrl } from '../hooks/useSleeper'
import PlayerLink from '../components/PlayerCard/PlayerLink'
import CapSheetPage from './CapSheetPage'
import SBTab from './SBTab'
import DefenseRankBadge from '../components/DefenseRankBadge'
import { normalizeTeamAbbrev } from '../utils/defenseRankUtils'
import NewsCard from '../components/NewsCard'
import './TeamPage.css'
import '../components/DefenseRankBadge.css'
import '../components/NewsCard.css'
import { isIREligible } from '../constants/injuryStatus'

const API_BASE        = import.meta.env.VITE_API_URL || 'http://localhost:3001/api'
const CURRENT_SEASON  = 2026
const TAX_LINE        = 120
const PS_SALARY_LIMIT = 20

const POS_COLOR = { QB:'#e8822a', RB:'#3dba6e', WR:'#3a9fd4', TE:'#d4a843', K:'#8a9bb0' }

// ── Transactions tab description builder (new schema has no flat description) ──
function describeTeamPageTx(t) {
  const assets = t.assets || []
  const first = assets[0]
  const name = first?.player?.full_name || first?.player_id || 'player'
  if (t.type === 'signing') {
    const years = first?.contract_years ? Object.keys(first.contract_years).length : null
    const total = first?.contract_years
      ? Object.values(first.contract_years).reduce((s,y)=>s+(parseFloat(y.salary)||0),0)
      : null
    return `Signed ${name}${years ? ` · ${years}yr / $${total.toFixed(2)}` : ''}`
  }
  if (t.type === 'release') return `Released ${name}`
  if (t.type === 'bid_lost') return `Lost bid on ${name}`
  if (t.type === 'trade') {
    const names = assets.filter(a=>a.player).map(a=>a.player?.full_name||a.player_id)
    return names.length ? `Trade: ${names.join(', ')}` : 'Trade'
  }
  if (t.type === 'draft_batch') return t.notes || 'Draft results'
  return (t.type||'').replace(/_/g,' ')
}
const INJ_COLOR = { Q:'#d4a843', D:'#d94f4f', O:'#d94f4f', IR:'#d94f4f', PUP:'#d94f4f' }

const LINEUP_SLOTS = [
  { key:'QB',   eligible:['QB'],           label:'QB'   },
  { key:'RB1',  eligible:['RB'],           label:'RB'   },
  { key:'RB2',  eligible:['RB'],           label:'RB'   },
  { key:'WR1',  eligible:['WR'],           label:'WR'   },
  { key:'WR2',  eligible:['WR'],           label:'WR'   },
  { key:'WR3',  eligible:['WR'],           label:'WR'   },
  { key:'TE',   eligible:['TE'],           label:'TE'   },
  { key:'FLEX', eligible:['RB','WR','TE'], label:'FLEX' },
]
const BENCH_SLOTS = 5

// Kickoff, in the manager's own timezone. Shown next to the opponent because
// setting a lineup depends on knowing who has already played -- a name with no
// time attached tells you nothing about whether you can still move them.
function kickoffLabel(gameDate) {
  if (!gameDate) return null
  const d = new Date(gameDate)
  if (isNaN(d)) return null
  const day  = d.toLocaleDateString('en-US', { weekday: 'short' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return day + ' ' + time.replace(' ', '').toLowerCase()
}

function keyToSlotType(key) { return key.replace(/\d+$/, '') }

function buildLineupAssign(weeklyLineup, roster) {
  const assign = {}
  const counts = {}
  const STARTING = new Set(['QB','RB','WR','TE','FLEX'])
  for (const row of (weeklyLineup || [])) {
    const type = row.slot_type
    if (!STARTING.has(type)) continue
    const contract = roster.find(r => (r.players?.sleeper_id || r.sleeper_id) === row.sleeper_id)
    if (!contract) continue
    const cid = contract.id || contract.sleeper_id
    counts[type] = (counts[type] || 0) + 1
    const key = (type === 'QB' || type === 'TE' || type === 'FLEX') ? type : `${type}${counts[type]}`
    assign[key] = cid
  }
  return assign
}

function InjuryBadge({ status, onClick }) {
  if (!status) return null
  const labels = { Q:'Q', D:'D', O:'OUT', IR:'IR', PUP:'PUP' }
  return (
    <span onClick={onClick} title={onClick ? 'Click for injury history' : undefined} style={{
      fontFamily:'var(--font-ui)', fontSize:9, fontWeight:800, letterSpacing:'0.1em',
      padding:'2px 5px', border:`1px solid ${INJ_COLOR[status]||'#888'}`,
      color:INJ_COLOR[status]||'#888', background:`${INJ_COLOR[status]||'#888'}18`,
      borderRadius:2, textTransform:'uppercase', flexShrink:0, display:'inline-block',
      cursor: onClick ? 'pointer' : 'default',
    }}>{labels[status]||status}</span>
  )
}

function NewsIcon({ onClick }) {
  return (
    <span className="rtr-news-icon" onClick={onClick} title="Recent transaction news">📰</span>
  )
}

function CapBar({ capUsed, hardCap, taxLine }) {
  const pct    = Math.min(100, (capUsed / hardCap) * 100)
  const luxPct = (taxLine / hardCap) * 100
  const isLux  = capUsed > taxLine
  return (
    <div className="tp-cap-bar">
      <div className="tp-cap-track">
        <div className={`tp-cap-fill ${isLux ? 'fill-gold' : 'fill-ok'}`} style={{ width:`${pct}%` }}/>
        <div className="tp-cap-lux-line" style={{ left:`${luxPct}%` }}/>
      </div>
      <div className="tp-cap-meta">
        <span className="tp-cap-pct">{pct.toFixed(1)}% of cap used</span>
        <span className={isLux ? 'tp-cap-over' : 'tp-cap-under'}>
          {isLux ? `$${(capUsed-taxLine).toFixed(2)} over tax` : `$${(taxLine-capUsed).toFixed(2)} under tax`}
        </span>
      </div>
    </div>
  )
}

// Multi-year cap bars (shown at top of cap view)
function CapYearBars({ roster, hardCap, taxLine }) {
  const data = useMemo(() => {
    const totals = {}
    roster.forEach(r => {
      const slot = r.roster_slots?.[0]?.slot_type || 'active'
      // cap_hit already has the max-contract 80% discount baked in at the DB level —
      // only the PS/IR slot discount needs to be applied here, or it gets double-counted.
      const disc = (slot === 'ps' || slot === 'ir') ? 0.5 : 1
      ;(r.contract_years || []).forEach(cy => {
        const y = cy.season
        totals[y] = (totals[y] || 0) + parseFloat(cy.cap_hit || cy.salary || 0) * disc
      })
    })
    return Object.entries(totals).sort(([a],[b]) => a - b)
  }, [roster])

  if (!data.length) return null

  return (
    <div className="tp-year-bars">
      {data.map(([year, total]) => {
        const pct    = Math.min(100, (total / hardCap) * 100)
        const isOver = total > hardCap
        const isLux  = total > taxLine
        return (
          <div key={year} className="tp-yb-col">
            <div className="tp-yb-label">{year}</div>
            <div className="tp-yb-track">
              <div
                className={`tp-yb-fill ${isOver ? 'yb-over' : isLux ? 'yb-lux' : 'yb-ok'}`}
                style={{ height:`${pct}%` }}
              />
              <div className="tp-yb-tax-line" style={{ bottom:`${(taxLine/hardCap)*100}%` }}/>
            </div>
            <div className={`tp-yb-total ${isOver ? 'tp-red' : isLux ? 'tp-gold' : ''}`}>
              ${total.toFixed(0)}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function MoveDropdown({ contract, lineupAssign, onMove, currentSlotOverride, activeRoster, psRoster, isLocked }) {
  const p          = contract.players || {}
  const pos        = p.position
  const contractId = contract.id || contract.sleeper_id
  const dbSlot     = contract.roster_slots?.[0]?.slot_type || 'active'
  const effectiveSlot = currentSlotOverride || dbSlot
  const isInLineup = Object.values(lineupAssign).includes(contractId)
  const isOnPS     = effectiveSlot === 'ps'
  const isOnIR     = effectiveSlot === 'ir'

  const activeQBs = (activeRoster || []).filter(r =>
    r.players?.position === 'QB' && (r.id || r.sleeper_id) !== contractId
  ).length

  const opts = []

  if (isOnPS || isOnIR) {
    const canActivate = pos !== 'QB' || activeQBs < 2
    opts.push({ value:'bench', label:'← Move to Active Roster', disabled: !canActivate })
    if (canActivate) {
      for (const slot of LINEUP_SLOTS) {
        if (!slot.eligible.includes(pos)) continue
        const occupant = lineupAssign[slot.key]
        opts.push({ value:`lineup:${slot.key}`, label: occupant ? `↕ Start at ${slot.label} (swap)` : `↑ Start at ${slot.label}` })
      }
    }
  } else {
    // Active player
    for (const slot of LINEUP_SLOTS) {
      if (!slot.eligible.includes(pos)) continue
      const occupant      = lineupAssign[slot.key]
      const isCurrent     = occupant === contractId
      opts.push({
        value: `lineup:${slot.key}`,
        label: isCurrent ? `★ ${slot.label} (starting)` : occupant ? `↕ ${slot.label} (swap)` : `↑ ${slot.label} (empty)`,
        disabled: isLocked,
      })
    }
    if (isInLineup) opts.push({ value:'bench', label:'↓ Move to Bench', disabled: isLocked })
    const psQBs = (psRoster || []).filter(r => r.players?.position === 'QB').length
    opts.push({ value:'ps', label:'→ Practice Squad', disabled: pos === 'QB' && psQBs >= 1 })
  }

  if (isIREligible(p.injury_status) && !isOnIR) {
    opts.push({ value:'ir', label:'🏥 Move to IR' })
  } else if (isOnIR) {
    opts.push({ value:'bench', label:'← Activate from IR', disabled: pos === 'QB' && activeQBs >= 2 })
  }

  const currentLabel = isInLineup
    ? (LINEUP_SLOTS.find(s => lineupAssign[s.key] === contractId)?.label || 'Lineup')
    : isOnPS ? 'PS' : isOnIR ? 'IR' : 'Bench'

  return (
    <select className="rtr-move-select" value=""
      onChange={e => { if (e.target.value && !e.target.options[e.target.selectedIndex].disabled) onMove(contractId, e.target.value) }}>
      <option value="" disabled>{currentLabel} ▾</option>
      {opts.map(o => (
        <option key={o.value} value={o.value} disabled={!!o.disabled}>{o.label}</option>
      ))}
    </select>
  )
}

function PlayerRow({ contract, slotLabel, slotColor, lineupAssign, onMove, slotOverride,
  playerStats, poolStats, isLineupSlot, activeRoster, psRoster, isLocked, canEdit, opponents, nflGames, defRankings, transNewsIds, onShowNews, onDrop,
  dragCard, setDragCard, setDragOverKey, dropKey, dragOverKey, onAttemptMove, isEligible }) {
  const p    = contract.players || {}
  const sid  = p.sleeper_id || contract.sleeper_id
  const sal  = parseFloat(contract.salary || 0)
  const slot = slotOverride || contract.roster_slots?.[0]?.slot_type || 'active'
  const disc = (slot === 'ps' || slot === 'ir') ? 0.5 : contract.is_max_contract ? 0.8 : 1
  const capHit = sal * disc
  const ps   = playerStats || {}
  const isPending = !!slotOverride
  const cid  = contract.id || contract.sleeper_id
  const isDraggingThis = dragCard && (dragCard.id || dragCard.sleeper_id) === cid
  const isDropZone = !!dropKey
  const isHover = isDropZone && dragOverKey === dropKey

  // Tap to select, tap to place. Drag-and-drop does not work on touch at all,
  // so lineups could only be set from a laptop; tapping works the same with a
  // mouse, so there is one interaction rather than two code paths. The
  // eligible/ineligible highlighting already keyed off a selected card, so it
  // comes along unchanged.
  const rowProps = {}
  const selectable = canEdit && !isLocked
  if (selectable || isDropZone) {
    rowProps.onClick = (e) => {
      // Never hijack a tap meant for a link, the MOVE menu or the drop button.
      if (e.target.closest('button, a, select, input, .rtr-move-cell')) return
      if (!dragCard) { if (selectable) setDragCard(contract) ; return }
      if (isDraggingThis) { setDragCard(null); return }
      // No eligibility gate here. attemptMove is the authority: it allows a
      // direct 1-for-1 swap onto an occupied PS/IR row even when that slot is
      // at capacity, which getValidTargets (and therefore isEligible) rejects.
      // Gating on isEligible made every move into a full PS or IR unreachable.
      // An invalid move is refused there with a message, exactly as on a drop.
      if (isDropZone) { onAttemptMove(dragCard, dropKey, contract); return }
      if (selectable) setDragCard(contract)
    }
  }

  return (
    <tr {...rowProps} className={`rtr ${isPending ? 'rtr--pending' : ''} ${isLineupSlot ? 'rtr--lineup' : ''} ${isLocked ? 'rtr--locked' : ''} ${canEdit && !isLocked ? 'rtr--tappable' : ''} ${isDraggingThis ? 'rtr--selected' : ''} ${isDropZone && dragCard ? (isEligible ? 'rtr--dnd-eligible' : 'rtr--dnd-ineligible') : ''} ${isHover ? 'rtr--dnd-hover' : ''}`}>
      <td className="rtr-slot">
        <span className="rtr-slot-label" style={{ borderLeftColor: slotColor || POS_COLOR[p.position] || 'var(--border)' }}>
          {slotLabel}{isLocked && <span className="rtr-lock" title="Locked">🔒</span>}
        </span>
      </td>
      <td className="rtr-player">
        <div className="rtr-player-link">
          <div className="rtr-img-wrap">
            <img src={headshotUrl(sid)} alt={p.full_name} className="rtr-headshot" onError={e => e.target.style.opacity = 0}/>
            {p.nfl_team && <img src={nflTeamLogoUrl(p.nfl_team)} alt={p.nfl_team} className="rtr-nfl-sm" onError={e => e.target.style.display = 'none'}/>}
          </div>
          <div className="rtr-pinfo">
            <div className="rtr-pname-row">
              <PlayerLink playerId={sid} className="rtr-pname">{p.full_name || '—'}</PlayerLink>
              {p.injury_status && (
                <InjuryBadge status={p.injury_status} onClick={() => onShowNews && onShowNews(sid, p.full_name, 'health')}/>
              )}
              {transNewsIds && transNewsIds.has(sid) && (
                <NewsIcon onClick={() => onShowNews && onShowNews(sid, p.full_name, 'transaction')}/>
              )}
              {isPending && <span style={{ fontFamily:'var(--font-ui)', fontSize:9, color:'var(--orange)', marginLeft:4 }}>PENDING</span>}
            </div>
            <div className="rtr-pmeta">
              <span className="rtr-pos" style={{ color: POS_COLOR[p.position] }}>{p.position}</span>
              <span className="rtr-nfl">{p.nfl_team || 'FA'}</span>
            </div>
          </div>
        </div>
      </td>
      {canEdit && (
        <td className="rtr-action">
          {!isLocked && <span className="rtr-drag-handle" title="Drag to move">⠿⠿</span>}
          {/* A locked player cannot be dropped -- the backend refuses it, and
              showing the button would invite an error rather than explain the
              rule. */}
          {!isLocked && (
            <button className="rtr-drop-btn" onClick={() => onDrop && onDrop(contract)} title="Drop player">
              Drop
            </button>
          )}
        </td>
      )}
      <td className="rtr-stat rtr-opp">
        <DefenseRankBadge
          opponent={opponents?.[normalizeTeamAbbrev(p.nfl_team)]?.opponent}
          isBye={!!opponents?.[normalizeTeamAbbrev(p.nfl_team)] && opponents[normalizeTeamAbbrev(p.nfl_team)].opponent === null}
          rankings={defRankings}
        />
      </td>
      <td className="rtr-stat rtr-kickoff-cell">
        {(() => {
          const g = nflGames?.[normalizeTeamAbbrev(p.nfl_team)]
          // Live and finished games say something more useful than a kickoff
          // time a manager has already watched pass.
          const label = g?.state === 'in'   ? `Q${g.period} ${g.clock}`
                      : g?.state === 'post' ? 'Final'
                      : kickoffLabel(opponents?.[normalizeTeamAbbrev(p.nfl_team)]?.game_date)
          if (!label) return '\u2014'
          if (!g?.id) return label
          return (
            <Link to={`/nfl-scores/${g.id}`}
              className={g.state === 'in' ? 'rtr-kick-live' : 'rtr-kick-link'}>
              {label}
            </Link>
          )
        })()}
      </td>
      <td className="rtr-stat">{p.age || '—'}</td>
      <td className="rtr-stat">{p.bye_week || '—'}</td>
      <td className="rtr-stat rtr-rank">{ps.posRank || '—'}</td>
      <td className="rtr-stat rtr-fpts rtr-stat--fpts">{ps.fpts != null ? ps.fpts : '—'}</td>
      <td className="rtr-stat rtr-stat--ppg">{ps.avg != null ? ps.avg : '—'}</td>
      <td className="rtr-stat rtr-proj">
        {poolStats?.proj_pts != null ? poolStats.proj_pts.toFixed(1) : '—'}
      </td>
      <td className="rtr-stat">
        {poolStats?.owned_pct != null ? (
          <>
            {poolStats.owned_pct.toFixed(0)}%
            {poolStats.owned_trend != null && poolStats.owned_trend !== 0 && (
              <span style={{
                marginLeft: 4, fontSize: 10,
                color: poolStats.owned_trend > 0 ? 'var(--green)' : 'var(--red)',
              }}>
                {poolStats.owned_trend > 0 ? '\u25b2' : '\u25bc'}
                {Math.abs(poolStats.owned_trend).toFixed(1)}
              </span>
            )}
          </>
        ) : '—'}
      </td>
      <td className="rtr-salary">
        <span className="rtr-sal">${sal.toFixed(2)}</span>
        {disc < 1 && <span className="rtr-hit">${capHit.toFixed(2)} cap</span>}
      </td>
      <td className="rtr-contract">{contract.years}yr</td>
    </tr>
  )
}

function EmptySlotRow({ slot, canEdit, dragCard, dragOverKey, setDragOverKey, onAttemptMove, isEligible }) {
  // 15 columns with MOVE, 14 without; this row renders SLOT and PLAYER and
  // spans the remainder.
  const extraCols = canEdit ? 12 : 11
  const dropKey = `lineup:${slot.key}`
  const isHover = dragOverKey === dropKey
  const dropProps = dragCard ? {
    onClick: () => onAttemptMove(dragCard, dropKey),
  } : {}
  return (
    <tr {...dropProps} className={`rtr rtr--empty ${dragCard ? (isEligible ? 'rtr--dnd-eligible' : 'rtr--dnd-ineligible') : ''} ${isHover ? 'rtr--dnd-hover' : ''}`}>
      <td className="rtr-slot">
        <span className="rtr-slot-label" style={{ borderLeftColor:'var(--border)', color:'var(--text-muted)' }}>
          {slot.label}
        </span>
      </td>
      <td className="rtr-player">
        <div className="rtr-empty-cell">
          <div className="rtr-empty-avatar"/>
          <span className="rtr-empty-text">Empty — move a {slot.eligible.join('/')} here</span>
        </div>
      </td>
      <td colSpan={extraCols}/>
    </tr>
  )
}

function EmptyZoneRow({ zoneKey, label, colorVar, canEdit, dragCard, dragOverKey, setDragOverKey, onAttemptMove, isEligible }) {
  const isHover = dragOverKey === zoneKey
  const dropProps = dragCard ? {
    onClick: () => onAttemptMove(dragCard, zoneKey),
  } : {}
  // 15 columns with MOVE, 14 without; this row renders SLOT and PLAYER and
  // spans the remainder.
  const extraCols = canEdit ? 12 : 11
  return (
    <tr {...dropProps} className={`rtr rtr--empty ${dragCard ? (isEligible ? 'rtr--dnd-eligible' : 'rtr--dnd-ineligible') : ''} ${isHover ? 'rtr--dnd-hover' : ''}`}>
      <td className="rtr-slot">
        <span className="rtr-slot-label" style={{ borderLeftColor: colorVar || 'var(--border)', color:'var(--text-muted)' }}>
          {label}
        </span>
      </td>
      <td className="rtr-player">
        <div className="rtr-empty-cell">
          <div className="rtr-empty-avatar"/>
          <span className="rtr-empty-text">Drop a player here</span>
        </div>
      </td>
      <td colSpan={extraCols}/>
    </tr>
  )
}

function DropConfirmModal({ contract, teamAbbrev, onClose, onDropped }) {
  const [preview, setPreview] = useState(null)
  const [method,  setMethod]  = useState('straight')
  const [loading, setLoading] = useState(true)
  const [dropping, setDropping] = useState(false)
  const [err, setErr] = useState(null)

  useEffect(() => {
    fetch(`${API_BASE}/contracts/${contract.id}/release-preview`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => { setPreview(d.preview); setLoading(false) })
      .catch(() => { setErr('Could not load dead cap preview'); setLoading(false) })
  }, [contract.id])

  const totalDeadCap = (methodEntries) => (methodEntries || []).reduce((s, e) => s + e.amount, 0)

  const confirmDrop = () => {
    setDropping(true)
    fetch(`${API_BASE}/contracts/${contract.id}/self-release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ release_method: method, team_abbrev: teamAbbrev }),
    })
      .then(r => r.ok ? r.json() : r.json().then(e => Promise.reject(e)))
      .then(() => { onDropped?.(); onClose(); })
      .catch(e => { setErr(e.error || 'Failed to drop player'); setDropping(false) })
  }

  const p = contract.players || {}

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.65)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }}>
      <div style={{ background:'#14171c', borderRadius:12, padding:24, maxWidth:440, width:'92%', border:'1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ fontSize:18, fontWeight:800, marginBottom:4, color:'#fff' }}>Drop {p.full_name}?</div>
        <div style={{ fontSize:13, color:'#B8BEC7', marginBottom:16 }}>
          This removes {p.full_name} from your roster and makes them a free agent. This cannot be undone.
        </div>

        {loading && <div style={{ fontSize:13, color:'#B8BEC7' }}>Loading dead cap impact…</div>}
        {err && <div style={{ fontSize:13, color:'var(--red, #d94f4f)', marginBottom:12 }}>{err}</div>}

        {preview && (
          <div style={{ marginBottom:16 }}>
            {['straight','frontload','stretch'].map(m => {
              const entries = preview[m] || []
              const total   = totalDeadCap(entries)
              return (
                <label key={m} style={{
                  display:'block', padding:'10px 12px', marginBottom:6, borderRadius:8, cursor:'pointer',
                  background: method === m ? 'rgba(240,180,41,0.12)' : 'rgba(255,255,255,0.04)',
                  border: method === m ? '1px solid var(--draft-amber, #f0b429)' : '1px solid transparent',
                }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                    <span style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <input type="radio" name="release_method" checked={method === m} onChange={() => setMethod(m)}/>
                      <span style={{ textTransform:'capitalize', fontSize:13, color:'#fff' }}>{m}</span>
                    </span>
                    <span style={{ fontSize:13, fontWeight:700, color:'#fff' }}>
                      ${total.toFixed(2)} total
                    </span>
                  </div>
                  {entries.length > 0 ? (
                    <div style={{
                      marginTop:8, paddingTop:8, borderTop:'1px solid rgba(255,255,255,0.08)',
                      display:'flex', flexWrap:'wrap', gap:'6px 14px',
                    }}>
                      {entries.map(e => (
                        <span key={e.season} style={{ fontSize:11, color:'#8B929E' }}>
                          {e.season}: <span style={{ color:'#fff', fontWeight:600 }}>${e.amount.toFixed(2)}</span>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div style={{ marginTop:6, fontSize:11, color:'#8B929E' }}>
                      No guaranteed money remaining — $0 dead cap
                    </div>
                  )}
                </label>
              )
            })}
          </div>
        )}

        <div style={{ display:'flex', gap:8 }}>
          <button onClick={onClose} disabled={dropping} style={{
            flex:1, padding:'10px 0', borderRadius:8, border:'1px solid rgba(255,255,255,0.2)',
            background:'transparent', color:'#8B929E', cursor:'pointer',
          }}>
            Cancel
          </button>
          <button onClick={confirmDrop} disabled={loading || dropping} style={{
            flex:1, padding:'10px 0', borderRadius:8, border:'none',
            background:'var(--red, #d94f4f)', color:'#fff', fontWeight:700, cursor:'pointer',
          }}>
            {dropping ? 'Dropping…' : 'Confirm Drop'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function TeamPage() {
  const { abbrev }         = useParams()
  const navigate = useNavigate()
  const { manager, isAdmin } = useAuth()
  const team   = TEAMS.find(t => t.abbrev === abbrev?.toUpperCase())
  const colors = useTeamColors(LOGOS[abbrev?.toUpperCase()])

  const [teamData,        setTeamData]        = useState(null)
  const [roster,          setRoster]          = useState([])
  const [weeklyLineup,    setWeeklyLineup]    = useState([])
  const [savedLineupAssign, setSavedLineupAssign] = useState({})
  const [lineupAssign,    setLineupAssign]    = useState({})
  const [slotOverrides,   setSlotOverrides]   = useState({}) // contractId → new slot type
  const [currentWeek,     setCurrentWeek]     = useState(1)
  const [poolStatsMap,    setPoolStatsMap]    = useState({})
  const [opponents,       setOpponents]       = useState({})
  const [nflGames,        setNflGames]        = useState({})   // NFL team -> game
  const [defRankings,     setDefRankings]     = useState(null)
  const [schedSeason,     setSchedSeason]     = useState(null)
  const [transNewsIds,    setTransNewsIds]    = useState(new Set())
  const [newsModal,       setNewsModal]       = useState(null)

  useEffect(() => {
    fetch(`${API_BASE}/news/transactions-active?days=14`)
      .then(r => r.ok ? r.json() : [])
      .then(ids => setTransNewsIds(new Set(ids)))
      .catch(() => {})
  }, [])

  function showNews(sleeperId, name, tab) {
    setNewsModal({ sleeperId, name, tab })
  }

  useEffect(() => {
    // FIX: Sleeper's state API returns season:2025 during the offseason (the
    // last completed NFL season). Our nfl_schedule table has 2026 data, so we
    // always use CURRENT_SEASON for schedule lookups regardless of what Sleeper
    // returns. The week from Sleeper is still used (defaults to 1 if missing).
    fetch(`${API_BASE}/schedule/current-week`)
      .then(r => r.ok ? r.json() : { week: 1 })
      .then(({ week }) => {
        const safeWeek = week || 1
        setSchedSeason(CURRENT_SEASON)
        setCurrentWeek(safeWeek)
        fetch(`${API_BASE}/nfl/scores?week=${safeWeek}`)
          .then(r => r.ok ? r.json() : null)
          .then(d => {
            if (!d?.games) return
            const byTeam = {}
            for (const g of d.games) {
              // ESPN uses WSH and LA where players.nfl_team stores WAS and LAR.
              const fix = ab => ab === 'WSH' ? 'WAS' : ab === 'LA' ? 'LAR' : ab
              if (g.home?.abbrev) byTeam[fix(g.home.abbrev)] = g
              if (g.away?.abbrev) byTeam[fix(g.away.abbrev)] = g
            }
            setNflGames(byTeam)
          })
          .catch(() => {})

        fetch(`${API_BASE}/schedule/opponents?season=${CURRENT_SEASON}&week=${safeWeek}`)
          .then(r => r.ok ? r.json() : {})
          .then(setOpponents)
          .catch(() => {})
        fetch(`${API_BASE}/schedule/defense-rankings?season=${CURRENT_SEASON}`)
          .then(r => r.ok ? r.json() : null)
          .then(d => setDefRankings(d?.rankings || null))
          .catch(() => {})
      })
      .catch(() => {})
  }, [])
  const [stats,           setStats]           = useState({})
  const [record,          setRecord]          = useState({ wins: 0, losses: 0 })
  const [loading,         setLoading]         = useState(true)
  const [activeTab,       setActiveTab]       = useState('roster')
  // Stats tab
  const [statsSeason,     setStatsSeason]     = useState(CURRENT_SEASON)
  const [teamStatsMap,    setTeamStatsMap]    = useState({})
  const [statsLoading,    setStatsLoading]    = useState(false)
  const [statsSortKey,    setStatsSortKey]    = useState('pts_pg')
  const [statsSortDir,    setStatsSortDir]    = useState('desc')
  const [statsPosFilter,  setStatsPosFilter]  = useState('ALL')
  // Draft Picks tab
  const [ownedPicks,      setOwnedPicks]      = useState([])
  const pickYearCols = useMemo(() => {
    const years = new Set()
    ownedPicks.forEach(p => {
      const pc = p.projected_contract
      if (!pc) return
      for (let i = 0; i < pc.years; i++) years.add(p.season + i)
      years.add(p.season + pc.years) // FA year (year after contract ends)
    })
    return Array.from(years).sort((a, b) => a - b)
  }, [ownedPicks])
  const [pickHistory,     setPickHistory]     = useState([])
  const [historyNames,    setHistoryNames]    = useState({})
  const [picksLoading,    setPicksLoading]    = useState(false)
  // Transactions tab
  const [txSeason,        setTxSeason]        = useState(String(CURRENT_SEASON))
  const [transactions,    setTransactions]    = useState([])
  const [txLoading,       setTxLoading]       = useState(false)
  // Schedule tab
  const [teamMatchups,    setTeamMatchups]    = useState([])
  const [schedTabLoading, setSchedTabLoading] = useState(false)

  // ── Stats tab fetch ── (reuses the same leaderboard endpoint as Free Agents)
  useEffect(() => {
    if (activeTab !== 'stats' || !abbrev) return
    setStatsLoading(true)
    const rosterIds = new Set(roster.map(r => r.players?.sleeper_id || r.sleeper_id))
    Promise.all([
      fetch(`${API_BASE}/stats/leaderboard?position=QB&season=${statsSeason}&window=season&min_games=0`).then(r => r.ok ? r.json() : []),
      fetch(`${API_BASE}/stats/leaderboard?position=FLEX&season=${statsSeason}&window=season&min_games=0`).then(r => r.ok ? r.json() : []),
    ]).then(([qbRes, flexRes]) => {
      const all = [...(Array.isArray(qbRes) ? qbRes : []), ...(Array.isArray(flexRes) ? flexRes : [])]
      const byPos = {}
      all.forEach(p => { if (!byPos[p.position]) byPos[p.position] = []; byPos[p.position].push(p) })
      Object.values(byPos).forEach(g => g.sort((a, b) => b.pts_pg - a.pts_pg))
      const map = {}
      Object.entries(byPos).forEach(([pos, group]) => {
        group.forEach((p, i) => {
          if (rosterIds.has(p.sleeper_id)) map[p.sleeper_id] = { ...p, pos_rank: i + 1 }
        })
      })
      setTeamStatsMap(map)
      setStatsLoading(false)
    }).catch(() => setStatsLoading(false))
  }, [activeTab, abbrev, statsSeason, roster])

  // ── Draft Picks tab fetch ──
  useEffect(() => {
    if (activeTab !== 'picks' || !abbrev) return
    setPicksLoading(true)
    Promise.all([
      fetch(`${API_BASE}/draft-picks?team=${abbrev.toUpperCase()}`).then(r => r.ok ? r.json() : []),
      fetch(`${API_BASE}/draft-picks/history?team=${abbrev.toUpperCase()}`).then(r => r.ok ? r.json() : []),
    ]).then(([owned, history]) => {
      setOwnedPicks(owned || [])
      setPickHistory(history || [])
      // Resolve player names for historical picks (small bounded list)
      const ids = [...new Set((history || []).map(h => h.used_on_player).filter(Boolean))]
      if (ids.length) {
        Promise.all(ids.map(id =>
          fetch(`${API_BASE}/players/${id}`).then(r => r.ok ? r.json() : null).catch(() => null)
        )).then(results => {
          const names = {}
          results.forEach((r, i) => { if (r) names[ids[i]] = (r.player || r)?.full_name })
          setHistoryNames(names)
        })
      }
      setPicksLoading(false)
    }).catch(() => setPicksLoading(false))
  }, [activeTab, abbrev])

  // ── Schedule tab fetch ──
  useEffect(() => {
    if (activeTab !== 'schedule' || !abbrev) return
    setSchedTabLoading(true)
    fetch(`${API_BASE}/matchups?season=${CURRENT_SEASON}&team=${abbrev.toUpperCase()}&sort=asc`)
      .then(r => r.ok ? r.json() : [])
      .then(data => { setTeamMatchups(Array.isArray(data) ? data : []); setSchedTabLoading(false) })
      .catch(() => setSchedTabLoading(false))
  }, [activeTab, abbrev])

    // ── Schedule tab fetch ──
  useEffect(() => {
    if (activeTab !== 'schedule' || !abbrev) return
    setSchedTabLoading(true)
    fetch(`${API_BASE}/matchups?season=${CURRENT_SEASON}&team=${abbrev.toUpperCase()}&sort=asc`)
      .then(r => r.ok ? r.json() : [])
      .then(data => { setTeamMatchups(Array.isArray(data) ? data : []); setSchedTabLoading(false) })
      .catch(() => setSchedTabLoading(false))
  }, [activeTab, abbrev])

    // ── Transactions tab fetch ──
  useEffect(() => {
    if (activeTab !== 'transactions' || !abbrev) return
    setTxLoading(true)
    fetch(`${API_BASE}/transactions?team=${abbrev.toUpperCase()}&season=${txSeason}&limit=200`)
      .then(r => r.ok ? r.json() : [])
      .then(data => { setTransactions(data || []); setTxLoading(false) })
      .catch(() => setTxLoading(false))
  }, [activeTab, abbrev, txSeason])
  const [saving,          setSaving]          = useState(false)
  const [saveMsg,         setSaveMsg]         = useState('')
  const [sbBalance,       setSbBalance]       = useState(null)
  const [dropTarget,      setDropTarget]      = useState(null)  // contract pending drop confirmation
  const [dragCard,        setDragCard]        = useState(null)  // contract currently being dragged
  const [dragOverKey,     setDragOverKey]     = useState(null)  // drop-zone key currently hovered
  const [moveMsg,         setMoveMsg]         = useState('')    // instant-move feedback toast

  // Winter Mode kills every roster control at once -- the MOVE column, the
  // drop button, the tap-to-move targets and Save Lineup all hang off canEdit.
  // Admins stay editable: they are the one actor the server lets past the
  // guard, and the commissioner still has to be able to fix a roster.
  const { winterMode } = useAuth()
  const canEdit   = isAdmin || (manager?.team_abbrev === abbrev?.toUpperCase() && !winterMode?.frozen)
  const EXTRA_COL = canEdit ? 1 : 0  // the MOVE column

  // ── Fetch record from standings ────────────────────────────────────────
  useEffect(() => {
    if (!abbrev) return
    fetch(`${API_BASE}/standings`)
      .then(r => r.ok ? r.json() : [])
      .then(data => {
        const entry = (Array.isArray(data) ? data : data.standings || [])
          .find(s => s.abbrev === abbrev.toUpperCase())
        if (entry) setRecord({ wins: entry.wins || 0, losses: entry.losses || 0 })
      })
      .catch(() => {})
  }, [abbrev])

  // ── Fetch current week ─────────────────────────────────────────────────
  useEffect(() => {
    fetch(`${API_BASE}/lineup/meta/current-week`)
      .then(r => r.ok ? r.json() : { week: 1 })
      .then(d => setCurrentWeek(d.week || 1))
      .catch(() => {})
  }, [])

  // ── Fetch team + roster ────────────────────────────────────────────────
  const loadTeam = useCallback(() => {
    if (!abbrev) return
    setLoading(true)
    fetch(`${API_BASE}/bids/sb-balances?season=${CURRENT_SEASON}`)
      .then(r => r.ok ? r.json() : {})
      .then(d => setSbBalance(d[abbrev.toUpperCase()] ?? null))
      .catch(() => {})
    fetch(`${API_BASE}/teams/${abbrev.toUpperCase()}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (!data) return
        setTeamData(data)
        setRoster(data.roster || [])
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [abbrev])

  useEffect(() => { loadTeam() }, [loadTeam])

  // ── Fetch weekly lineup ────────────────────────────────────────────────
  useEffect(() => {
    if (!abbrev || !currentWeek || !roster.length) return
    // Shared source for PROJ and %OWN -- weekly mode so PROJ matches the box
    // score exactly rather than showing a season total.
    fetch(`${API_BASE}/players/pool-stats?week=${currentWeek}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const m = {}
        ;(d?.players || []).forEach(x => { m[x.sleeper_id] = x })
        setPoolStatsMap(m)
      })
      .catch(() => {})
    fetch(`${API_BASE}/lineup/${abbrev.toUpperCase()}?season=${CURRENT_SEASON}&week=${currentWeek}`)
      .then(r => r.ok ? r.json() : [])
      .then(data => { setWeeklyLineup(Array.isArray(data) ? data : []) })
      .catch(() => {})
  }, [abbrev, currentWeek, roster.length])

  // ── Build lineup from DB data (or auto-assign fallback) ────────────────
  useEffect(() => {
    if (!roster.length) return
    let assign = {}
    if (weeklyLineup.length) {
      assign = buildLineupAssign(weeklyLineup, roster)
    } else {
      const active = roster.filter(r => (r.roster_slots?.[0]?.slot_type || 'active') === 'active')
      const used   = new Set()
      for (const slot of LINEUP_SLOTS) {
        const eligible = active.filter(r => slot.eligible.includes(r.players?.position) && !used.has(r.id || r.sleeper_id))
        if (eligible.length) {
          const cid = eligible[0].id || eligible[0].sleeper_id
          assign[slot.key] = cid
          used.add(cid)
        }
      }
    }
    setSavedLineupAssign(assign)
    setLineupAssign(assign)
    setSlotOverrides({})
  }, [weeklyLineup, roster])

  // ── Stats ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!roster.length) return
    const ids = roster.map(r => r.players?.sleeper_id || r.sleeper_id).filter(Boolean)
    Promise.all([
      ...ids.map(id =>
        fetch(`${API_BASE}/players/${id}/weekly?season=${CURRENT_SEASON}`)
          .then(r => r.ok ? r.json() : []).catch(() => [])
      ),
      fetch(`${API_BASE}/stats/leaderboard?position=QB&season=${CURRENT_SEASON}&window=season&min_games=0`).then(r => r.ok ? r.json() : []).catch(() => []),
      fetch(`${API_BASE}/stats/leaderboard?position=FLEX&season=${CURRENT_SEASON}&window=season&min_games=0`).then(r => r.ok ? r.json() : []).catch(() => []),
    ]).then(results => {
      const weeklyResults = results.slice(0, ids.length)
      const qbBoard       = results[ids.length]   || []
      const flexBoard     = results[ids.length+1] || []
      const rankMap = {}
      qbBoard.forEach((p,i) => { rankMap[p.sleeper_id] = `QB${i+1}` })
      const byPos = {}
      flexBoard.forEach(p => { if (!byPos[p.position]) byPos[p.position] = []; byPos[p.position].push(p) })
      Object.entries(byPos).forEach(([pos,players]) => { players.forEach((p,i) => { rankMap[p.sleeper_id] = `${pos}${i+1}` }) })
      const map = {}
      ids.forEach((id,i) => {
        const weeks = weeklyResults[i] || []
        const total = weeks.reduce((s,w) => s + (w.fantasy_pts||0), 0)
        const games = weeks.filter(w => w.week > 0).length || 0
        map[id] = { fpts: parseFloat(total.toFixed(1)), avg: games ? parseFloat((total/games).toFixed(1)) : 0, posRank: rankMap[id] || '—' }
      })
      setStats(map)
    })
  }, [roster])

  // ── Derived state ──────────────────────────────────────────────────────
  const capUsed       = teamData?.cap_used       ?? 0
  const [violations, setViolations] = useState([])
  useEffect(() => {
    if (!abbrev) return
    fetch(`${API_BASE}/teams/${abbrev.toUpperCase()}/violations?season=${CURRENT_SEASON}`)
      .then(r => r.ok ? r.json() : [])
      .then(data => setViolations(Array.isArray(data) ? data : []))
      .catch(() => {})
  }, [abbrev])
  const capSpace      = teamData?.cap_space      ?? 0
  const hardCap       = teamData?.hard_cap       ?? CAP.hardCap
  const isLux         = teamData?.over_tax       ?? false
  const isOver        = teamData?.over_cap       ?? false
  const psSalaryUsed  = teamData?.ps_salary_used ?? 0
  const psSalaryOver  = teamData?.ps_salary_over ?? false

  const activeRoster  = roster.filter(r => (r.roster_slots?.[0]?.slot_type||'active') === 'active')
  const psRoster      = roster.filter(r => r.roster_slots?.[0]?.slot_type === 'ps')
  const irRoster      = roster.filter(r => r.roster_slots?.[0]?.slot_type === 'ir')
  const lineupIds     = new Set(Object.values(lineupAssign))
  const benchPlayers  = activeRoster.filter(r => !lineupIds.has(r.id||r.sleeper_id))

  // ── Pending change detection ───────────────────────────────────────────
  const isDirty = useMemo(() => {
    if (Object.keys(slotOverrides).length > 0) return true
    const allKeys = new Set([...Object.keys(lineupAssign), ...Object.keys(savedLineupAssign)])
    for (const key of allKeys) {
      if (lineupAssign[key] !== savedLineupAssign[key]) return true
    }
    return false
  }, [lineupAssign, savedLineupAssign, slotOverrides])

  const pendingCount = useMemo(() => {
    let count = Object.keys(slotOverrides).length
    const allKeys = new Set([...Object.keys(lineupAssign), ...Object.keys(savedLineupAssign)])
    for (const key of allKeys) {
      if (lineupAssign[key] !== savedLineupAssign[key]) count++
    }
    return count
  }, [lineupAssign, savedLineupAssign, slotOverrides])

  function isPlayerLocked(contract) {
    const sleeperId = contract.players?.sleeper_id || contract.sleeper_id
    return weeklyLineup.find(r => r.sleeper_id === sleeperId)?.is_locked ?? false
  }

  // ── Drag & drop: source location + valid target keys for a contract ────
  function getEffectiveSlot(contract) {
    const cid = contract.id || contract.sleeper_id
    return slotOverrides[cid] || contract.roster_slots?.[0]?.slot_type || 'active'
  }

  function getSourceLoc(contract) {
    const cid = contract.id || contract.sleeper_id
    const effSlot = getEffectiveSlot(contract)
    if (effSlot === 'ps') return 'ps'
    if (effSlot === 'ir') return 'ir'
    const lineupKey = Object.entries(lineupAssign).find(([, v]) => v === cid)?.[0]
    return lineupKey ? `lineup:${lineupKey}` : 'bench'
  }

  function getValidTargets(contract) {
    const cid = contract.id || contract.sleeper_id
    const pos = contract.players?.position
    const effSlot = getEffectiveSlot(contract)
    const isOnPS = effSlot === 'ps'
    const isOnIR = effSlot === 'ir'
    const activeQBs = (activeRoster || []).filter(r =>
      r.players?.position === 'QB' && (r.id || r.sleeper_id) !== cid
    ).length
    const targets = new Set()

    if (isOnPS || isOnIR) {
      const canActivate = pos !== 'QB' || activeQBs < 2
      if (canActivate) {
        targets.add('bench')
        for (const slot of LINEUP_SLOTS) {
          if (slot.eligible.includes(pos)) targets.add(`lineup:${slot.key}`)
        }
      }
    } else {
      for (const slot of LINEUP_SLOTS) {
        if (slot.eligible.includes(pos)) targets.add(`lineup:${slot.key}`)
      }
      targets.add('bench')
      const psQBs = (psRoster || []).filter(r => r.players?.position === 'QB').length
      const stagedPSCount = Object.values(slotOverrides).filter(v => v === 'ps').length
      const psAtCapacity = ((psRoster || []).length + stagedPSCount) >= 4
      if (!(pos === 'QB' && psQBs >= 1) && !psAtCapacity) targets.add('ps')
      if (isIREligible(contract.players?.injury_status)) targets.add('ir')
    }
    return targets
  }

  // ── Drag & drop: validity + staging for a direct swap onto a specific
  // occupied PS/IR row. A direct swap never changes headcount, so it's
  // allowed regardless of capacity — only position/QB-limit rules matter.
  function isValidSwapTarget(dragged, targetContract, targetKey) {
    const pos = dragged.players?.position
    if (targetKey === 'ir') {
      return isIREligible(dragged.players?.injury_status)
    }
    if (targetKey === 'ps') {
      if (pos !== 'QB') return true
      const otherPSQBs = (psRoster || []).filter(r =>
        r.players?.position === 'QB' && (r.id||r.sleeper_id) !== (targetContract.id||targetContract.sleeper_id)
      )
      return otherPSQBs.length === 0
    }
    return false
  }

  // ── Stage a direct 1-for-1 swap: dragged player takes the target's PS/IR
  // slot, target occupant goes back to the active roster (bench), pending Save.
  function stagedSwap(draggedContract, targetContract, newSlotForDragged) {
    const draggedId = draggedContract.id || draggedContract.sleeper_id
    const targetId   = targetContract.id  || targetContract.sleeper_id
    setLineupAssign(prev => {
      const next = {...prev}
      Object.entries(next).forEach(([k,v]) => { if (v === draggedId) delete next[k] })
      return next
    })
    setSlotOverrides(prev => ({
      ...prev,
      [draggedId]: newSlotForDragged,
      [targetId]:  'active',
    }))
  }

  // ── Drag & drop: attempt a move. Pure lineup<->bench shuffles (no cap
  // implications) save INSTANTLY, swapping with the EXACT slot targeted.
  // Dropping onto a specific occupied PS/IR row performs a direct staged
  // swap. Everything else touching PS/IR stays on the existing staged flow
  // (Save Lineup button) since that's where cap/QB-limit validation lives.
  async function attemptMove(contract, targetKey, targetContract) {
    const cid = contract.id || contract.sleeper_id
    const sourceLoc      = getSourceLoc(contract)
    const sourceIsActive = sourceLoc === 'bench' || sourceLoc.startsWith('lineup:')
    const targetIsActive = targetKey === 'bench' || targetKey.startsWith('lineup:')
    const isDirectSwap   = !!targetContract && (targetKey === 'ps' || targetKey === 'ir') &&
                            (targetContract.id||targetContract.sleeper_id) !== cid

    if (isDirectSwap) {
      if (!isValidSwapTarget(contract, targetContract, targetKey)) {
        setMoveMsg('Invalid move ✗')
        setTimeout(() => setMoveMsg(''), 2000)
        return
      }
      stagedSwap(contract, targetContract, targetKey)
      return
    }

    if (!getValidTargets(contract).has(targetKey)) {
      setMoveMsg('Invalid move ✗')
      setTimeout(() => setMoveMsg(''), 2000)
      return
    }

    if (sourceIsActive && targetIsActive) {
      const sleeperId = contract.players?.sleeper_id || contract.sleeper_id
      if (!sleeperId) return
      const newSlotType = targetKey === 'bench' ? 'BN' : keyToSlotType(targetKey.split(':')[1])
      const swapSid = targetContract ? (targetContract.players?.sleeper_id || targetContract.sleeper_id) : null
      const headers = {
        'Content-Type':     'application/json',
        'x-team-abbrev':    manager?.team_abbrev || '',
        'x-admin-password': isAdmin ? (localStorage.getItem('adminPw') || '') : '',
      }
      try {
        const r = await fetch(`${API_BASE}/lineup/${abbrev.toUpperCase()}/move`, {
          method:'PATCH', headers,
          body: JSON.stringify({ sleeper_id: sleeperId, new_slot: newSlotType, season: CURRENT_SEASON, week: currentWeek, swap_with_sleeper_id: swapSid }),
        })
        if (r.ok) {
          const { lineup } = await r.json()
          setWeeklyLineup(Array.isArray(lineup) ? lineup : [])
          setMoveMsg('Saved ✓')
        } else {
          const body = await r.json().catch(() => ({}))
          setMoveMsg(body.error || 'Move failed ✗')
        }
      } catch {
        setMoveMsg('Move failed ✗')
      }
      setTimeout(() => setMoveMsg(''), 2000)
    } else {
      handleMove(cid, targetKey)
    }
  }

  // ── Handle move — only updates UI state, no API calls ─────────────────
  function handleMove(contractId, newSlot) {
    if (newSlot.startsWith('lineup:')) {
      const targetKey = newSlot.split(':')[1]
      setLineupAssign(prev => {
        const next     = { ...prev }
        const currKey  = Object.entries(next).find(([,v]) => v === contractId)?.[0]
        const occupant = next[targetKey]
        if (currKey) { if (occupant) next[currKey] = occupant; else delete next[currKey] }
        else if (occupant) { delete next[targetKey] }
        next[targetKey] = contractId
        return next
      })
      // Clear slot override if being moved to lineup (they're now active)
      setSlotOverrides(prev => { const n = {...prev}; delete n[contractId]; return n })

    } else if (newSlot === 'bench') {
      setLineupAssign(prev => {
        const next = {...prev}
        Object.entries(next).forEach(([k,v]) => { if (v === contractId) delete next[k] })
        return next
      })
      // If coming from PS/IR, track slot change
      const dbSlot = contract => roster.find(r => (r.id||r.sleeper_id) === contractId)?.roster_slots?.[0]?.slot_type || 'active'
      const current = dbSlot(contractId)
      if (current === 'ps' || current === 'ir') {
        setSlotOverrides(prev => ({...prev, [contractId]: 'active'}))
      } else {
        setSlotOverrides(prev => { const n = {...prev}; delete n[contractId]; return n })
      }

    } else if (newSlot === 'ps' || newSlot === 'ir') {
      setLineupAssign(prev => {
        const next = {...prev}
        Object.entries(next).forEach(([k,v]) => { if (v === contractId) delete next[k] })
        return next
      })
      setSlotOverrides(prev => ({...prev, [contractId]: newSlot}))
    }
  }

  // ── Save all pending changes ───────────────────────────────────────────
  async function saveChanges() {
    setSaving(true)
    let ok = 0, fail = 0
    const headers = {
      'Content-Type':     'application/json',
      'x-team-abbrev':    manager?.team_abbrev || '',
      'x-admin-password': isAdmin ? (localStorage.getItem('adminPw') || '') : '',
    }

    // 1. Save lineup moves (diff vs saved state)
    const allSlotKeys = new Set([...Object.keys(lineupAssign), ...Object.keys(savedLineupAssign)])
    for (const slotKey of allSlotKeys) {
      if (lineupAssign[slotKey] === savedLineupAssign[slotKey]) continue
      const contractId = lineupAssign[slotKey]
      if (!contractId) continue  // slot was cleared — bench move handled elsewhere
      const contract   = roster.find(r => (r.id||r.sleeper_id) === contractId)
      const sleeperId  = contract?.players?.sleeper_id || contract?.sleeper_id
      if (!sleeperId) { fail++; continue }
      const slotType = keyToSlotType(slotKey)
      try {
        const r = await fetch(`${API_BASE}/lineup/${abbrev.toUpperCase()}/move`, {
          method:'PATCH', headers,
          body: JSON.stringify({ sleeper_id: sleeperId, new_slot: slotType, season: CURRENT_SEASON, week: currentWeek }),
        })
        r.ok ? ok++ : fail++
      } catch { fail++ }
    }

    // 2. Save bench moves (starters removed from lineup)
    for (const [slotKey, savedCid] of Object.entries(savedLineupAssign)) {
      if (lineupAssign[slotKey]) continue  // still has someone
      const contract  = roster.find(r => (r.id||r.sleeper_id) === savedCid)
      const sleeperId = contract?.players?.sleeper_id || contract?.sleeper_id
      if (!sleeperId) continue
      try {
        const r = await fetch(`${API_BASE}/lineup/${abbrev.toUpperCase()}/move`, {
          method:'PATCH', headers,
          body: JSON.stringify({ sleeper_id: sleeperId, new_slot: 'BN', season: CURRENT_SEASON, week: currentWeek }),
        })
        r.ok ? ok++ : fail++
      } catch { fail++ }
    }

    // 3. Save PS/IR slot changes — keep failed ones staged instead of
    // silently clearing them, and surface the real backend error.
    const remainingOverrides = {}
    let firstError = ''

    // Two staged changes that exchange slots are legal as a pair but illegal
    // in either order alone -- a bench QB moving down trips the PS QB limit,
    // and the PS QB moving up trips the active QB limit. Sent as two requests
    // both fail. The backend has one endpoint that validates the end state.
    const entries = Object.entries(slotOverrides)
    const infoFor = (cid) => {
      const c = roster.find(r => (r.id || r.sleeper_id) === cid)
      return {
        sleeperId: c?.players?.sleeper_id || c?.sleeper_id,
        current:   c?.roster_slots?.[0]?.slot_type || 'active',
      }
    }

    const handled = new Set()
    const swapPairs = []
    for (const [cidA, slotA] of entries) {
      if (handled.has(cidA)) continue
      const A = infoFor(cidA)
      const match = entries.find(([cidB, slotB]) =>
        cidB !== cidA && !handled.has(cidB) &&
        slotB === A.current && slotA === infoFor(cidB).current)
      if (!match) continue
      handled.add(cidA); handled.add(match[0])
      swapPairs.push([cidA, match[0]])
    }

    const keepStaged = (...cids) => cids.forEach(c => { remainingOverrides[c] = slotOverrides[c] })

    for (const [cidA, cidB] of swapPairs) {
      const A = infoFor(cidA), B = infoFor(cidB)
      if (!A.sleeperId || !B.sleeperId) { fail += 2; keepStaged(cidA, cidB); continue }
      try {
        const r = await fetch(`${API_BASE}/teams/${abbrev.toUpperCase()}/swap-slots`, {
          method:'POST', headers,
          body: JSON.stringify({ sleeper_id_a: A.sleeperId, sleeper_id_b: B.sleeperId }),
        })
        if (r.ok) { const updated = await r.json(); setTeamData(prev => ({...prev, ...updated})); ok += 2 }
        else {
          fail += 2
          keepStaged(cidA, cidB)
          const body = await r.json().catch(() => ({}))
          if (body.error && !firstError) firstError = body.error
        }
      } catch { fail += 2; keepStaged(cidA, cidB) }
    }

    for (const [contractId, newSlot] of entries) {
      if (handled.has(contractId)) continue
      const contract  = roster.find(r => (r.id||r.sleeper_id) === contractId)
      const sleeperId = contract?.players?.sleeper_id || contract?.sleeper_id
      if (!sleeperId) { fail++; remainingOverrides[contractId] = newSlot; continue }
      try {
        const r = await fetch(`${API_BASE}/teams/${abbrev.toUpperCase()}/slot-move`, {
          method:'PATCH', headers,
          body: JSON.stringify({ sleeper_id: sleeperId, new_slot: newSlot }),
        })
        if (r.ok) { const updated = await r.json(); setTeamData(prev => ({...prev, ...updated})); ok++ }
        else {
          fail++
          remainingOverrides[contractId] = newSlot
          const body = await r.json().catch(() => ({}))
          if (body.error && !firstError) firstError = body.error
        }
      } catch { fail++; remainingOverrides[contractId] = newSlot }
    }

    setSaving(false)
    setSlotOverrides(remainingOverrides)
    setSaveMsg(fail ? `${ok} saved, ${fail} failed ✗${firstError ? ' — ' + firstError : ''}` : `${ok} change${ok!==1?'s':''} saved ✓`)
    setTimeout(() => setSaveMsg(''), 4000)
    loadTeam()
  }

  function cancelChanges() {
    setLineupAssign(savedLineupAssign)
    setSlotOverrides({})
    setSaveMsg('Changes discarded')
    setTimeout(() => setSaveMsg(''), 2000)
  }

  if (!team) return <div className="tp-loading">Team not found</div>

  // 15 columns with MOVE, 14 without; an empty row renders SLOT and PLAYER
  // itself and spans the rest.
  const extraColSpan = canEdit ? 12 : 11

  function TableHeader() {
    return (
      <thead>
        <tr>
          <th className="th-slot">SLOT</th>
          <th className="th-player">PLAYER</th>
          {canEdit && <th className="th-action">MOVE</th>}
          <th className="th-stat">OPP</th>
          <th className="th-stat">TIME</th>
          <th className="th-stat">AGE</th>
          <th className="th-stat">BYE</th>
          <th className="th-stat">POS RK</th>
          <th className="th-stat">FPTS</th>
          <th className="th-stat">PPG</th>
          <th className="th-stat">PROJ</th>
          <th className="th-stat">% OWN</th>
          <th className="th-salary">SALARY</th>
          <th className="th-contract">YRS</th>
        </tr>
      </thead>
    )
  }

  return (
    <div className="tp-root">

      {/* Hero Header */}
      <div className="tp-header" style={{
        background: colors?.primary || 'var(--bg2)',
        borderBottom: `1px solid ${colors?.primary || 'var(--border)'}`,
      }}>
        <div className="tp-header-accent" style={{ background: colors?.accent }}/>
        <div className="tp-header-inner">
          <div className="tp-identity">
            <img src={LOGOS[abbrev.toUpperCase()]} alt={team.name} className="tp-logo"
              style={{ filter:'drop-shadow(0 2px 8px rgba(0,0,0,0.4))' }}/>
            <div className="tp-bio" style={{ background:"rgba(0,0,0,0.32)", padding:"8px 14px", borderRadius:8, backdropFilter:"blur(4px)" }}>
              <div className="tp-badge" style={{
                borderColor: colors?.accent || 'var(--orange)',
                color: colors?.text || 'var(--text-primary)',
                background: colors ? `${colors.accent}33` : 'transparent',
              }}>{team.abbrev}</div>
              <h1 className="tp-name" style={{ color: colors?.text || 'var(--text-primary)', textShadow:'0 1px 4px rgba(0,0,0,0.3)' }}>{team.name}</h1>
              <div className="tp-mgr" style={{ color: colors ? `${colors.text}99` : 'var(--text-muted)' }}>{team.manager}</div>
            </div>
          </div>
          <div className="tp-header-stats" style={{ background:"rgba(0,0,0,0.32)", padding:"8px 14px", borderRadius:8, backdropFilter:"blur(4px)" }}>
            {[
              { label:'Record',    val:`${record.wins}-${record.losses}`,                                                           cls:'' },
              { label:'Cap Used',  val:`$${capUsed.toFixed(2)}`,                                                                    cls: isOver ? 'tp-red' : isLux ? 'tp-gold' : '' },
              { label:'Cap Space', val: isOver ? `($${Math.abs(capSpace).toFixed(2)})` : `$${capSpace.toFixed(2)}`,                cls: capSpace < 5 ? 'tp-red' : 'tp-green' },
              { label:'SB Budget', val: sbBalance != null ? `$${parseFloat(sbBalance).toFixed(2)}` : '—',                          cls: '' },
              { label:'PS Space',  val:`$${Math.max(0, PS_SALARY_LIMIT - psSalaryUsed).toFixed(2)}`,                               cls: psSalaryOver ? 'tp-red' : '' },
            ].map(s => (
              <div key={s.label} className="tp-hstat">
                <span style={{ fontFamily:'var(--font-ui)', fontSize:9, fontWeight:700, letterSpacing:'0.1em', textTransform:'uppercase', color:'rgba(255,255,255,0.7)', display:'block', marginBottom:2 }}>{s.label}</span>
                <span className={`tp-hs-val ${s.cls}`} style={!s.cls ? { color:'rgba(255,255,255,0.95)' } : {}}>{s.val}</span>
              </div>
            ))}
            <div style={{ display:'flex', alignItems:'center', gap:6, marginTop:8, flexWrap:'wrap' }}>
              <span className={`tp-tax-badge ${isOver ? 'tax-over' : isLux ? 'tax-lux' : 'tax-ok'}`}>
                {isOver ? 'OVER CAP' : isLux ? 'OVER TAX' : 'UNDER TAX'}
              </span>
              {/* Propose Trade — compact, inline with badge, visible on other teams only */}
              {manager?.team_abbrev && manager.team_abbrev !== abbrev?.toUpperCase() && (
                <button
                  onClick={() => navigate(`/trade?teams=${manager.team_abbrev},${abbrev?.toUpperCase()}`)}
                  style={{
                    background: '#e8822a', border: 'none', color: '#000',
                    fontFamily: 'var(--font-ui)', fontSize: 10, fontWeight: 800,
                    letterSpacing: '0.08em', textTransform: 'uppercase',
                    padding: '5px 10px', cursor: 'pointer', whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  ⇄ Propose Trade
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="tp-cap-section" style={{ background:"rgba(0,0,0,0.28)", padding:"6px 14px", borderRadius:6, backdropFilter:"blur(4px)" }}>
          <CapBar capUsed={capUsed} hardCap={hardCap} taxLine={TAX_LINE}/>
          {violations.length > 0 && (
            <div style={{
              marginTop:6, fontFamily:'var(--font-ui)', fontSize:11, fontWeight:800,
              color:'#d94f4f', display:'flex', alignItems:'center', gap:6,
            }}>
              🚨 {violations.length} roster compliance issue{violations.length>1?'s':''} -- see notice
            </div>
          )}
        </div>
      </div>

      <PendingTradesWidget teamAbbrev={manager?.team_abbrev} isAdmin={isAdmin} compact={true}/>
      {abbrev?.toUpperCase() === manager?.team_abbrev && <PendingTradesWidget/>}

      {/* Tabs + save bar */}
      <div className="tp-tabs-wrap">
        <div className="tp-tabs">
          <button className={`tp-tab ${activeTab==='roster'?'tp-tab--active':''}`} onClick={() => setActiveTab('roster')}>Roster</button>
          <button className={`tp-tab ${activeTab==='cap'?'tp-tab--active':''}`} onClick={() => setActiveTab('cap')}>Cap Sheet</button>
          <button className={`tp-tab ${activeTab==='signingbonus'?'tp-tab--active':''}`} onClick={() => setActiveTab('signingbonus')}>Signing Bonus</button>
          <button className={`tp-tab ${activeTab==='injuries'?'tp-tab--active':''}`} onClick={() => setActiveTab('injuries')}>
            Injuries{roster.filter(r=>r.players?.injury_status).length > 0 ? ` (${roster.filter(r=>r.players?.injury_status).length})` : ''}
          </button>
          <button className={`tp-tab ${activeTab==='stats'?'tp-tab--active':''}`} onClick={() => setActiveTab('stats')}>Stats</button>
          <button className={`tp-tab ${activeTab==='picks'?'tp-tab--active':''}`} onClick={() => setActiveTab('picks')}>Draft Picks</button>
          <button className={`tp-tab ${activeTab==='transactions'?'tp-tab--active':''}`} onClick={() => setActiveTab('transactions')}>Transactions</button>
          <button className={`tp-tab ${activeTab==='schedule'?'tp-tab--active':''}`} onClick={() => setActiveTab('schedule')}>Schedule</button>
        </div>
        <div className="tp-tab-right">
          <span className="tp-week-label">Week {currentWeek}</span>
          {saveMsg && <span className="tp-save-msg">{saveMsg}</span>}
          {moveMsg && <span className="tp-save-msg">{moveMsg}</span>}
          {isDirty && canEdit && (
            <>
              <span className="tp-pending-note">{pendingCount} unsaved change{pendingCount !== 1 ? 's' : ''}</span>
              <button className="tp-save-btn" onClick={saveChanges} disabled={saving}>{saving ? 'Saving…' : 'Save Lineup'}</button>
              <button className="tp-cancel-btn" onClick={cancelChanges}>Cancel</button>
            </>
          )}
        </div>
      </div>

      <div className="tp-content">

        {activeTab === 'cap' && <CapSheetPage />}

        {activeTab === 'signingbonus' && <SBTab abbrev={abbrev} />}

        {activeTab === 'roster' && (
          <div className="tp-roster-view">
            {loading ? (
              <div className="tp-loading-sm"><div className="tp-spinner"/><span>Loading roster…</span></div>
            ) : roster.length === 0 ? (
              <div className="tp-empty"><span>No roster data yet</span><p>Rosters populate when contracts are entered</p></div>
            ) : (
              <>
                {/* Starting Lineup */}
                <div className="tp-section-hdr tp-section-lineup">
                  <span>STARTING LINEUP</span>
                  <span className="tp-section-note">1 QB · 2 RB · 3 WR · 1 TE · 1 FLEX — locks at individual game kick-offs</span>
                </div>
                <div className="tp-table-wrap">
                  <table className="tp-table">
                    <TableHeader/>
                    <tbody>
                      {LINEUP_SLOTS.map(slot => {
                        const cid      = lineupAssign[slot.key]
                        const contract = cid ? roster.find(r => (r.id||r.sleeper_id) === cid) : null
                        const dropKey  = `lineup:${slot.key}`
                        const isEligible = dragCard ? getValidTargets(dragCard).has(dropKey) : false
                        if (!contract) return (
                          <EmptySlotRow key={slot.key} slot={slot} canEdit={canEdit}
                            dragCard={dragCard} dragOverKey={dragOverKey} setDragOverKey={setDragOverKey}
                            onAttemptMove={attemptMove} isEligible={isEligible}/>
                        )
                        const sid = contract.players?.sleeper_id || contract.sleeper_id
                        return (
                          <PlayerRow key={slot.key} contract={contract}
                            slotLabel={slot.label}
                            slotColor={POS_COLOR[contract.players?.position] || 'var(--orange)'}
                            lineupAssign={lineupAssign} onMove={handleMove}
                            slotOverride={slotOverrides[contract.id||contract.sleeper_id]}
                            playerStats={stats[sid]} poolStats={poolStatsMap[sid]} isLineupSlot={true}
                            activeRoster={activeRoster} psRoster={psRoster}
                            isLocked={isPlayerLocked(contract)} canEdit={canEdit}
                            opponents={opponents} nflGames={nflGames} defRankings={defRankings} transNewsIds={transNewsIds} onShowNews={showNews}
                            onDrop={setDropTarget}
                            dragCard={dragCard} setDragCard={setDragCard} setDragOverKey={setDragOverKey}
                            dropKey={dropKey} dragOverKey={dragOverKey} onAttemptMove={attemptMove} isEligible={isEligible}/>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="tr-total">
                        <td colSpan={canEdit ? 8 : 7}>LINEUP TOTAL</td>
                        {/* No FPTS total -- a season sum across whoever happens
                            to be starting this week answers nothing. */}
                        <td/>
                        <td className="rtr-stat rtr-stat--ppg">
                          {Object.values(lineupAssign).reduce((s,cid) => {
                            const r = roster.find(x => (x.id||x.sleeper_id) === cid)
                            const sid = r?.players?.sleeper_id || r?.sleeper_id
                            return s + (stats[sid]?.avg || 0)
                          }, 0).toFixed(1)}
                        </td>
                        <td className="rtr-stat rtr-proj">
                          {Object.values(lineupAssign).reduce((s,cid) => {
                            const r = roster.find(x => (x.id||x.sleeper_id) === cid)
                            const sid = r?.players?.sleeper_id || r?.sleeper_id
                            return s + (poolStatsMap[sid]?.proj_pts || 0)
                          }, 0).toFixed(1)}
                        </td>
                        <td/>
                        <td className="rtr-salary">
                          <span className="rtr-sal">
                            ${Object.values(lineupAssign).reduce((s,cid) => {
                              const r = roster.find(x => (x.id||x.sleeper_id) === cid)
                              return s + parseFloat(r?.salary || 0)
                            }, 0).toFixed(2)}
                          </span>
                        </td>
                        <td/>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Bench */}
                <div className="tp-section-hdr tp-section-bench">
                  <span>BENCH ({benchPlayers.length})</span>
                  <span className="tp-section-note">Active roster · Full cap hit · No scoring · shares the 13-man active roster with your starters</span>
                </div>
                <div className={`tp-table-wrap ${dragCard ? (getValidTargets(dragCard).has('bench') ? 'tp-dnd-eligible' : 'tp-dnd-ineligible') : ''} ${dragOverKey==='bench' ? 'tp-dnd-hover' : ''}`}
                  onDragOver={e => { if (dragCard) { e.preventDefault(); setDragOverKey('bench') } }}
                  onDrop={e => { if (dragCard) { e.preventDefault(); attemptMove(dragCard, 'bench') } }}>
                  <table className="tp-table">
                    <TableHeader/>
                    <tbody>
                      {benchPlayers.map((r,i) => (
                        <PlayerRow key={r.id||i} contract={r} slotLabel="Bench" isLocked={isPlayerLocked(r)}
                          slotColor="var(--text-muted)" lineupAssign={lineupAssign}
                          onMove={handleMove}
                          slotOverride={slotOverrides[r.id||r.sleeper_id]}
                          playerStats={stats[r.players?.sleeper_id||r.sleeper_id]} poolStats={poolStatsMap[r.players?.sleeper_id||r.sleeper_id]}
                          isLineupSlot={false} activeRoster={activeRoster}
                          psRoster={psRoster} canEdit={canEdit}
                          opponents={opponents} nflGames={nflGames} defRankings={defRankings} transNewsIds={transNewsIds} onShowNews={showNews}
                          onDrop={setDropTarget}
                          dragCard={dragCard} setDragCard={setDragCard} setDragOverKey={setDragOverKey}
                          dropKey="bench" dragOverKey={dragOverKey} onAttemptMove={attemptMove}
                          isEligible={!!dragCard && (dragCard.id||dragCard.sleeper_id) !== (r.id||r.sleeper_id)}/>
                      ))}
                      {/* Like IR, bench rows carried no dropKey -- the section
                          relied on the wrapper's onDrop. Six open rows (14 active
                          less 8 starters) give IR and PS players somewhere to
                          land, which is what made IR -> bench unreachable. */}
                      {Array.from({length: Math.max(0, 6 - benchPlayers.length)}).map((_,i) => (
                        <EmptyZoneRow key={`ebn${i}`} zoneKey="bench" label="Open bench slot"
                          colorVar="var(--text-muted)" canEdit={canEdit}
                          dragCard={dragCard} dragOverKey={dragOverKey} setDragOverKey={setDragOverKey}
                          onAttemptMove={attemptMove}
                          isEligible={!!dragCard && getValidTargets(dragCard).has('bench')}/>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Practice Squad */}
                <div className="tp-section-hdr tp-section-ps">
                  <span>PRACTICE SQUAD ({psRoster.length}/4)</span>
                  <span className="tp-section-note">
                    50% cap hit · Salary ≤ $20 total ({psSalaryOver && <strong style={{color:'var(--red)'}}>OVER LIMIT</strong>}{!psSalaryOver && `$${psSalaryUsed.toFixed(2)} used`}) · Max 1 QB
                  </span>
                </div>
                <div className={`tp-table-wrap ${dragCard ? (getValidTargets(dragCard).has('ps') ? 'tp-dnd-eligible' : 'tp-dnd-ineligible') : ''} ${dragOverKey==='ps' ? 'tp-dnd-hover' : ''}`}
                  onDragOver={e => { if (dragCard) { e.preventDefault(); setDragOverKey('ps') } }}
                  onDrop={e => { if (dragCard) { e.preventDefault(); attemptMove(dragCard, 'ps') } }}>
                  <table className="tp-table">
                    <TableHeader/>
                    <tbody>
                      {psRoster.map((r,i) => (
                        <PlayerRow key={r.id||i} contract={r} slotLabel="PS" isLocked={isPlayerLocked(r)}
                          slotColor="var(--blue)" lineupAssign={lineupAssign}
                          onMove={handleMove}
                          slotOverride={slotOverrides[r.id||r.sleeper_id]}
                          playerStats={stats[r.players?.sleeper_id||r.sleeper_id]} poolStats={poolStatsMap[r.players?.sleeper_id||r.sleeper_id]}
                          isLineupSlot={false} activeRoster={activeRoster}
                          psRoster={psRoster} canEdit={canEdit}
                          opponents={opponents} nflGames={nflGames} defRankings={defRankings} transNewsIds={transNewsIds} onShowNews={showNews}
                          onDrop={setDropTarget}
                          dragCard={dragCard} setDragCard={setDragCard} setDragOverKey={setDragOverKey}
                          dropKey="ps" dragOverKey={dragOverKey} onAttemptMove={attemptMove}
                          isEligible={!!dragCard && (dragCard.id||dragCard.sleeper_id) !== (r.id||r.sleeper_id)}/>
                      ))}
                      {Array.from({length: Math.max(0, 4 - psRoster.length)}).map((_,i) => (
                        <EmptyZoneRow key={`eps${i}`} zoneKey="ps" label="Open PS slot" colorVar="var(--blue)" canEdit={canEdit}
                          dragCard={dragCard} dragOverKey={dragOverKey} setDragOverKey={setDragOverKey}
                          onAttemptMove={attemptMove}
                          isEligible={!!dragCard && getValidTargets(dragCard).has('ps')}/>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* IR */}
                <div className="tp-section-hdr tp-section-ir">
                  <span>INJURED RESERVE ({irRoster.length})</span>
                  <span className="tp-section-note">50% cap hit · Must have Out/IR/PUP designation · Unlimited slots</span>
                </div>
                <div className={`tp-table-wrap ${dragCard ? (getValidTargets(dragCard).has('ir') ? 'tp-dnd-eligible' : 'tp-dnd-ineligible') : ''} ${dragOverKey==='ir' ? 'tp-dnd-hover' : ''}`}
                  onDragOver={e => { if (dragCard) { e.preventDefault(); setDragOverKey('ir') } }}
                  onDrop={e => { if (dragCard) { e.preventDefault(); attemptMove(dragCard, 'ir') } }}>
                  <table className="tp-table">
                    <TableHeader/>
                    <tbody>
                      {irRoster.map((r,i) => (
                        <PlayerRow key={r.id||i} contract={r} slotLabel="IR" isLocked={isPlayerLocked(r)}
                          slotColor="var(--red)" lineupAssign={lineupAssign}
                          onMove={handleMove}
                          slotOverride={slotOverrides[r.id||r.sleeper_id]}
                          playerStats={stats[r.players?.sleeper_id||r.sleeper_id]} poolStats={poolStatsMap[r.players?.sleeper_id||r.sleeper_id]}
                          isLineupSlot={false} activeRoster={activeRoster}
                          psRoster={psRoster} canEdit={canEdit}
                          opponents={opponents} nflGames={nflGames} defRankings={defRankings} transNewsIds={transNewsIds} onShowNews={showNews}
                          onDrop={setDropTarget}
                          dragCard={dragCard} setDragCard={setDragCard} setDragOverKey={setDragOverKey}
                          dropKey="ir" dragOverKey={dragOverKey} onAttemptMove={attemptMove}
                          isEligible={!!dragCard && (dragCard.id||dragCard.sleeper_id) !== (r.id||r.sleeper_id)}/>
                      ))}
                      {/* IR rows carried no dropKey or onAttemptMove -- the whole
                          section was a drop target via the wrapper's onDrop, so
                          with drag gone there was nothing in IR to tap at all.
                          An open row always renders, since IR is unlimited. */}
                      <EmptyZoneRow zoneKey="ir" label={irRoster.length ? 'Open IR slot' : 'No players on injured reserve'}
                        colorVar="var(--red)" canEdit={canEdit}
                        dragCard={dragCard} dragOverKey={dragOverKey} setDragOverKey={setDragOverKey}
                        onAttemptMove={attemptMove}
                        isEligible={!!dragCard && getValidTargets(dragCard).has('ir')}/>
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'injuries' && (() => {
          const injured = roster.filter(r => r.players?.injury_status)
          if (!injured.length) return (
            <div className="tp-empty tp-empty--good"><span>✓ No injuries reported</span><p>All players healthy</p></div>
          )
          return (
            <div className="tp-table-wrap" style={{marginTop:16}}>
              <table className="tp-table">
                <thead><tr>
                  <th colSpan={2} className="th-player">Player</th>
                  <th>Injury</th><th>Slot</th><th className="th-salary">Salary</th><th>IR Eligible</th>
                </tr></thead>
                <tbody>
                  {injured.map((r,i) => {
                    const p   = r.players || {}
                    const sid = p.sleeper_id || r.sleeper_id
                    const slot = r.roster_slots?.[0]?.slot_type || 'active'
                    const irOk = isIREligible(p.injury_status)
                    return (
                      <tr key={i} className="rtr">
                        <td className="rtr-slot"><span className="rtr-slot-label" style={{borderLeftColor:POS_COLOR[p.position]||'var(--border)'}}>{p.position}</span></td>
                        <td className="rtr-player">
                          <div className="rtr-player-link">
                            <img src={headshotUrl(sid)} alt="" className="rtr-headshot" onError={e=>e.target.style.opacity=0}/>
                            <div className="rtr-pinfo">
                              <PlayerLink playerId={sid} className="rtr-pname">{p.full_name}</PlayerLink>
                              <div className="rtr-pmeta">
                                <span className="rtr-pos" style={{color:POS_COLOR[p.position]}}>{p.position}</span>
                                <span className="rtr-nfl">{p.nfl_team}</span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td><InjuryBadge status={p.injury_status} onClick={() => showNews(sid, p.full_name, 'health')}/></td>
                        <td style={{fontFamily:'var(--font-ui)',fontSize:12,color:'var(--text-muted)'}}>{slot.toUpperCase()}</td>
                        <td className="rtr-salary"><span className="rtr-sal">${parseFloat(r.salary||0).toFixed(2)}</span></td>
                        <td>{irOk
                          ? <span style={{color:'var(--green)',fontFamily:'var(--font-ui)',fontSize:11,fontWeight:700}}>✓ ELIGIBLE</span>
                          : <span style={{color:'var(--red)',fontFamily:'var(--font-ui)',fontSize:11,fontWeight:700}}>✗ NOT ELIGIBLE</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        })()}

        {/* ── STATS TAB ── */}
        {activeTab === 'stats' && (
          <div className="tp-stats-tab" style={{marginTop:16}}>
            <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:14,flexWrap:'wrap'}}>
              <div className="tp-pos-tabs" style={{display:'flex',gap:4}}>
                {['ALL','QB','RB','WR','TE'].map(pos => (
                  <button key={pos}
                    className={`tp-tab-sm ${statsPosFilter===pos?'tp-tab-sm--active':''}`}
                    onClick={() => setStatsPosFilter(pos)}
                    style={{
                      fontFamily:'var(--font-ui)', fontSize:11, fontWeight:700, padding:'5px 12px',
                      border:'1px solid var(--border-bright)', background: statsPosFilter===pos?(POS_COLOR[pos]||'var(--orange)'):'transparent',
                      color: statsPosFilter===pos?'#fff':'var(--text-muted)', cursor:'pointer',
                    }}>{pos}</button>
                ))}
              </div>
              <select value={statsSeason} onChange={e=>setStatsSeason(parseInt(e.target.value))}
                style={{fontFamily:'var(--font-ui)',fontSize:12,padding:'5px 10px',border:'1px solid var(--border-bright)',background:'var(--bg1)'}}>
                {Array.from({length:6},(_,i)=>CURRENT_SEASON-i).map(y=>(
                  <option key={y} value={y}>{y} Season</option>
                ))}
              </select>
            </div>

            {statsLoading && <div className="tp-empty"><span>Loading stats…</span></div>}
            {!statsLoading && (() => {
              const rows = roster
                .map(r => ({ r, p: r.players || {}, sid: r.players?.sleeper_id || r.sleeper_id, st: teamStatsMap[r.players?.sleeper_id || r.sleeper_id] }))
                .filter(({ p }) => statsPosFilter==='ALL' || p.position===statsPosFilter)
                .sort((a,b) => {
                  const av = a.st?.[statsSortKey] ?? -1
                  const bv = b.st?.[statsSortKey] ?? -1
                  return statsSortDir==='desc' ? bv-av : av-bv
                })

              function SortTh({ label, k }) {
                const active = statsSortKey===k
                return (
                  <th onClick={() => { if(active) setStatsSortDir(d=>d==='desc'?'asc':'desc'); else { setStatsSortKey(k); setStatsSortDir('desc') } }}
                    style={{cursor:'pointer',userSelect:'none'}}>
                    {label}{active?(statsSortDir==='desc'?' ↓':' ↑'):''}
                  </th>
                )
              }

              if (!rows.length) return <div className="tp-empty"><span>No stats recorded for {statsSeason}.</span></div>

              return (
                <div className="tp-table-wrap">
                  <table className="tp-table">
                    <thead><tr>
                      <th colSpan={2} className="th-player">Player</th>
                      <th>NFL</th>
                      <SortTh label="FPTS" k="fantasy_pts"/>
                      <SortTh label="PTS/G" k="pts_pg"/>
                      <SortTh label="GMS" k="games"/>
                      <th>POS RK</th>
                    </tr></thead>
                    <tbody>
                      {rows.map(({ p, sid, st }, i) => (
                        <tr key={sid||i} className="rtr">
                          <td className="rtr-slot"><span className="rtr-slot-label" style={{borderLeftColor:POS_COLOR[p.position]||'var(--border)'}}>{p.position}</span></td>
                          <td className="rtr-player">
                            <div className="rtr-player-link">
                              <img src={headshotUrl(sid)} alt="" className="rtr-headshot" onError={e=>e.target.style.opacity=0}/>
                              <div className="rtr-pinfo">
                                <PlayerLink playerId={sid} className="rtr-pname">{p.full_name}</PlayerLink>
                              </div>
                            </div>
                          </td>
                          <td style={{fontFamily:'var(--font-ui)',fontSize:12}}>{p.nfl_team || 'FA'}</td>
                          <td style={{fontFamily:'var(--font-ui)',fontSize:13,fontWeight:700,color:'var(--orange)'}}>{st?.fantasy_pts!=null?st.fantasy_pts.toFixed(1):'—'}</td>
                          <td style={{fontFamily:'var(--font-ui)',fontSize:13}}>{st?.pts_pg!=null?st.pts_pg.toFixed(1):'—'}</td>
                          <td style={{fontFamily:'var(--font-ui)',fontSize:12,color:'var(--text-muted)'}}>{st?.games ?? '—'}</td>
                          <td style={{fontFamily:'var(--font-ui)',fontSize:12}}>{st?.pos_rank ? `${p.position}${st.pos_rank}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            })()}
          </div>
        )}

        {/* ── DRAFT PICKS TAB ── */}
        {activeTab === 'picks' && (
          <div className="tp-picks-tab" style={{marginTop:16}}>
            {picksLoading && <div className="tp-empty"><span>Loading draft picks…</span></div>}
            {!picksLoading && (
              <>
                <div className="tp-section-label" style={{fontFamily:'var(--font-ui)',fontSize:12,fontWeight:800,letterSpacing:'0.1em',textTransform:'uppercase',color:'var(--text-muted)',margin:'8px 0'}}>
                  Owned Picks
                </div>
                {!ownedPicks.length ? (
                  <div className="tp-empty"><span>No future draft picks on record.</span></div>
                ) : (
                  <div className="tp-table-wrap">
                    <table className="tp-table">
                      <thead>
                        <tr>
                          <th>Season</th><th>Round</th><th>Pick</th><th>Origin</th>
                          {pickYearCols.map(y => <th key={y}>{y}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {ownedPicks.map(p => {
                          const pc = p.projected_contract
                          const faYear = pc ? p.season + pc.years : null
                          const faBadgeClass = pc
                            ? (pc.rfa_round ? `tp-fa-rfa tp-fa-rfa-${pc.rfa_round}` : 'tp-fa-ufa')
                            : ''
                          const faBadgeText = pc
                            ? (pc.rfa_round ? `RFA (${pc.rfa_round === 1 ? '1st' : '2nd'})` : 'UFA')
                            : ''
                          return (
                            <tr key={p.id} className="rtr">
                              <td style={{fontFamily:'var(--font-ui)',fontWeight:700}}>{p.season}</td>
                              <td style={{fontFamily:'var(--font-ui)'}}>Round {p.round}</td>
                              <td style={{fontFamily:'var(--font-ui)',color:'var(--text-muted)'}}>{p.pick_number ?? 'TBD'}</td>
                              <td style={{fontFamily:'var(--font-ui)',fontSize:12,color:'var(--text-muted)'}}>
                                {p.original_team_abbrev === abbrev?.toUpperCase() ? '—' : `via ${p.original_team_abbrev}`}
                              </td>
                              {pickYearCols.map((y, i) => {
                                if (pc && y === faYear) {
                                  return (
                                    <td key={y}>
                                      <span className={`tp-fa-badge ${faBadgeClass}`}>{faBadgeText}</span>
                                    </td>
                                  )
                                }
                                if (!pc || y < p.season || y >= faYear) {
                                  return <td key={y} style={{color:'var(--text-muted)'}}>—</td>
                                }
                                const yearIdx = y - p.season
                                const isNG = yearIdx >= pc.guaranteed_years
                                const sal = pc.salaries[yearIdx]
                                return (
                                  <td key={y} style={{fontFamily:'var(--font-ui)', color: isNG ? 'var(--purple)' : 'var(--orange)'}}>
                                    ${sal.toFixed(2)}
                                  </td>
                                )
                              })}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="tp-section-label" style={{fontFamily:'var(--font-ui)',fontSize:12,fontWeight:800,letterSpacing:'0.1em',textTransform:'uppercase',color:'var(--text-muted)',margin:'20px 0 8px'}}>
                  Draft History
                </div>
                {!pickHistory.length ? (
                  <div className="tp-empty"><span>No completed draft selections yet.</span></div>
                ) : (
                  <div className="tp-table-wrap">
                    <table className="tp-table">
                      <thead><tr><th>Season</th><th>Round</th><th>Pick</th><th colSpan={2} className="th-player">Player Selected</th></tr></thead>
                      <tbody>
                        {pickHistory.map(p => (
                          <tr key={p.id} className="rtr">
                            <td style={{fontFamily:'var(--font-ui)',fontWeight:700}}>{p.season}</td>
                            <td style={{fontFamily:'var(--font-ui)'}}>Round {p.round}</td>
                            <td style={{fontFamily:'var(--font-ui)',color:'var(--text-muted)'}}>{p.pick_number}</td>
                            <td colSpan={2} className="rtr-player">
                              {p.used_on_player ? (
                                <PlayerLink playerId={p.used_on_player} className="rtr-pname">
                                  {historyNames[p.used_on_player] || p.used_on_player}
                                </PlayerLink>
                              ) : <span style={{color:'var(--text-muted)'}}>—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── TRANSACTIONS TAB ── */}
        {activeTab === 'transactions' && (
          <div className="tp-transactions-tab" style={{marginTop:16}}>
            <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:14}}>
              <select value={txSeason} onChange={e=>setTxSeason(e.target.value)}
                style={{fontFamily:'var(--font-ui)',fontSize:12,padding:'5px 10px',border:'1px solid var(--border-bright)',background:'var(--bg1)'}}>
                {Array.from({length:5},(_,i)=>CURRENT_SEASON-i).map(y=>(
                  <option key={y} value={y}>{y} Season</option>
                ))}
                <option value="all">All Time</option>
              </select>
            </div>

            {txLoading && <div className="tp-empty"><span>Loading transactions…</span></div>}
            {!txLoading && !transactions.length && (
              <div className="tp-empty"><span>No transactions recorded for this period.</span></div>
            )}
            {!txLoading && transactions.length > 0 && (
              <div className="tp-tx-list">
                {transactions.map((t,i) => {
                  const players = (t.assets||[]).filter(a => a.player)
                  const desc = describeTeamPageTx(t)
                  return (
                  <div key={t.id||i} style={{
                    padding:'10px 14px', borderBottom:'1px solid var(--border)',
                    fontFamily:'var(--font-ui)',
                  }}>
                    <div style={{display:'flex',alignItems:'center',gap:12,marginBottom: players.length ? 6 : 0}}>
                      <span style={{
                        fontSize:9, fontWeight:800, letterSpacing:'0.06em', textTransform:'uppercase',
                        padding:'2px 7px', border:'1px solid var(--border-bright)', color:'var(--text-muted)',
                        whiteSpace:'nowrap', flexShrink:0,
                      }}>{(t.type||'').replace(/_/g,' ')}</span>
                      <span style={{flex:1,fontSize:13,color:'var(--text-primary)'}}>{desc}</span>
                      <span style={{fontSize:11,color:'var(--text-muted)',whiteSpace:'nowrap'}}>
                        {t.transaction_date ? new Date(t.transaction_date).toLocaleDateString() : ''}
                      </span>
                    </div>
                    {/* Player cards for anyone mentioned in this transaction */}
                    {players.length > 0 && (
                      <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',paddingLeft:4}}>
                        {players.map(a => (
                          <div key={a.player.sleeper_id} style={{display:'flex',alignItems:'center',gap:6}}>
                            <img
                              src={`https://sleepercdn.com/content/nfl/players/thumb/${a.player.sleeper_id}.jpg`}
                              alt=""
                              style={{width:24,height:24,objectFit:'cover',objectPosition:'top',borderRadius:3,background:'var(--bg3)'}}
                              onError={e=>e.target.style.opacity=0}
                            />
                            <PlayerLink playerId={a.player.sleeper_id} style={{fontSize:12,fontWeight:600}}>
                              {a.player.full_name || a.player.sleeper_id}
                            </PlayerLink>
                            {a.player.position && (
                              <span style={{fontSize:10,fontWeight:700,color:POS_COLOR[a.player.position]||'var(--text-muted)'}}>
                                {a.player.position}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )})}
              </div>
            )}
          </div>
        )}

      </div>

        {/* ── SCHEDULE TAB ── */}
        {activeTab === 'schedule' && (
          <div className="tp-schedule-tab" style={{marginTop:16}}>
            {schedTabLoading && <div className="tp-empty"><span>Loading schedule…</span></div>}
            {!schedTabLoading && (() => {
              if (!teamMatchups.length) return (
                <div className="tp-empty"><span>No schedule data found.</span></div>
              )

              // Compute running record as we walk through weeks
              let wins = 0, losses = 0

              return (
                <div className="tp-table-wrap">
                  <table className="tp-table">
                    <thead>
                      <tr>
                        <th style={{width:50}}>WK</th>
                        <th>OPP</th>
                        <th style={{width:40}}>H/A</th>
                        <th style={{width:60}}>RESULT</th>
                        <th style={{width:70}}>PF</th>
                        <th style={{width:70}}>PA</th>
                        <th style={{width:80}}>RECORD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {teamMatchups.map((m, i) => {
                        const isHome   = m.home_team === abbrev?.toUpperCase()
                        const opp      = isHome ? m.away_team : m.home_team
                        const oppTeam  = TEAMS?.find(t => t.abbrev === opp)
                        const pf       = parseFloat(isHome ? (m.home_score||0) : (m.away_score||0))
                        const pa       = parseFloat(isHome ? (m.away_score||0) : (m.home_score||0))
                        const isFinal  = m.status === 'final'
                        const isLive   = m.status === 'in_progress' || m.status === 'live'
                        const isPlayoff = m.week > 14
                        const won      = isFinal && pf > pa
                        const lost     = isFinal && pf < pa

                        if (won)  wins++
                        if (lost) losses++

                        const weekLabel = m.week === 15 ? 'R1' : m.week === 16 ? 'SF' : m.week === 17 ? 'CHMP' : m.week

                        return (
                          <tr key={m.id} className="rtr" style={isPlayoff ? {background:'var(--bg2)'} : {}}>
                            <td style={{fontFamily:'var(--font-ui)',fontWeight:700,fontSize:13}}>
                              {isPlayoff ? (
                                <span style={{color:'var(--orange)'}}>{weekLabel}</span>
                              ) : weekLabel}
                            </td>
                            <td>
                              <div style={{display:'flex',alignItems:'center',gap:8}}>
                                {opp !== 'TBD' && LOGOS?.[opp] && (
                                  <img src={LOGOS[opp]} alt={opp} style={{width:24,height:24,objectFit:'contain'}}/>
                                )}
                                <div>
                                  <div style={{fontFamily:'var(--font-ui)',fontWeight:700,fontSize:13}}>
                                    {oppTeam?.name || opp}
                                  </div>
                                  {oppTeam?.manager && (
                                    <div style={{fontFamily:'var(--font-ui)',fontSize:10,color:'var(--text-muted)'}}>
                                      {oppTeam.manager}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td style={{fontFamily:'var(--font-ui)',fontSize:11,color:'var(--text-muted)',textAlign:'center'}}>
                              {isHome ? 'H' : 'A'}
                            </td>
                            <td style={{textAlign:'center'}}>
                              {isFinal ? (
                                <span style={{
                                  fontFamily:'var(--font-ui)', fontWeight:800, fontSize:13,
                                  color: won ? 'var(--green,#3dba6e)' : 'var(--red,#d94f4f)'
                                }}>{won ? 'W' : 'L'}</span>
                              ) : isLive ? (
                                <span style={{color:'var(--orange)',fontWeight:700,fontSize:11}}>LIVE</span>
                              ) : (
                                <span style={{color:'var(--text-muted)',fontSize:11}}>–</span>
                              )}
                            </td>
                            <td style={{fontFamily:'var(--font-ui)',fontSize:13,fontWeight: isFinal?600:400,color: won?'var(--green,#3dba6e)': isFinal?'var(--red,#d94f4f)':'var(--text-muted)'}}>
                              {isFinal || isLive ? pf.toFixed(2) : '—'}
                            </td>
                            <td style={{fontFamily:'var(--font-ui)',fontSize:13,color:'var(--text-muted)'}}>
                              {isFinal || isLive ? pa.toFixed(2) : '—'}
                            </td>
                            <td style={{fontFamily:'var(--font-ui)',fontSize:12,color:'var(--text-muted)'}}>
                              {isFinal ? `${wins}-${losses}` : '—'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )
            })()}
          </div>
        )}

      {newsModal && (
        <NewsCard
          sleeperId={newsModal.sleeperId}
          playerName={newsModal.name}
          defaultTab={newsModal.tab}
          onClose={() => setNewsModal(null)}
        />
      )}

      {dropTarget && (
        <DropConfirmModal
          contract={dropTarget}
          teamAbbrev={abbrev}
          onClose={() => setDropTarget(null)}
          onDropped={() => window.location.reload()}
        />
      )}
    </div>
  )
}
