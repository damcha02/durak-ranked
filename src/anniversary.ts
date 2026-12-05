// One-month anniversary, 26 Nov 2026 (supabase/migrations/202611250001_anniversary_badges.sql).
// Dates are Zurich dates, as on the server.
export const ANNIVERSARY_DAY = '2026-11-26'

/** The Zurich calendar date of a moment, as YYYY-MM-DD. */
export const zurichDate = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)

export const isAnniversaryDay = (at: Date = new Date()) => zurichDate(at) === ANNIVERSARY_DAY

export type BadgeId = 'tournament_winner' | 'founder' | 'anniversary'
export const BADGES: Record<BadgeId, { name: string; about: string }> = {
  // supabase/migrations/202611300001_tournament_winner_badge.sql
  tournament_winner: {
    name: 'Tournament winner',
    about: 'Won the anniversary tournament on 26–27 November 2026.',
  },
  founder: { name: 'Founder', about: 'Played in the first month of Durak Ranked.' },
  anniversary: {
    name: 'One month',
    about: 'Played on 26 November 2026, the day Durak Ranked turned one month old.',
  },
}
/** Known badges in display order; unknown ids from a newer server are skipped. */
export const knownBadges = (ids: string[] | undefined) =>
  (Object.keys(BADGES) as BadgeId[]).filter(id => ids?.includes(id))

// Tournaments (private.tournaments, public.tournament_standings(p_tournament)): every game of the
// mode in the window counts, everyone takes part, with a separate rating that starts at `start`;
// `minGames` games to be ranked; the leader at the end wins the prize. Dates are Zurich dates.
export type Tournament = {
  id: string
  name: string
  mode: 'natural' | 'total'
  start: number
  minGames: number
  firstDay: string
  lastDay: string
  /** The window in words, e.g. "7–20 December". */
  dates: string
  /** Teaser on Home from this day until the tournament starts. */
  teaserFrom: string
}
export const TOURNAMENTS: Tournament[] = [
  {
    id: 'anniversary-2026',
    name: 'Anniversary tournament',
    mode: 'natural',
    start: 400,
    minGames: 5,
    firstDay: '2026-11-26',
    lastDay: '2026-11-27',
    dates: '26–27 November',
    teaserFrom: '2026-11-25',
  },
  {
    id: 'christmas-2026',
    name: 'Christmas tournament',
    // Physical and Online games together (private.tournaments, migration 202612050003)
    mode: 'total',
    start: 400,
    minGames: 10,
    firstDay: '2026-12-07',
    lastDay: '2026-12-20',
    dates: '7–20 December',
    teaserFrom: '2026-12-03',
  },
]
export type TournamentPhase = 'soon' | 'live' | 'over' | 'hidden'
export const tournamentPhase = (t: Tournament, at: Date = new Date()): TournamentPhase => {
  const d = zurichDate(at)
  if (d < t.firstDay) return d >= t.teaserFrom ? 'soon' : 'hidden'
  // Afterwards the final standings sit behind "Past tournaments" on Rankings.
  return d <= t.lastDay ? 'live' : 'over'
}
/** A YYYY-MM-DD date in words, e.g. "20 December". */
export const dayName = (day: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )
/** Whole Zurich days left in a tournament, today included. */
export const tournamentDaysLeft = (t: Tournament, at: Date = new Date()) =>
  Math.round((Date.parse(t.lastDay) - Date.parse(zurichDate(at))) / 86_400_000) + 1
/** The tournament Home should announce: the one running, else the next one being teased. */
export const featuredTournament = (at: Date = new Date()) =>
  TOURNAMENTS.find(t => tournamentPhase(t, at) === 'live') ??
  TOURNAMENTS.find(t => tournamentPhase(t, at) === 'soon')
export type TournamentRow = {
  user_id: string
  username: string
  rating: number
  games: number
  losses: number
  qualified: boolean
}
