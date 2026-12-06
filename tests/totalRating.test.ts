import {createHash} from 'node:crypto'
import {describe,expect,it} from 'vitest'
import {Db} from './sql/db'

// Total: one rating over Physical and Online games together (migration 202612050003).
const SECRET='test-secret-0123456789abcdef'
const sha256=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex')

async function setup(){
 const db=await Db.create({allModesStartable:false})
 await db.setFormula('v2') // as in production
 await db.pg.query(`insert into private.online_config(secret_sha256) values($1)`,[sha256(SECRET)])
 const players=await db.users('anna','boris','clara','dima')
 return {db,players}
}

/** Books an online game like the Durak Online server (role anon, shared secret). */
async function bookOnline(db:Db,ref:string,players:string[],durak:string,startedAt:Date){
 await db.pg.exec('begin')
 try{
  await db.pg.query(`select set_config('request.jwt.claim.sub','',true)`)
  await db.pg.exec('set local role anon')
  const r=await db.one<{id:string}>(`select public.record_online_game($1,$2,$3::uuid[],$4::uuid,$5::timestamptz) as id`,
   [SECRET,ref,players,durak,startedAt.toISOString()])
  await db.pg.exec('commit')
  return r.id
 }catch(e){await db.pg.exec('rollback');throw e}
}

const minutesAgo=(m:number)=>new Date(Date.now()-m*60_000)

