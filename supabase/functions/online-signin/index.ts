/**
 * "Sign in with Durak Ranked" for Durak Online: a player who is signed in here gets signed in
 * to Durak Online without typing the password again.
 *
 * The Durak Ranked website calls this with the player's own session. The answer is a one-time
 * sign-in code: the token hash of a Supabase magic link (no email is sent). It can be used once,
 * it expires, and it signs in only this player. The website hands it to Durak Online (a fixed
 * address, in the URL fragment), which exchanges it at /auth/v1/verify for its own session, so
 * signing out on one site does not sign out the other.
 *
 * Must be deployed with --no-verify-jwt (the browser's CORS preflight carries no token);
 * the session is checked here instead. The service role key NEVER leaves the Edge Function.
 */
import {createClient} from 'npm:@supabase/supabase-js@2'

const url = Deno.env.get('SUPABASE_URL')!
const adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const origins = (Deno.env.get('DURAK_ALLOWED_ORIGINS') || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',').map(v=>v.trim()).filter(Boolean)
const admin = createClient(url,adminKey,{auth:{persistSession:false,autoRefreshToken:false}})
const respond=(body:Record<string,unknown>,status:number,origin:string|null)=>new Response(JSON.stringify(body),{
  status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',
    ...(origin&&origins.includes(origin)?{'access-control-allow-origin':origin,vary:'Origin'}:{})}
})
const sha256=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('')

Deno.serve(async request=>{
  const origin=request.headers.get('origin')
  if(request.method==='OPTIONS'){
    if(!origin||!origins.includes(origin))return new Response(null,{status:403})
    return new Response(null,{status:204,headers:{
      'access-control-allow-origin':origin,
      'access-control-allow-methods':'POST, OPTIONS',
      'access-control-allow-headers':'authorization, apikey, content-type, x-client-info',
      'access-control-max-age':'3600',vary:'Origin'
    }})
  }
  if(origin&&!origins.includes(origin))return respond({error:'Forbidden'},403,origin)
  if(request.method!=='POST')return respond({error:'Method not allowed'},405,origin)

  try{
    const jwt=(request.headers.get('authorization')||'').replace(/^Bearer\s+/i,'')
    if(!jwt||jwt.length>4096)return respond({error:'Not signed in (no session sent)'},401,origin)
    const {data:{user},error:userError}=await admin.auth.getUser(jwt)
    if(userError||!user){
      // the reason is about the caller's own token (expired, wrong project, …), never the token itself
      const reason=(userError?.message??'no user').slice(0,160)
      console.error('Online sign-in: session refused',reason)
      return respond({error:`Not signed in (${reason})`},401,origin)
    }

    const {data:allowed,error:limitError}=await admin.rpc('username_signin_rate_limit',{
      p_key_hash:await sha256(`online-signin:${user.id}`),p_max_attempts:20,p_window_seconds:600
    })
    if(limitError){console.error('Rate limit query failed',limitError.message);return respond({error:'Sign-in unavailable'},503,origin)}
    if(!allowed)return respond({error:'Too many sign-ins. Try again in a few minutes.'},429,origin)

    if(!user.email)return respond({error:'This account cannot sign in to Durak Online yet.'},400,origin)
    const {data,error:linkError}=await admin.auth.admin.generateLink({type:'magiclink',email:user.email})
    const code=data?.properties?.hashed_token
    if(linkError||typeof code!=='string'||!code){
      console.error('Sign-in code failed',linkError?.message??'no token')
      return respond({error:'Sign-in unavailable. Try again in a minute.'},503,origin)
    }
    return respond({code},200,origin)
  }catch(error){
    console.error('Online sign-in unavailable',error instanceof Error?error.message:'unknown error')
    return respond({error:'Sign-in unavailable'},503,origin)
  }
})
