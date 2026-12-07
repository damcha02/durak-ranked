import {createHash} from 'node:crypto'
import {describe,expect,it} from 'vitest'
import {Db} from './sql/db'

// Ranked games from Durak Online, booked by the game server (migration 202612050001).
const SECRET='test-secret-0123456789abcdef'
const sha256=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex')

async function setup(){
 const db=await Db.create({allModesStartable:false})
 await db.pg.query(`insert into private.online_config(secret_sha256) values($1)`,[sha256(SECRET)])
 const players=await db.users('anna','boris','clara','dima')
 return {db,players}
}

/** Calls record_online_game like the game server: as role anon (public key only). */
async function book(db:Db,{secret=SECRET,ref='game-0001',players,durak,startedAt=new Date(Date.now()-10*60_000)}:
 {secret?:string;ref?:string;players:string[];durak:string|null;startedAt?:Date}){
 await db.pg.exec('begin')
 try{
  await db.pg.query(`select set_config('request.jwt.claim.sub','',true)`)
  await db.pg.exec('set local role anon')
  const r=await db.one<{id:string}>(`select public.record_online_game($1,$2,$3::uuid[],$4::uuid,$5::timestamptz) as id`,
   [secret,ref,players,durak,startedAt.toISOString()])
  await db.pg.exec('commit')
  return r.id
 }catch(e){await db.pg.exec('rollback');throw e}
}

describe('online results from Durak Online', ()=>{
 it('books a game: the durak loses Online Elo, the others win it, Physical is untouched', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  const physicalBefore=await db.ratings('natural')
  const id=await book(db,{players:[a,b,c],durak:c})
  expect(id).toBeTruthy()

  const r=await db.ratings('online')
  expect(r[c].rating).toBeLessThan(1200)
  expect(r[a].rating).toBeGreaterThan(1200)
  expect(r[b].rating).toBeGreaterThan(1200)
  expect(r[a].rating+r[b].rating+r[c].rating).toBeCloseTo(3600,6) // zero-sum
  expect([r[a].games,r[c].losses]).toEqual([1,1])
  expect(await db.ratings('natural')).toEqual(physicalBefore)
 })

 it('shows up in the players\' game history, and the table is closed', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  const id=await book(db,{players:[a,b,c],durak:a})
  const history=await db.rpcRows<{game_id:string;mode:string;delta:number;player_count:number}>(a,'my_game_history',[null,20])
  expect(history.map(h=>[h.game_id,h.mode,h.player_count])).toEqual([[id,'online',3]])
  expect(Number(history[0].delta)).toBeLessThan(0)
  const t=await db.one<{closed:boolean}>(`select t.closed_at is not null as closed from public.round_games g
   join public.rounds r on r.id=g.round_id join public.tables t on t.id=r.table_id where g.id=$1`,[id])
  expect(t.closed).toBe(true)
 })

 it('names the Durak Online game in the history (for its replay), only for online games', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  const ref='0123456789abcdef0123456789abcdef'
  const id=await book(db,{ref,players:[a,b,c],durak:b})
  for(const u of [a,b,c]){
   const history=await db.rpcRows<{game_id:string;game_ref:string|null}>(u,'my_game_history',[null,20])
   expect(history.map(h=>[h.game_id,h.game_ref])).toEqual([[id,ref]])
  }
 })

 it('books the same game only once (a retry after a timeout)', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  const first=await book(db,{players:[a,b,c],durak:b})
  const after=await db.ratings('online')
  const again=await book(db,{players:[a,b,c],durak:b})
  expect(again).toBe(first)
  expect(await db.ratings('online')).toEqual(after)
 })

 it('refuses a wrong secret, and everything when no secret is set up', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  await expect(book(db,{secret:'wrong',players:[a,b,c],durak:a})).rejects.toThrow(/Not allowed/)
  await db.pg.exec(`delete from private.online_config`)
  await expect(book(db,{players:[a,b,c],durak:a})).rejects.toThrow(/not set up/)
  expect((await db.ratings('online'))[a].games).toBe(0)
 })

 it('refuses invalid games', async ()=>{
  const {db,players:[a,b,c,d]}=await setup()
  await expect(book(db,{players:[a,b,c],durak:d})).rejects.toThrow(/durak must be one of the players/)
  await expect(book(db,{players:[a,b,c],durak:null})).rejects.toThrow(/durak must be one of the players/)
  await expect(book(db,{players:[a,a,b],durak:a})).rejects.toThrow(/exactly once/)
  await expect(book(db,{players:[a],durak:a})).rejects.toThrow(/3 to 6 players/)
  await expect(book(db,{players:[a,b],durak:a})).rejects.toThrow(/3 to 6 players/)
  await expect(book(db,{players:[a,b,'00000000-0000-0000-0000-000000000000'],durak:a})).rejects.toThrow(/Unknown player/)
  await expect(book(db,{ref:'x',players:[a,b,c],durak:a})).rejects.toThrow(/Invalid game reference/)
  await expect(book(db,{players:[a,b,c],durak:a,startedAt:new Date(Date.now()-3*86400_000)})).rejects.toThrow(/start time/)
 })

 it('signed-in players can not book games themselves', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  await expect(db.asUser(a,()=>db.one(`select public.record_online_game($1,'game-0002',$2::uuid[],$3::uuid,now())`,[SECRET,[a,b,c],b])))
   .rejects.toThrow(/permission denied/)
 })

 it('online games can not be reversed by a vote', async ()=>{
  const {db,players:[a,b,c]}=await setup()
  const id=await book(db,{players:[a,b,c],durak:c})
  await expect(db.rpc(c,'request_reversal',[id])).rejects.toThrow(/can not be corrected/)
 })

 it('later games are rated from the updated ratings, in the order they were played', async ()=>{
  const {db,players:[a,b,c,d]}=await setup()
  await book(db,{ref:'game-0001',players:[a,b,c],durak:c,startedAt:new Date(Date.now()-30*60_000)})
  await book(db,{ref:'game-0002',players:[a,b,c,d],durak:a,startedAt:new Date(Date.now()-10*60_000)})
  const r=await db.ratings('online')
  expect([r[a].games,r[b].games,r[c].games,r[d].games]).toEqual([2,2,2,1])
  expect(r[a].rating+r[b].rating+r[c].rating+r[d].rating).toBeCloseTo(4800,6)
 })
})
