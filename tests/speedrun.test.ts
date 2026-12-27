import {createHash} from 'node:crypto'
import {describe,expect,it} from 'vitest'
import {Db} from './sql/db'

// Ranked speedruns from Durak Online have their own rating (migration 202612260002).
const SECRET='test-secret-0123456789abcdef'
const setSecret=(db:Db)=>db.pg.query(`insert into private.online_config(secret_sha256) values($1)`,[createHash('sha256').update(SECRET,'utf8').digest('hex')])

/** Books a game as role anon, with the parameters by name like PostgREST; speedrun undefined = a server that does not know it. */
async function book(db:Db,ref:string,players:string[],durak:string,speedrun?:boolean){
 await db.pg.exec('begin')
 try{
  await db.pg.exec('set local role anon')
  const r=await db.one<{id:string}>(`select public.record_online_game(p_secret=>$1,p_game_ref=>$2,p_players=>$3::uuid[],p_durak=>$4::uuid,
   p_started_at=>now()-interval '10 minutes'${speedrun===undefined?'':`,p_speedrun=>${speedrun}`}) as id`,[SECRET,ref,players,durak])
  await db.pg.exec('commit')
  return r.id
 }catch(e){await db.pg.exec('rollback');throw e}
}
async function setup(){
 const db=await Db.create({allModesStartable:false})
 await setSecret(db)
 return {db,players:await db.users('anna','boris','clara')}
}

describe('speedrun rating', ()=>{
 it('a speedrun counts for Speedrun only: Online, Physical and Total stay as they are', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  await book(db,'online-0001',[a,b,c],a)
  const before=await Promise.all((['online','natural','total'] as const).map(m=>db.ratings(m)))
  await book(db,'speedrun-0001',[a,b,c],c,true)
  expect(await Promise.all((['online','natural','total'] as const).map(m=>db.ratings(m)))).toEqual(before)
  const r=await db.ratings('speedrun')
  expect(r[c].rating).toBeLessThan(1200)
  expect(r[a].rating).toBeGreaterThan(1200)
  expect(r[a].rating+r[b].rating+r[c].rating).toBeCloseTo(3600,6)
  expect([r[a].games,r[c].losses]).toEqual([1,1])
 })

 it('any other game counts for Online and Total, also from a server that does not know speedruns', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  await book(db,'online-0001',[a,b,c],c)
  await book(db,'online-0002',[a,b,c],c,false)
  expect((await db.ratings('online'))[c].games).toBe(2)
  expect((await db.ratings('total'))[c].games).toBe(2)
  expect((await db.ratings('speedrun'))[c].games).toBe(0)
 })

 it('shows up in the history and the Speedrun chart, and is booked only once', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  const id=await book(db,'speedrun-0001',[a,b,c],a,true)
  expect(await book(db,'speedrun-0001',[a,b,c],a,true)).toBe(id)
  const history=await db.rpcRows<{game_id:string;mode:string;game_ref:string}>(a,'my_game_history',[null,20])
  expect(history.map(h=>[h.game_id,h.mode,h.game_ref])).toEqual([[id,'speedrun','speedrun-0001']])
  const chart=async(mode:string)=>(await db.rpcRows(a,'my_rating_history',[mode])).length
  expect([await chart('speedrun'),await chart('online'),await chart('total')]).toEqual([1,0,0])
 })

 it('can not be reversed by a vote, and signed-in players can not book one', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  const id=await book(db,'speedrun-0001',[a,b,c],c,true)
  await expect(db.rpc(c,'request_reversal',[id])).rejects.toThrow(/can not be corrected/)
  await expect(db.asUser(a,()=>db.one(`select public.record_online_game($1,'speedrun-0002',$2::uuid[],$3::uuid,now(),true)`,[SECRET,[a,b,c],b])))
   .rejects.toThrow(/permission denied/)
 })

 it('players from before the migration get a Speedrun rating, and their other ratings stay', async ()=>{
  const db=await Db.create({before:'202612260001_speedrun_mode.sql',allModesStartable:false})
  await setSecret(db)
  const [a,b,c]=await db.users('anna','boris','clara')
  await book(db,'online-0001',[a,b,c],a)
  const online=await db.ratings('online')
  await db.applyMigration('202612260001_speedrun_mode.sql')
  await db.applyMigration('202612260002_speedrun_rating.sql')
  expect(await db.ratings('online')).toEqual(online)
  expect((await db.ratings('speedrun'))[a]).toMatchObject({rating:1200,games:0})
 })
})
