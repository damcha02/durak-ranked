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

// Anniversary tournament (public.tournament_standings): natural games of 26–27 Nov, everyone in,
// a separate rating that starts at 400; 5 games to be ranked; the leader at the end wins a deck.
export const TOURNAMENT = {
  mode: 'natural' as const,
  start: 400,
  minGames: 5,
  firstDay: '2026-11-26',
  lastDay: '2026-11-27',
}
export type TournamentPhase = 'soon' | 'live' | 'over' | 'hidden'
export const tournamentPhase = (at: Date = new Date()): TournamentPhase => {
  const d = zurichDate(at)
  if (d < TOURNAMENT.firstDay) return d === '2026-11-25' ? 'soon' : 'hidden'
  // Afterwards the final standings sit behind "Past tournaments" on Rankings.
  return d <= TOURNAMENT.lastDay ? 'live' : 'over'
}
export type TournamentRow = {
  user_id: string
  username: string
  rating: number
  games: number
  losses: number
  qualified: boolean
}
