import { ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { modeInfo, rpc, supabase } from '../lib'
import type { Mode, Profile, Rating } from '../lib'
import { TOURNAMENT, tournamentPhase } from '../anniversary'
import type { TournamentRow } from '../anniversary'
import { Avatar, MIN_RANKED_GAMES, MODE_CARD, ModeChips, PlayerName, formatRating, useBlue } from '../ui'

// Top three as player cards with the rank as the corner index; everyone else as ledger rows.
export function Standings({
  ratings,
  names,
  me,
  mode,
}: {
  ratings: Rating[]
  names: Record<string, string>
  me: string
  mode: Mode
}) {
  const card = MODE_CARD[mode],
    who = (r: Rating) => names[r.user_id] || 'Player'
  // Blue theme: one white list card, no podium.
  if (useBlue())
    return (
      <ol className="listCard">
        {ratings.map((r, i) => (
          <li key={r.user_id} className={`rankRow ${r.user_id === me ? 'mine' : ''}`}>
            <span className="position" aria-hidden="true">
              {i + 1}
            </span>
            <Avatar id={r.user_id} name={who(r)} me={me} />
            <span className="rowText">
              <b>
                <PlayerName id={r.user_id} name={who(r)} />
                {r.user_id === me && ' (you)'}
              </b>
              <small>
                {r.games} games · {r.losses} losses{r.games < MIN_RANKED_GAMES && ' · provisional'}
              </small>
            </span>
            <span className="rowValue">{formatRating(r.rating)}</span>
          </li>
        ))}
      </ol>
    )
  return (
    <>
      <ol className="podium">
        {ratings.slice(0, 3).map((r, i) => (
          <li key={r.user_id} className={`seat podiumCard ${r.user_id === me ? 'mine' : ''}`}>
            <span className={`cornerIndex ${card.red ? 'red' : ''}`} aria-hidden="true">
              {i + 1}
              <br />
              {card.suit}
            </span>
            {r.user_id === me && <span className="seatYou">you</span>}
            <span className="seatInitials" aria-hidden="true">
              {who(r).slice(0, 2).toUpperCase()}
            </span>
            <b className="seatName" title={who(r)}>
              <PlayerName id={r.user_id} name={who(r)} />
            </b>
            <span className="podiumRating">{formatRating(r.rating)}</span>
            <span className="seatMeta">
              {r.games} {r.games === 1 ? 'game' : 'games'}
              {r.games < MIN_RANKED_GAMES && ' · provisional'}
            </span>
          </li>
        ))}
      </ol>
      {ratings.length > 3 && (
        <ol className="rankList" start={4}>
          {ratings.slice(3).map((r, i) => (
            <li key={r.user_id} className={`rankRow ${r.user_id === me ? 'mine' : ''}`}>
              <span className="position" aria-hidden="true">
                {i + 4}
              </span>
              <span className="playerAvatar" aria-hidden="true">
                {who(r).slice(0, 2).toUpperCase()}
              </span>
              <span className="rankName">
                <strong>
                  <PlayerName id={r.user_id} name={who(r)} />
                  {r.user_id === me && <span className="youTag">you</span>}
                </strong>
                <small>
                  {r.games} games · {r.losses} losses{r.games < MIN_RANKED_GAMES && ' · provisional'}
                </small>
              </span>
              <span className="rankScore">{formatRating(r.rating)}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  )
}

export function LeaderboardScreen({ me }: { me: string }) {
  const [mode, setMode] = useState<Mode>('natural'),
    [ratings, setRatings] = useState<Rating[]>([]),
    [users, setUsers] = useState<Record<string, Profile>>({}),
    [loading, setLoading] = useState(true)
  useEffect(() => {
    let live = true
    setLoading(true)
    void (async () => {
      const { data, error } = await supabase
        .from('ratings')
        .select('*')
        .eq('mode', mode)
        .gte('games', MIN_RANKED_GAMES)
        .order('rating', { ascending: false })
        .limit(100)
      if (error) throw error
      const scores = (data || []) as Rating[]
      const { data: p } = scores.length
        ? await supabase
            .from('profiles')
            .select('*')
            .in(
              'id',
              scores.map(r => r.user_id),
            )
        : { data: [] }
      if (live) {
        setRatings(scores)
        setUsers(Object.fromEntries(((p || []) as Profile[]).map(x => [x.id, x])))
        setLoading(false)
      }
    })().catch(console.error)
    return () => {
      live = false
    }
  }, [mode])
  const names = useMemo(() => Object.fromEntries(Object.values(users).map(u => [u.id, u.username])), [users])
  return (
    <div className="stack page pageEntry">
      <header className="pageHead">
        <h1>Rankings</h1>
        <p>
          Everyone starts at 1,200, and each game mode has its own standings. You appear after{' '}
          {MIN_RANKED_GAMES} games in a mode.
        </p>
      </header>
      {tournamentPhase() === 'live' && <TournamentSection me={me} />}
      <ModeChips mode={mode} setMode={setMode} />
      <section aria-label={`${modeInfo(mode).name} standings`}>
        {loading ? (
          <p className="emptyNote">Loading…</p>
        ) : ratings.length === 0 ? (
          <p className="emptyNote">
            Nobody has played {MIN_RANKED_GAMES} {modeInfo(mode).name} games yet. Start a table and play.
          </p>
        ) : (
          <Standings ratings={ratings} names={names} me={me} mode={mode} />
        )}
      </section>
      {tournamentPhase() === 'over' && <PastTournaments me={me} />}
    </div>
  )
}

/** Finished tournaments, folded away under a small button at the bottom of Rankings. */
function PastTournaments({ me }: { me: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="stack sm pastTournaments">
      <button
        className="linkButton"
        aria-expanded={open}
        aria-controls="past-tournaments"
        onClick={() => setOpen(o => !o)}
      >
        {open ? 'Hide past tournaments' : 'Show past tournaments'}
        <ChevronDown size={18} className={open ? 'flip' : ''} aria-hidden="true" />
      </button>
      {open && (
        <div id="past-tournaments">
          <TournamentSection me={me} />
        </div>
      )}
    </section>
  )
}

/** The anniversary tournament (26–27 Nov): live standings, then the final result. */
function TournamentSection({ me }: { me: string }) {
  const [phase] = useState(() => tournamentPhase()),
    [rows, setRows] = useState<TournamentRow[] | null>(null)
  useEffect(() => {
    if (phase !== 'live' && phase !== 'over') return
    let live = true
    const load = () =>
      rpc<TournamentRow[]>('tournament_standings')
        .then(r => {
          if (live) setRows(r || [])
        })
        .catch(console.error)
    void load()
    // Live standings move with every vote; refresh while the screen is open.
    const id = phase === 'live' ? setInterval(load, 20000) : undefined
    return () => {
      live = false
      clearInterval(id)
    }
  }, [phase])
  if (phase === 'hidden' || phase === 'soon') return null
  const ranked = (rows || []).filter(r => r.qualified),
    waiting = (rows || []).filter(r => !r.qualified),
    names = Object.fromEntries((rows || []).map(r => [r.user_id, r.username])),
    asRatings: Rating[] = ranked.map(r => ({ ...r, rating: Number(r.rating), mode: TOURNAMENT.mode }))
  return (
    <section className="tournament stack sm" aria-labelledby="tournament-title">
      <div className="tournamentHead">
        <h2 id="tournament-title">
          {phase === 'live' ? 'Anniversary tournament' : 'Anniversary tournament · final'}
        </h2>
        <p>
          {modeInfo(TOURNAMENT.mode).name} games on 26–27 November count, and everyone takes part. The
          tournament has its own rating, starting at {TOURNAMENT.start}; your normal rating changes as usual.
          Play {TOURNAMENT.minGames} games to be ranked.{' '}
          {phase === 'live'
            ? 'Whoever leads at midnight on the 27th wins a deck of cards.'
            : ranked[0]
              ? `${ranked[0].username} wins the deck of cards.`
              : 'Nobody played enough games to win.'}
        </p>
      </div>
      {rows === null ? (
        <p className="emptyNote">Loading…</p>
      ) : ranked.length === 0 ? (
        <p className="emptyNote">Nobody has played {TOURNAMENT.minGames} tournament games yet.</p>
      ) : (
        <Standings ratings={asRatings} names={names} me={me} mode={TOURNAMENT.mode} />
      )}
      {waiting.length > 0 && (
        <p className="fieldHint">
          Not ranked yet:{' '}
          {waiting
            .map(
              r => `${r.username}${r.user_id === me ? ' (you)' : ''} (${TOURNAMENT.minGames - r.games} more)`,
            )
            .join(', ')}
        </p>
      )}
    </section>
  )
}
