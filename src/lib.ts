import { createClient } from '@supabase/supabase-js'
export const url = import.meta.env.VITE_SUPABASE_URL || ''
export const key =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || ''
export const configured = Boolean(url && key && url.startsWith('https://'))
// Read before the client consumes the URL: a password-reset link lands on #…&type=recovery, an expired one on #error=….
const authHash = new URLSearchParams(location.hash.slice(1))
export const recoveryLink = authHash.get('type') === 'recovery'
export const authLinkError = authHash.has('error')
  ? authHash.get('error_description') || 'This link is no longer valid.'
  : ''
export const supabase = createClient(configured ? url : 'https://example.supabase.co', key || 'placeholder', {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
})
// Two modes are played now: Physical (shown name of 'natural': one deck at a real table, rated by votes)
// and Online (ranked rooms on Durak Online). The old modes are only kept so past games still show their
// name in history; they cannot be started anymore (private.mode_settings, migration 202612040002).
export type Mode =
  'natural' | 'online' | 'speedrun' | 'total' | 'double_single' | 'single_double' | 'double_double'
export type ModeInfo = { id: Mode; name: string; detail: string; min: number; max: number; games: number }
export const MODES: ModeInfo[] = [
  { id: 'natural', name: 'Physical', detail: '1 deck · at the table', min: 3, max: 8, games: 1 },
  { id: 'online', name: 'Online', detail: 'Played on Durak Online', min: 3, max: 6, games: 1 },
]
// The modes offered under "Start a table". Physical creates a Durak Ranked table; Online opens Durak Online,
// where the ranked room is created (the database never starts 'online' tables itself).
export const TABLE_MODES: ModeInfo[] = MODES
// Total: one rating over Physical and Online games together (migration 202612050003). It is a rating
// only: no table is ever started in it. Rankings, charts and rating lists show it first.
export const TOTAL_MODE: ModeInfo = {
  id: 'total',
  name: 'Total',
  detail: 'Physical and Online together',
  min: 3,
  max: 8,
  games: 1,
}
// Speedrun: ranked rooms on Durak Online with a clock for every move (migration 202612260002). A rating of
// its own, not part of Online or the Total. The room is switched to it in Durak Online's lobby.
export const SPEEDRUN_MODE: ModeInfo = {
  id: 'speedrun',
  name: 'Speedrun',
  detail: 'Speedrun rooms on Durak Online',
  min: 3,
  max: 6,
  games: 1,
}
export const RATING_MODES: ModeInfo[] = [TOTAL_MODE, ...MODES, SPEEDRUN_MODE]
/** The rating rows of the played modes, without the Total (which counts the same games again). */
export const perModeRatings = <R extends { mode: Mode }>(rs: R[]) => rs.filter(r => r.mode !== 'total')
/** Which games count for a rating, in words: "Physical and Online" for the Total. */
export const modeGames = (m: Mode) => (m === 'total' ? 'Physical and Online' : modeInfo(m).name)
export const DURAK_ONLINE_URL = (import.meta.env.VITE_DURAK_ONLINE_URL || 'https://durakonline.ch').replace(
  /\/+$/,
  '',
)
// Durak Online opens with the sign-in and a ranked room prepared
export const durakOnlineRankedUrl = () => `${DURAK_ONLINE_URL}/?ranked=1`

/** True when Durak Ranked runs as an installed app (home screen), not in a browser tab. */
export const runsAsApp = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true // iOS Safari

/**
 * Opens Durak Online. In a browser tab it simply replaces the page. In the installed app it opens
 * in the browser instead: otherwise Durak Online would load inside the Durak Ranked app window.
 * Must be called directly from a click (a new window opened later is blocked as a popup).
 */
export function openDurakOnline(url: string) {
  if (!runsAsApp()) {
    window.location.assign(url)
    return
  }
  const link = document.createElement('a')
  link.href = url
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.click()
}
const LEGACY_MODES: ModeInfo[] = [
  {
    id: 'double_single',
    name: 'Double Single',
    detail: '2 combined decks · 1 game',
    min: 3,
    max: 16,
    games: 1,
  },
  {
    id: 'single_double',
    name: 'Single Double',
    detail: '2 separate decks · 2 parallel games',
    min: 3,
    max: 8,
    games: 2,
  },
  {
    id: 'double_double',
    name: 'Double Double',
    detail: '4 decks · 2 parallel games',
    min: 3,
    max: 16,
    games: 2,
  },
]
export const modeInfo = (m: Mode) =>
  RATING_MODES.find(x => x.id === m) || LEGACY_MODES.find(x => x.id === m) || MODES[0]
export const date = (s: string) =>
  new Date(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
export type Profile = { id: string; username: string; honesty_credit: number; created_at: string }
// closed_at: set by the server once an idle lobby has had no activity for 2 hours; a closed table is final.
export type TableRow = {
  id: string
  code: string
  mode: Mode
  group_id: string | null
  host_id: string
  status: 'lobby' | 'playing' | 'results'
  current_round_id: string | null
  created_at: string
  last_activity_at: string
  closed_at: string | null
  closed_reason: 'inactivity' | 'host' | null
}
export type Member = {
  table_id: string
  user_id: string
  is_active: boolean
  joined_at: string
  profiles?: Profile
}
export type Round = { id: string; table_id: string; started_at: string; state: string; started_by: string }
export type Game = {
  id: string
  round_id: string
  slot: number
  state: 'awaiting' | 'voting' | 'tie_offer' | 'confirmed' | 'tied' | 'unresolved' | 'void'
  deadline: string | null
  loser_ids: string[]
  allowed_nominees: string[] | null
  finalized_at: string | null
  was_reopened?: boolean
}
// loss_streak: consecutive losses in the mode since the losing-streak penalty was activated (0 before; undefined until the migration is applied).
export type Rating = {
  user_id: string
  mode: Mode
  rating: number
  games: number
  losses: number
  loss_streak?: number
}
export type VoteTotal = { game_id: string; nominee_id: string; votes: number }
// Game history (public.my_game_history / public.game_details): Elo values come from the server's rating ledger, rounded to 0.01.
export type Correction = 'open' | 'approved' | 'rejected' | 'expired' | null
export type HistoryGame = {
  game_id: string
  round_id: string
  mode: Mode
  slot: number
  games_in_round: number
  state: 'confirmed' | 'tied' | 'void' | 'unresolved'
  played_at: string
  finalized_at: string | null
  player_count: number
  loser_ids: string[]
  loser_names: string[]
  delta: number
  rating_before: number
  rating_after: number
  correction: Correction
  loss_streak?: number | null
  streak_extra?: number
  streak_penalty?: boolean
}
// streak_extra: the part of a delta that comes from a losing-streak penalty (negative for the penalized loser, the winners' shares positive).
export type GameDetails = {
  game_id: string
  mode: Mode
  slot: number
  games_in_round: number
  state: Game['state']
  played_at: string
  finalized_at: string | null
  loser_ids: string[]
  correction: Correction
  streak_penalty?: boolean
  players: {
    user_id: string
    username: string
    lost: boolean
    delta: number | null
    rating_before: number | null
    rating_after: number | null
    loss_streak?: number | null
    streak_extra?: number
  }[]
}
export type Group = { id: string; code: string; name: string; owner_id: string; created_at: string }
export function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}
export async function rpc<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data as T
}
