import { DURAK_ONLINE_URL, key, supabase, url } from './lib'

// "Sign in with Durak Ranked" from Durak Online. Durak Online sends the player here with
// ?online_signin=<state> (a random value it keeps for itself). Once the player is signed in here,
// the online-signin Edge Function makes a one-time sign-in code, and we send the player back to
// Durak Online (always the fixed DURAK_ONLINE_URL) with the code and the state in the URL fragment.
// Durak Online only accepts the code if the state is the one it started with.

const STORE_KEY = 'durak.onlineSignIn'
const STATE = /^[A-Za-z0-9_-]{22,64}$/
const CODE = /^[A-Za-z0-9_-]{20,200}$/

// Read once at startup: the state survives signing in (sessionStorage stays with this tab).
function readState(): string | null {
  const params = new URLSearchParams(location.search)
  const fromUrl = params.get('online_signin')
  if (fromUrl !== null) {
    params.delete('online_signin')
    const rest = params.toString()
    history.replaceState(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`)
    try {
      if (STATE.test(fromUrl)) sessionStorage.setItem(STORE_KEY, fromUrl)
      else sessionStorage.removeItem(STORE_KEY)
    } catch {
      return STATE.test(fromUrl) ? fromUrl : null
    }
  }
  try {
    return sessionStorage.getItem(STORE_KEY)
  } catch {
    return null
  }
}
const initialState = readState()

/** The pending Durak Online sign-in of this tab, or null. */
export const pendingOnlineSignIn = () => initialState

export function cancelOnlineSignIn() {
  try {
    sessionStorage.removeItem(STORE_KEY)
  } catch {
    /* storage blocked */
  }
}

let started = false // one code per page (React may run effects twice)

/** Gets a sign-in code for the signed-in player and goes back to Durak Online. */
export async function continueToDurakOnline(state: string): Promise<void> {
  if (started) return
  started = true
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) throw new Error('Please sign in first.')
    const res = await fetch(`${url}/functions/v1/online-signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${token}` },
      body: '{}',
    })
    const body: unknown = await res.json().catch(() => null)
    const answer = (body && typeof body === 'object' ? body : {}) as { code?: unknown; error?: unknown }
    if (!res.ok || typeof answer.code !== 'string' || !CODE.test(answer.code)) {
      if (res.status === 404) throw new Error('Signing in to Durak Online is not available yet.')
      if (res.status === 401) {
        // this tab's sign-in was ended elsewhere (e.g. "sign out everywhere"): sign in again here,
        // then the App shows this screen again and we continue (the pending state is kept)
        await supabase.auth.signOut({ scope: 'local' })
        throw new Error('Please sign in to Durak Ranked again.')
      }
      throw new Error(
        typeof answer.error === 'string' ? answer.error : 'Could not sign you in to Durak Online.',
      )
    }
    cancelOnlineSignIn()
    const fragment = new URLSearchParams({ ranked_signin: answer.code, state })
    location.replace(`${DURAK_ONLINE_URL}/#${fragment}`)
  } catch (e) {
    started = false
    throw e
  }
}
