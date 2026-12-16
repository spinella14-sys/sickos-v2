import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user,    setUser]    = useState(undefined) // undefined = loading, null = logged out
  const [manager, setManager] = useState(null)      // managers table row
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null)
      if (session?.user) fetchManager(session.user.id)
      else setLoading(false)
    })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
      if (session?.user) fetchManager(session.user.id)
      else { setManager(null); setLoading(false) }
    })

    return () => subscription.unsubscribe()
  }, [])

  async function fetchManager(userId) {
    const { data } = await supabase
      .from('managers')
      .select('*, teams(name, abbrev)')
      .eq('id', userId)
      .single()
    // is_active is a real gate, not a label. It existed on managers and was
    // read nowhere, so deactivating someone looked like it removed them and
    // changed nothing -- and team_abbrev is NOT NULL, so there was no way to
    // detach a manager from their team either. A deactivated manager now gets
    // no team and no admin rights even with a valid session.
    setManager(data?.is_active === false ? null : (data || null))
    setLoading(false)
  }

  async function signIn(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    return data
  }

  async function signOut() {
    await supabase.auth.signOut()
    setUser(null)
    setManager(null)
  }

  const isAdmin = manager?.is_admin === true
  const teamAbbrev = manager?.team_abbrev || null

  // Winter Mode: this team's season is over, so its roster is locked until
  // July 15. The server refuses the writes regardless -- this exists so the
  // UI can say so up front instead of letting a manager find out from a 403.
  const [winterMode, setWinterMode] = useState({ frozen: false, season: null })
  useEffect(() => {
    if (!teamAbbrev) { setWinterMode({ frozen: false, season: null }); return }
    const API = import.meta.env.VITE_API_URL || 'http://localhost:3001/api'
    fetch(`${API}/teams/${teamAbbrev}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const yr = d?.winter_mode_season || null
        // Thaw is midnight Eastern on July 15 of the following year -- the
        // same rule the server applies, so the two cannot disagree.
        const frozen = !!yr && Date.now() < Date.UTC(yr + 1, 6, 15, 4)
        setWinterMode({ frozen, season: yr })
      })
      .catch(() => {})
  }, [teamAbbrev])

  return (
    <AuthContext.Provider value={{ user, manager, loading, isAdmin, teamAbbrev, winterMode, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
