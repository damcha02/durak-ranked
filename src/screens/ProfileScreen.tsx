import { ChevronDown, LogOut } from 'lucide-react'
import { useContext, useEffect, useState } from 'react'
import { RATING_MODES, date, errorMessage, modeGames, modeInfo, perModeRatings, rpc, supabase } from '../lib'
import type { Mode, Profile, Rating } from '../lib'
import { streakLabel, streakPenaltyNext } from '../lossStreak'
import type { RatedGame } from '../ratingChart'
import { RatingChart } from '../RatingChart'
import { THEMES } from '../theme'
import { BADGES, knownBadges } from '../anniversary'
import {
  Avatar,
  Button,
  MODE_CARD,
  MiniModeCard,
  ModeChips,
  PlayerName,
  REPUTATION_WINDOW,
  Badges,
  Stars,
  ThemeContext,
  dateTime,
  formatRating,
  signed,
  useReputation,
} from '../ui'
import type { Action } from '../ui'

type RepEvent = {
  game_id: string
  finalized_at: string
  mode: Mode
  kind: 'denied_loss' | 'backed_overturned'
}
const REP_EVENT_TEXT: Record<RepEvent['kind'], string> = {
  denied_loss: 'Voted for someone else in a game you lost',
  backed_overturned: 'Named the loser of a game that was later reversed',
}

type TableMate = {
  user_id: string
  username: string
  games: number
  losses: number
  expected_losses: number | string
}

const MIN_TABLE_GAMES = 5

// Seats in Online games (public.my_seat_stats): the player before you attacks you, you attack the
// player after you, and in a 4 player game the player opposite is your alliance partner. For the
// alliance, a game is lost when either of you is the Durak (fair share: 2 of 4).
type SeatRow = {
  relation: 'before' | 'after' | 'opposite'
  user_id: string
  username: string
  games: number
  losses: number
  their_losses: number
  team_losses: number
  expected_losses: number | string
  expected_team_losses: number | string
}
const SEATS = [
  { id: 'before', pick: 'Worst neighbour before you', list: 'Before you', hint: 'attacks you' },
  { id: 'after', pick: 'Worst neighbour after you', list: 'After you', hint: 'you attack them' },
  {
    id: 'opposite',
    pick: 'Best alliance partner',
    list: 'Opposite you',
    hint: 'your partner in 4-player games',
  },
] as const
const MIN_SEAT_GAMES = 3
const seatLost = (r: SeatRow) => (r.relation === 'opposite' ? r.team_losses : r.losses)
const seatFair = (r: SeatRow) =>
  Number(r.relation === 'opposite' ? r.expected_team_losses : r.expected_losses)
/** Percentage points by which the losses in this seat exceed the fair share, like tableEffect. */
const seatEffect = (r: SeatRow) => (100 * (seatLost(r) - seatFair(r))) / r.games

/** Percentage points by which your loss rate with this player at the table exceeds your fair share. */
const tableEffect = (m: TableMate) => (100 * (m.losses - Number(m.expected_losses))) / m.games