describe('total rating', ()=>{
 it('every player has a Total rating, and no table can be started in it', async ()=>{
  const {db,players:[a]}=await setup()
  expect(await db.rows(`select rating,games from public.ratings where user_id=$1 and mode='total'`,[a])).toEqual([{rating:1200,games:0}])
  await expect(db.rpc(a,'create_table',['total',null])).rejects.toThrow(/not available/)
 })

 it('counts Physical and Online games together, in the order they were played', async ()=>{
  const {db,players:[a,b,c,d]}=await setup()
  // Physical, Online, Physical: the online game is rated from the ratings after the first physical one
  await db.insertRound('natural',[a,b,c],[{losers:[c]}],minutesAgo(60))
  await db.rebuild('natural')
  await bookOnline(db,'game-0001',[a,b,c,d],a,minutesAgo(40))
  await db.insertRound('natural',[a,b,d],[{losers:[b]}],minutesAgo(20))
  await db.rebuild('natural')

  const total=await db.ratings('total'),phys=await db.ratings('natural'),online=await db.ratings('online')
  expect([total[a].games,total[b].games,total[c].games,total[d].games]).toEqual([3,3,2,2])
  expect([total[a].losses,total[b].losses,total[c].losses,total[d].losses]).toEqual([1,1,1,0])
  expect([phys[a].games,online[a].games]).toEqual([2,1])
  expect(Object.values(total).reduce((s,r)=>s+r.rating,0)).toBeCloseTo(4*1200,6) // zero-sum
  // a's Total is neither its Physical nor its Online rating: the games were rated together
  expect(total[a].rating).not.toBeCloseTo(phys[a].rating,6)
  expect(total[a].rating).not.toBeCloseTo(online[a].rating,6)
 })

 it('with only Physical games, the Total equals the Physical rating', async ()=>{
  const {db,players:[a,b,c,d]}=await setup()
  await db.insertRound('natural',[a,b,c],[{losers:[c]}])
  await db.insertRound('natural',[a,b,c,d],[{losers:[a]}])
  await db.rebuild('natural')
  const total=await db.ratings('total'),phys=await db.ratings('natural')
  for(const u of [a,b,c,d]){
   expect(total[u].rating).toBeCloseTo(phys[u].rating,9)
   expect(total[u].games).toBe(phys[u].games)
  }
 })

 it('the old modes are not part of the Total', async ()=>{
  const db=await Db.create();await db.setFormula('v2')
  const [a,b,c]=await db.users('anna','boris','clara')
  await db.insertRound('double_single',[a,b,c],[{losers:[c]}])
  await db.rebuild('double_single')
  await db.rebuild('total')
  expect((await db.ratings('total'))[c].games).toBe(0)
 })

 it('the Total chart runs over both modes and ends at the Total rating', async ()=>{
  const {db,players:[a,b,c,d]}=await setup()
  await db.insertRound('natural',[a,b,c],[{losers:[c]}],minutesAgo(60))
  await db.rebuild('natural')
  await bookOnline(db,'game-0001',[a,b,c,d],c,minutesAgo(30))
  const rows=await db.rpcRows<{rating_after:string;delta:string}>(c,'my_rating_history',['total'])
  expect(rows).toHaveLength(2)
  expect(Number(rows[1].rating_after)).toBeCloseTo((await db.ratings('total'))[c].rating,2)
  // the Physical chart still only shows the Physical game
  expect(await db.rpcRows(c,'my_rating_history',['natural'])).toHaveLength(1)
 })

 it('the Christmas tournament counts Physical and Online games', async ()=>{
  const {db,players:[a,b,c,d]}=await setup()
  expect((await db.one<{mode:string}>(`select mode from private.tournaments where id='christmas-2026'`)).mode).toBe('total')
  // pretend the tournament runs today
  await db.pg.query(`update private.tournaments set first_day=current_date-1,last_day=current_date+1 where id='christmas-2026'`)
  await db.insertRound('natural',[a,b,c],[{losers:[c]}],minutesAgo(60))
  await db.rebuild('natural')
  await bookOnline(db,'game-0001',[a,b,c,d],c,minutesAgo(30))
  const rows=await db.rpcRows<{user_id:string;games:number}>(a,'tournament_standings',['christmas-2026'])
  expect(Object.fromEntries(rows.map(r=>[r.user_id,r.games]))).toEqual({[a]:2,[b]:2,[c]:2,[d]:1})
 })
 it('statistics and duels work for Online and the Total (migration 202612060001)', async ()=>{
  const {db,players:[a,b,c,d]}=await setup()
  await db.insertRound('natural',[a,b,c],[{losers:[a]}],minutesAgo(60))
  await db.rebuild('natural')
  await bookOnline(db,'game-0001',[a,b,c,d],a,minutesAgo(40))
  await bookOnline(db,'game-0002',[a,b,c,d],b,minutesAgo(20))
  type Size={player_count:number;games:number;losses:number;elo_change:string}
  const size=async(m:string)=>(await db.rpcRows<Size>(a,'my_player_count_stats',[m])).map(r=>[r.player_count,r.games,r.losses])
  expect(await size('natural')).toEqual([[3,1,1]])
  expect(await size('online')).toEqual([[4,2,1]])
  expect(await size('total')).toEqual([[3,1,1],[4,2,1]])
  // the Total's Elo change adds up to the Total rating
  const tot=await db.rpcRows<Size>(a,'my_player_count_stats',['total'])
  expect(1200+tot.reduce((s,r)=>s+Number(r.elo_change),0)).toBeCloseTo((await db.ratings('total'))[a].rating,1)

  type Exp={player_count:number;games:number;losses:string;expected_losses:string}
  const exp=await db.rpcRows<Exp>(a,'my_expected_losses',['total'])
  expect(exp.map(r=>[r.player_count,r.games,Number(r.losses)])).toEqual([[3,1,1],[4,2,1]])
  expect(Number(exp[0].expected_losses)).toBeCloseTo(1/3,4) // everyone at 1200 before the first game
  expect(Number(exp[1].expected_losses)).toBeGreaterThan(0)

  const mates=await db.rpcRows<{user_id:string;games:number}>(a,'my_table_effect',['total'])
  expect(Object.fromEntries(mates.map(m=>[m.user_id,m.games]))).toEqual({[b]:3,[c]:3,[d]:2})
  expect(await db.rpcRows(a,'my_table_effect',['online'])).toHaveLength(3)

  await db.rpc(a,'send_friend_request',['boris'])
  await db.rpc(b,'respond_friend_request',[a,true])
  type Duel={games:number;my_losses:number;their_losses:number}
  const duel=async(m:string)=>(await db.rpcRows<Duel>(a,'duel_stats',[b,m]))[0]
  expect(await duel('total')).toMatchObject({games:3,my_losses:2,their_losses:1})
  expect(await duel('natural')).toMatchObject({games:1,my_losses:1,their_losses:0})
  expect(await duel('online')).toMatchObject({games:2,my_losses:1,their_losses:1})
 })
})