export function ProfileScreen({
  me,
  profile,
  action,
  reload,
  showChances,
  setShowChances,
}: {
  me: string
  profile: Profile | null
  action: Action
  reload: () => Promise<void>
  showChances: boolean
  setShowChances: (show: boolean) => void
}) {
  const { theme, setTheme } = useContext(ThemeContext),
    blue = theme === 'blue'
  const [name, setName] = useState(profile?.username || ''),
    [ratings, setRatings] = useState<Rating[]>([]),
    [admissions, setAdmissions] = useState(0),
    [ledger, setLedger] = useState<{ game_id: string; delta: number; recorded_at: string; mode: Mode }[]>([])
  const [accountEmail, setAccountEmail] = useState(''),
    [oldPassword, setOldPassword] = useState(''),
    [nextPassword, setNextPassword] = useState(''),
    [accountNotice, setAccountNotice] = useState('')
  useEffect(() => {
    let live = true
    void supabase.auth
      .getUser()
      .then(({ data }) => {
        if (live) setAccountEmail(data.user?.email || '')
      })
      .catch(console.error)
    return () => {
      live = false
    }
  }, [me])
  useEffect(() => {
    if (profile) setName(profile.username)
  }, [profile?.username])
  useEffect(() => {
    void (async () => {
      const [{ data: r }, { count }, { data: ll }] = await Promise.all([
        supabase.from('ratings').select('*').eq('user_id', me),
        supabase.from('honesty_events').select('*', { count: 'exact', head: true }).eq('user_id', me),
        supabase
          .from('rating_ledger')
          .select('game_id,delta,recorded_at,mode')
          .eq('user_id', me)
          .order('recorded_at', { ascending: false })
          .limit(200),
      ])
      setRatings((r || []) as Rating[])
      setAdmissions(count || 0)
      setLedger((ll || []) as { game_id: string; delta: number; recorded_at: string; mode: Mode }[])
    })()
  }, [me])
  const played = perModeRatings(ratings),
    total = played.reduce((s, r) => s + r.games, 0),
    who = profile?.username || ''
  // Rating over time, one rating at a time (the Total first), from the server's replay-ordered history.
  const [chartMode, setChartMode] = useState<Mode | null>(null),
    [chart, setChart] = useState<{ mode: Mode; games: RatedGame[] } | null>(null),
    [chartError, setChartError] = useState('')
  useEffect(() => {
    if (!chartMode && ratings.length) setChartMode('total')
  }, [ratings, chartMode])
  useEffect(() => {
    if (!chartMode) return
    let live = true
    setChartError('')
    rpc<RatedGame[]>('my_rating_history', { p_mode: chartMode })
      .then(games => {
        if (live) setChart({ mode: chartMode, games })
      })
      .catch(e => {
        if (live) setChartError(errorMessage(e))
      })
    return () => {
      live = false
    }
  }, [chartMode, me])
  // In words, which games the statistics count: "Physical and Online" for the Total.
  const statsGames = modeGames(chartMode || 'total')
  // the games of the selected rating (the Total counts Physical and Online together)
  const statsRating = ratings.find(r => r.mode === (chartMode || 'total')),
    statsTotal = statsRating?.games || 0,
    statsWins = Math.max(0, statsTotal - (statsRating?.losses || 0))
  // The last rating changes in the picked rating, newest first, from the chart's history. For the Total
  // each row names the mode the game was played in (from the per-mode ledger).
  const gameMode = new Map(ledger.map(l => [l.game_id, l.mode]))
  const recentChanges =
    chart && chart.mode === chartMode
      ? chart.games
          .slice(-8)
          .reverse()
          .map(g => ({
            game_id: g.game_id,
            delta: Number(g.delta),
            at: g.finalized_at || g.played_at,
            mode: chart.mode === 'total' ? gameMode.get(g.game_id) || chart.mode : chart.mode,
          }))
      : null
  // The statistics below the chart follow the rating picked for it (Total, Physical or Online).
  // Results by table size (3–8 players), from public.my_player_count_stats.
  const [bySize, setBySize] = useState<
    { player_count: number; games: number; losses: number; elo_change: number | string }[] | null
  >(null)
  useEffect(() => {
    if (!chartMode) return
    let live = true
    setBySize(null)
    rpc<typeof bySize>('my_player_count_stats', { p_mode: chartMode })
      .then(r => {
        if (live) setBySize(r || [])
      })
      .catch(e => {
        console.error(e)
        if (live) setBySize([])
      })
    return () => {
      live = false
    }
  }, [me, ratings, chartMode])
  // Losses Elo expected (from everyone's pre-round rating) against actual ones (public.my_expected_losses).
  const [expectation, setExpectation] = useState<
    | { player_count: number; games: number; losses: number | string; expected_losses: number | string }[]
    | null
  >(null)
  useEffect(() => {
    if (!chartMode) return
    let live = true
    setExpectation(null)
    rpc<NonNullable<typeof expectation>>('my_expected_losses', { p_mode: chartMode })
      .then(r => {
        if (live) setExpectation(r || [])
      })
      .catch(e => {
        console.error(e)
        if (live) setExpectation([])
      })
    return () => {
      live = false
    }
  }, [me, ratings, chartMode])
  // How often you lose with each player at the table, against your fair share (public.my_table_effect).
  const [mates, setMates] = useState<TableMate[] | null>(null)
  useEffect(() => {
    if (!chartMode) return
    let live = true
    setMates(null)
    rpc<TableMate[]>('my_table_effect', { p_mode: chartMode })
      .then(r => {
        if (live)
          setMates(
            (r || []).filter(m => m.games >= MIN_TABLE_GAMES).sort((x, y) => tableEffect(y) - tableEffect(x)),
          )
      })
      .catch(e => {
        console.error(e)
        if (live) setMates([])
      })
    return () => {
      live = false
    }
  }, [me, ratings, chartMode])
  // Seat neighbours and alliance partners; seats are only known for Online games.
  const [seats, setSeats] = useState<SeatRow[] | null>(null)
  useEffect(() => {
    let live = true
    setSeats(null)
    rpc<SeatRow[]>('my_seat_stats')
      .then(r => {
        if (live) setSeats((r || []).sort((x, y) => seatEffect(y) - seatEffect(x)))
      })
      .catch(e => {
        console.error(e)
        if (live) setSeats([])
      })
    return () => {
      live = false
    }
  }, [me, ratings])
  const saveName = () =>
    void action(async () => {
      await rpc('set_username', { p_username: name.trim() })
      await reload()
      setAccountNotice('Username updated.')
    })
  const saveEmail = () =>
    void action(async () => {
      if (!accountEmail.trim()) throw new Error('Enter an email address.')
      const { data, error } = await supabase.auth.updateUser({ email: accountEmail.trim() })
      if (error) throw error
      setAccountNotice(
        data.user?.new_email
          ? 'Email change pending. Follow the verification instructions sent to your email.'
          : 'Email update requested. If Supabase sends confirmation links, complete them to finish.',
      )
    })
  const savePassword = () =>
    void action(async () => {
      if (nextPassword.length < 10) throw new Error('New password must be at least 10 characters.')
      if (!oldPassword) throw new Error('Enter your current password.')
      const { data: user, error: userError } = await supabase.auth.getUser()
      if (userError || !user.user?.email) throw userError || new Error('Cannot determine current email.')
      const { error: loginError } = await supabase.auth.signInWithPassword({
        email: user.user.email,
        password: oldPassword,
      })
      if (loginError) throw new Error('Current password is incorrect.')
      const { error: updateError } = await supabase.auth.updateUser({ password: nextPassword })
      if (updateError) throw updateError
      setOldPassword('')
      setNextPassword('')
      setAccountNotice('Password changed.')
    })
  // Reputation stars, and the dishonest votes behind any missing ones (public.my_reputation_events).
  const myRep = useReputation([me], ratings)[me]
  const [repEvents, setRepEvents] = useState<RepEvent[] | null>(null)
  useEffect(() => {
    let live = true
    rpc<RepEvent[]>('my_reputation_events')
      .then(r => {
        if (live) setRepEvents(r || [])
      })
      .catch(e => {
        console.error(e)
        if (live) setRepEvents([])
      })
    return () => {
      live = false
    }
  }, [me, ratings])
  return (
    <div className="stack page pageEntry">
      {blue ? (
        <header className="profileHero">
          <Avatar id={me} name={who} me={me} size="lg" />
          <div>
            <h1>{who}</h1>
            <p>
              {accountEmail && <>{accountEmail} · </>}
              {myRep && (
                <>
                  <Stars rep={myRep} /> reputation <Badges rep={myRep} />
                </>
              )}
            </p>
          </div>
        </header>
      ) : (
        <header className="profileHero">
          <span className="seat mine heroPlayer" aria-hidden="true">
            <span className="seatInitials">{who.slice(0, 2).toUpperCase()}</span>
          </span>
          <div>
            <h1>{who}</h1>
            {myRep && (
              <p>
                <Stars rep={myRep} /> reputation <Badges rep={myRep} />
              </p>
            )}
          </div>
        </header>
      )}
      {/* Your games: the Total (Physical and Online together), then each mode on its own */}
      <table className="statTable">
        <caption className="srOnly">Your games by rating</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="srOnly">Rating</span>
            </th>
            <th scope="col">Games</th>
            <th scope="col">Wins</th>
            <th scope="col">Losses</th>
            <th scope="col">Win rate</th>
          </tr>
        </thead>
        <tbody>
          {(['total', 'natural', 'online', 'speedrun'] as const).map(m => {
            const r = ratings.find(x => x.mode === m),
              g = r?.games || 0,
              l = Math.min(g, r?.losses || 0)
            return (
              <tr key={m} className={m === 'total' ? 'statTableTotal' : undefined}>
                <th scope="row">{modeInfo(m).name}</th>
                <td>{g}</td>
                <td>{g - l}</td>
                <td>{l}</td>
                <td>{g ? `${Math.round((100 * (g - l)) / g)}%` : '–'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <section aria-labelledby="my-ratings-title">
        <h2 id="my-ratings-title" className="sectionTitle">
          Your ratings
        </h2>
        <ul className="modeRows">
          {RATING_MODES.map(m => {
            const r = ratings.find(r => r.mode === m.id)
            return (
              <li key={m.id} className="modeRow">
                {blue ? (
                  <span className={`rowSuit ${MODE_CARD[m.id].red ? 'red' : ''}`} aria-hidden="true">
                    {MODE_CARD[m.id].suit}
                  </span>
                ) : (
                  <MiniModeCard mode={m.id} />
                )}
                <span className="modeText">
                  <b>{m.name}</b>
                  <small>
                    {r?.games || 0} games · {r?.losses || 0} losses
                  </small>
                  {streakLabel(r?.loss_streak) && (
                    <small className={`streakNote ${streakPenaltyNext(r?.loss_streak) ? 'warn' : ''}`}>
                      {streakLabel(r?.loss_streak)}
                    </small>
                  )}
                </span>
                <strong className="modeRowRating">{formatRating(r?.rating || 1200)}</strong>
              </li>
            )
          })}
        </ul>
      </section>
      {knownBadges(myRep?.badges).length > 0 && (
        <section className="stack sm" aria-labelledby="badges-title">
          <h2 id="badges-title" className="sectionTitle">
            Badges
          </h2>
          <ul className="modeRows badgeRows">
            {knownBadges(myRep?.badges).map(id => (
              <li key={id} className="modeRow">
                <Badges rep={{ ...myRep!, badges: [id] }} named />
                <span className="modeText">
                  <small>{BADGES[id].about}</small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="stack sm" aria-labelledby="reputation-title">
        <h2 id="reputation-title" className="sectionTitle">
          Reputation
        </h2>
        {myRep && (
          <p className="reputationLine">
            <Stars rep={myRep} />
            <small>
              {myRep.voted === 0
                ? 'You start with 5 stars. Vote in a game to build your record.'
                : myRep.dishonest === 0
                  ? `Honest in all of your last ${myRep.voted} voted ${myRep.voted === 1 ? 'game' : 'games'}.`
                  : `${myRep.dishonest} dishonest ${myRep.dishonest === 1 ? 'vote' : 'votes'} in your last ${myRep.voted} voted games. ${myRep.dishonest === 1 ? 'It stops' : 'They stop'} counting once ${REPUTATION_WINDOW} newer voted games have passed.`}
            </small>
          </p>
        )}
        {admissions > 0 && (
          <p className="fieldHint">
            You voted for yourself as the loser {admissions} {admissions === 1 ? 'time' : 'times'} at Physical
            tables.
          </p>
        )}
        {repEvents && repEvents.length > 0 && (
          <ul className="modeRows">
            {repEvents.map(e => (
              <li key={e.game_id} className="modeRow">
                <span className="modeText">
                  <b>{REP_EVENT_TEXT[e.kind]}</b>
                  <small>
                    {modeInfo(e.mode).name} · {dateTime(e.finalized_at)}
                  </small>
                </span>
                <strong className="modeRowRating lossDelta">−1 ★</strong>
              </li>
            ))}
          </ul>
        )}
        <p className="fieldHint">
          Everyone starts with 5 stars and loses one for each dishonest vote in their last {REPUTATION_WINDOW}{' '}
          voted games, down to 1: voting for someone else in a game you lost, or naming the loser of a game
          that a correction later reversed (unless you approved the correction). Disagreeing with the others
          is not dishonest. Stars come back as those votes get older.
        </p>
      </section>
      <MonthReview me={me} />
      {total >= 10 ? (
        <section className="stack sm" aria-labelledby="stats-title">
          <h2 id="stats-title">Statistics</h2>
          {chartMode && <ModeChips mode={chartMode} setMode={setChartMode} />}
          <p className="fieldHint">Everything below counts {statsGames} games.</p>
          <h3 className="subTitle">Rating over time</h3>
          <div className="chartCard">
            <h3>{modeInfo(chartMode || 'natural').name}</h3>
            {chartError ? (
              <p className="emptyNote" role="alert">
                {chartError}
              </p>
            ) : !chart || chart.mode !== chartMode ? (
              <p className="emptyNote">Loading…</p>
            ) : chart.games.length ? (
              <RatingChart games={chart.games} modeName={modeInfo(chart.mode).name} />
            ) : (
              <p className="emptyNote">
                No rated {modeInfo(chart.mode).name} games yet. Your chart starts at 1,200 with your first
                result.
              </p>
            )}
          </div>
          <dl className="statsGrid">
            <div>
              <dt>Games</dt>
              <dd>{statsTotal}</dd>
            </div>
            <div>
              <dt>Wins</dt>
              <dd>{statsWins}</dd>
            </div>
            <div>
              <dt>Losses</dt>
              <dd>{statsTotal - statsWins}</dd>
            </div>
            <div>
              <dt>Win rate</dt>
              <dd>{statsTotal ? Math.round((100 * statsWins) / statsTotal) : 0}%</dd>
            </div>
          </dl>
          <h3 className="subTitle">Expected vs. actual losses</h3>
          {!expectation ? (
            <p className="emptyNote">Loading…</p>
          ) : expectation.length ? (
            (() => {
              const exp = expectation.reduce((t, r) => t + Number(r.expected_losses), 0),
                act = expectation.reduce((t, r) => t + Number(r.losses), 0),
                games = expectation.reduce((t, r) => t + r.games, 0),
                diff = act - exp
              const one = (x: number) =>
                x.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
              return (
                <div className="duelCard">
                  <p className="duelVerdict">
                    {Math.abs(diff) < 0.5
                      ? 'Right where Elo expects you.'
                      : diff < 0
                        ? `You've lost ${one(-diff)} fewer games than Elo expected.`
                        : `You've lost ${one(diff)} more games than Elo expected.`}
                  </p>
                  <div className="duelScore">
                    <div>
                      <b>{one(act)}</b>
                      <small>Actual losses</small>
                    </div>
                    <span aria-hidden="true">vs</span>
                    <div>
                      <b>{one(exp)}</b>
                      <small>Expected by Elo</small>
                    </div>
                  </div>
                  <ul className="expectRows">
                    {expectation.map(r => {
                      const d = Number(r.losses) - Number(r.expected_losses)
                      return (
                        <li key={r.player_count}>
                          <span>
                            {r.player_count} players{' '}
                            <small>
                              · {r.games} {r.games === 1 ? 'game' : 'games'}
                            </small>
                          </span>
                          <span>
                            {one(Number(r.losses))} vs {one(Number(r.expected_losses))}
                          </span>
                          <strong className={Math.abs(d) < 0.05 ? '' : d < 0 ? 'gainDelta' : 'lossDelta'}>
                            {d >= 0.05 ? '+' : d <= -0.05 ? '−' : '±'}
                            {one(Math.abs(d))}
                          </strong>
                        </li>
                      )
                    })}
                  </ul>
                  <p className="fieldHint">
                    Over {games} rated {statsGames} {games === 1 ? 'game' : 'games'}. Expected losses add up
                    each game's chance of you being the Durak, from everyone's Elo when the round started (the
                    same estimate shown at the table). A shared loss is split between the players who shared
                    it. Fewer losses than expected means you're playing better than your rating says; more
                    means your rating is ahead of your results.
                  </p>
                </div>
              )
            })()
          ) : (
            <p className="emptyNote">
              Finish a rated {statsGames} game to compare your losses with what Elo expected.
            </p>
          )}
          <h3 className="subTitle">Durak by number of players</h3>
          <ul className="modeRows">
            {[3, 4, 5, 6, 7, 8].map(n => {
              const r = bySize?.find(x => x.player_count === n),
                g = r?.games || 0,
                elo = Number(r?.elo_change || 0)
              return (
                <li key={n} className="modeRow">
                  <span className="sizeBadge" aria-hidden="true">
                    {n}
                  </span>
                  <span className="modeText">
                    <b>{n} players</b>
                    <small>
                      {!bySize
                        ? 'Loading…'
                        : g
                          ? `${g} ${g === 1 ? 'game' : 'games'} · lost ${r!.losses} (${Math.round((100 * r!.losses) / g)}%, fair share ${Math.round(100 / n)}%)`
                          : 'No games yet'}
                    </small>
                  </span>
                  <strong className={`modeRowRating ${g ? (elo < 0 ? 'lossDelta' : 'gainDelta') : ''}`}>
                    {g ? `${elo >= 0 ? '+' : '−'}${Math.abs(elo).toFixed(1)}` : '—'}
                  </strong>
                </li>
              )
            })}
          </ul>
          <p className="fieldHint">
            Rated {statsGames} games only. Fair share is how often you'd lose if everyone played equally well
            (1 in 3 at a 3-player table, 1 in 4 at 4, and so on); the number on the right is your net Elo
            change at that table size.
          </p>
          <h3 className="subTitle">Who's at the table</h3>
          {!mates ? (
            <p className="emptyNote">Loading…</p>
          ) : mates.length ? (
            <>
              {mates.length > 1 && (
                <dl className="statsGrid">
                  <div>
                    <dt>Toughest to play with</dt>
                    <dd>{mates[0].username}</dd>
                  </div>
                  <div>
                    <dt>Easiest to play with</dt>
                    <dd>{mates[mates.length - 1].username}</dd>
                  </div>
                </dl>
              )}
              <ul className="modeRows">
                {mates.map(m => {
                  const e = Math.round(tableEffect(m))
                  return (
                    <li key={m.user_id} className="modeRow">
                      <span className="modeText">
                        <b>
                          <PlayerName id={m.user_id} name={m.username} />
                        </b>
                        <small>
                          {m.games} games together · you lost {m.losses} (
                          {Math.round((100 * m.losses) / m.games)}%, fair share{' '}
                          {Math.round((100 * Number(m.expected_losses)) / m.games)}%)
                        </small>
                      </span>
                      <strong className={`modeRowRating ${e > 0 ? 'lossDelta' : e < 0 ? 'gainDelta' : ''}`}>
                        {e > 0 ? '+' : e < 0 ? '−' : '±'}
                        {Math.abs(e)}%
                      </strong>
                    </li>
                  )
                })}
              </ul>
              <p className="fieldHint">
                Rated {statsGames} games with at least {MIN_TABLE_GAMES} games together. The number on the
                right is how much more (+) or less (−) often you lose with them at the table than your fair
                share, in percentage points.
              </p>
            </>
          ) : (
            <p className="emptyNote">
              Play {MIN_TABLE_GAMES} {statsGames} games with someone to see how you do when they're at the
              table.
            </p>
          )}
          {chartMode === 'online' && (
            <>
              <h3 className="subTitle">Seats</h3>
              {!seats ? (
                <p className="emptyNote">Loading…</p>
              ) : seats.length ? (
                <>
                  <dl className="statsGrid seatGrid">
                    {SEATS.map(seat => {
                      const rows = seats.filter(r => r.relation === seat.id && r.games >= MIN_SEAT_GAMES)
                      // seats is sorted worst first: the worst neighbour is the first, the best partner the last
                      const top = seat.id === 'opposite' ? rows[rows.length - 1] : rows[0]
                      return (
                        <div key={seat.id}>
                          <dt>{seat.pick}</dt>
                          <dd>{top ? top.username : '—'}</dd>
                        </div>
                      )
                    })}
                  </dl>
                  {SEATS.map(seat => {
                    const rows = seats.filter(r => r.relation === seat.id)
                    if (!rows.length) return null
                    return (
                      <div key={seat.id}>
                        <h4 className="subTitle">
                          {seat.list} <small>({seat.hint})</small>
                        </h4>
                        <ul className="modeRows">
                          {rows.map(r => {
                            const e = Math.round(seatEffect(r))
                            return (
                              <li key={r.user_id} className="modeRow">
                                <span className="modeText">
                                  <b>
                                    <PlayerName id={r.user_id} name={r.username} />
                                  </b>
                                  <small>
                                    {r.games} {r.games === 1 ? 'game' : 'games'} ·{' '}
                                    {seat.id === 'opposite' ? 'one of you lost' : 'you lost'} {seatLost(r)} (
                                    {Math.round((100 * seatLost(r)) / r.games)}%, fair share{' '}
                                    {Math.round((100 * seatFair(r)) / r.games)}%)
                                  </small>
                                </span>
                                <strong
                                  className={`modeRowRating ${e > 0 ? 'lossDelta' : e < 0 ? 'gainDelta' : ''}`}
                                >
                                  {e > 0 ? '+' : e < 0 ? '−' : '±'}
                                  {Math.abs(e)}%
                                </strong>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )
                  })}
                  <p className="fieldHint">
                    Physical tables have no seat order, so seats are only counted online. The player before
                    you attacks you, and you attack the player after you. Your alliance partner sits opposite
                    you at a 4-player table, and the two of you lose a game when either of you is the Durak.
                    The number on the right is how much more (+) or less (−) often that happens than the fair
                    share, in percentage points. A player needs {MIN_SEAT_GAMES} games in a seat to be picked.
                  </p>
                </>
              ) : (
                <p className="emptyNote">Play ranked games on Durak Online to see who sits next to you.</p>
              )}
            </>
          )}
          <h3 className="subTitle">Recent rating changes</h3>
          {!recentChanges ? (
            <p className="emptyNote">Loading…</p>
          ) : !recentChanges.length ? (
            <p className="emptyNote">No rated {statsGames} games yet.</p>
          ) : (
            <ul className="modeRows">
              {recentChanges.map(entry => (
                <li key={entry.game_id} className="modeRow">
                  <span className="modeText">
                    <b>{modeInfo(entry.mode).name}</b>
                    <small>{date(entry.at)}</small>
                  </span>
                  <strong className={`modeRowRating ${entry.delta < 0 ? 'lossDelta' : 'gainDelta'}`}>
                    {entry.delta >= 0 ? '+' : '−'}
                    {Math.abs(entry.delta).toFixed(1)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <section className="unlock" aria-labelledby="stats-title">
          <h2 id="stats-title" className="sectionTitle">
            Statistics
          </h2>
          <div className="unlockCards" aria-hidden="true">
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} className={i < total ? 'on' : ''} />
            ))}
          </div>
          <p>
            Statistics unlock after 10 games with a confirmed result. {Math.max(0, 10 - total)} more to go.
          </p>
        </section>
      )}
      <section aria-labelledby="look-title">
        <h2 id="look-title" className="sectionTitle">
          Appearance
        </h2>
        <div className="themePicker" role="group" aria-label="Theme">
          {THEMES.map(t => (
            <button
              key={t.id}
              aria-pressed={theme === t.id}
              className={`themeOption ${t.id} ${theme === t.id ? 'on' : ''}`}
              onClick={() => setTheme(t.id)}
            >
              <span className="themeSwatch" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="rowText">
                <b>{t.name}</b>
                <small>{t.description}</small>
              </span>
            </button>
          ))}
        </div>
        <label className="toggleRow">
          <span className="rowText">
            <b>Show losing chances</b>
            <small>At the table, each player's estimated chance of being the Durak, from Elo.</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={showChances}
            onChange={e => setShowChances(e.target.checked)}
          />
        </label>
        <p className="fieldHint">Saved on this device.</p>
      </section>
      <section className="card accountCard" aria-labelledby="account-title">
        <h2 id="account-title">Account</h2>
        <form
          onSubmit={e => {
            e.preventDefault()
            saveName()
          }}
        >
          <label className="field">
            Display username
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              maxLength={22}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <Button type="submit" kind="outline">
            Save username
          </Button>
        </form>
        <form
          onSubmit={e => {
            e.preventDefault()
            saveEmail()
          }}
        >
          <label className="field">
            Email address
            <input
              type="email"
              autoComplete="email"
              value={accountEmail}
              onChange={e => setAccountEmail(e.target.value)}
            />
          </label>
          <p className="fieldHint">
            Keep Secure email change enabled in Supabase. Email changes may require confirmation of the old
            and new addresses.
          </p>
          <Button type="submit" kind="outline">
            Update email
          </Button>
        </form>
        <form
          onSubmit={e => {
            e.preventDefault()
            savePassword()
          }}
        >
          <label className="field">
            Current password
            <input
              type="password"
              autoComplete="current-password"
              value={oldPassword}
              onChange={e => setOldPassword(e.target.value)}
            />
          </label>
          <label className="field">
            New password
            <input
              type="password"
              minLength={10}
              autoComplete="new-password"
              aria-describedby="new-password-hint"
              value={nextPassword}
              onChange={e => setNextPassword(e.target.value)}
            />
          </label>
          <p id="new-password-hint" className="fieldHint">
            At least 10 characters
          </p>
          <Button type="submit" kind="outline">
            Change password
          </Button>
        </form>
        {accountNotice && (
          <p className="accountNotice" role="status">
            {accountNotice}
          </p>
        )}
        <Button kind="danger" onClick={() => void supabase.auth.signOut()}>
          Sign out <LogOut size={17} />
        </Button>
      </section>
    </div>
  )
}

type MonthReviewData = {
  games: number
  losses: number
  days: number
  players_met: number
  longest_clean_run: number
  favourite_mode: Mode | null
  peak: { mode: Mode; rating: number } | null
  best_gain: number | null
  rival: { id: string; name: string; games: number } | null
}
/** Your first month in numbers (public.my_month_review): 26 Oct through 25 Nov 2026, all modes. */
function MonthReview({ me }: { me: string }) {
  const [r, setR] = useState<MonthReviewData | null>(null),
    [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    rpc<MonthReviewData>('my_month_review')
      .then(x => {
        if (live) setR(x)
      })
      .catch(console.error) // extra: Profile works without it
    return () => {
      live = false
    }
  }, [me])
  if (!r || r.games === 0) return null
  const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`
  return (
    <section className="stack sm monthReview" aria-labelledby="month-review-title">
      <h2 id="month-review-title">
        <button
          className="historyToggle"
          aria-expanded={open}
          aria-controls="month-review-body"
          onClick={() => setOpen(o => !o)}
        >
          Your first month <ChevronDown size={18} className={open ? 'flip' : ''} aria-hidden="true" />
        </button>
      </h2>
      {open && (
        <div className="stack sm" id="month-review-body">
          <p className="fieldHint">26 October to 25 November, every mode.</p>
          <dl className="statsGrid">
            <div>
              <dt>Games</dt>
              <dd>{r.games.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Times durak</dt>
              <dd>
                {r.losses.toLocaleString()}
                <small> · {Math.round((100 * r.losses) / r.games)}%</small>
              </dd>
            </div>
            <div>
              <dt>Days at the table</dt>
              <dd>{r.days}</dd>
            </div>
            <div>
              <dt>Longest run without losing</dt>
              <dd>{plural(r.longest_clean_run, 'game', 'games')}</dd>
            </div>
            {r.peak && (
              <div>
                <dt>Peak rating</dt>
                <dd>
                  {formatRating(r.peak.rating)}
                  <small> · {modeInfo(r.peak.mode).name}</small>
                </dd>
              </div>
            )}
            {r.best_gain !== null && Number(r.best_gain) > 0 && (
              <div>
                <dt>Best single game</dt>
                <dd className="gainDelta">{signed(Number(r.best_gain))}</dd>
              </div>
            )}
            {r.favourite_mode && (
              <div>
                <dt>Favourite mode</dt>
                <dd>{modeInfo(r.favourite_mode).name}</dd>
              </div>
            )}
            {r.rival && (
              <div>
                <dt>Played most with</dt>
                <dd>
                  {r.rival.name}
                  <small> · {plural(Number(r.rival.games), 'game', 'games')}</small>
                </dd>
              </div>
            )}
            <div>
              <dt>Players met</dt>
              <dd>{r.players_met}</dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  )
}
