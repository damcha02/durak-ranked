import {createHash} from 'node:crypto'
import {describe,expect,it} from 'vitest'
import {Db} from './sql/db'

// Luck of Online games, booked by Durak Online's luck service, and the friends' luck ranking
// (migration 202612160001).
const SECRET='test-secret-0123456789abcdef'
const sha256=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex')

async function setup(){
 const db=await Db.create({allModesStartable:false})
 await db.pg.query(`insert into private.online_config(secret_sha256) values($1)`,[sha256(SECRET)])
 const players=await db.users('anna','boris','clara','dima')
 return {db,players}
}

/** Runs one call as role anon (public key only), like the game server and the luck service. */
async function asAnon<T>(db:Db,sql:string,params:unknown[]){
 await db.pg.exec('begin')
 try{
  await db.pg.query(`select set_config('request.jwt.claim.sub','',true)`)
  await db.pg.exec('set local role anon')
  const r=await db.one<T>(sql,params)
  await db.pg.exec('commit')
  return r
 }catch(e){await db.pg.exec('rollback');throw e}
}
const book=(db:Db,ref:string,players:string[],durak:string)=>asAnon<{id:string}>(db,
 `select public.record_online_game($1,$2,$3::uuid[],$4::uuid,$5::timestamptz) as id`,
 [SECRET,ref,players,durak,new Date(Date.now()-10*60_000).toISOString()])
const luck=(db:Db,ref:string,names:string[],total:number[],{secret=SECRET,version=6}={})=>asAnon<{ok:boolean}>(db,
 `select public.record_online_luck($1,$2,$3::text[],$4::numeric[],$5::numeric[],$6::numeric[],$7) as ok`,
 [secret,ref,names,total,total.map(t=>t/2),total.map(t=>t/2),version]).then(r=>r.ok)
const stored=(db:Db)=>db.rows<{username:string;luck:string}>(`select p.username,l.luck::text from private.online_luck l
 join public.profiles p on p.id=l.user_id order by p.username`)
const befriend=async(db:Db,a:string,b:string,bName:string)=>{
 await db.rpc(a,'send_friend_request',[bName])
 await db.rpc(b,'respond_friend_request',[a,true])
}
type LuckRow={username:string;games:number;luck:string;avg_luck:string}

describe('online luck',()=>{
 it('books the luck of a game by seat, and booking again replaces it',async()=>{
  const {db,players:[a,b,c]}=await setup()
  await book(db,'game-0001',[a,b,c],c)
  expect(await luck(db,'game-0001',['anna','boris','clara'],[5.5,1.25,-6.75])).toBe(true)
  expect(await stored(db)).toEqual([{username:'anna',luck:'5.50'},{username:'boris',luck:'1.25'},{username:'clara',luck:'-6.75'}])
  expect(await luck(db,'game-0001',['anna','boris','clara'],[1,2,-3],{version:7})).toBe(true)
  expect((await stored(db)).map(r=>r.luck)).toEqual(['1.00','2.00','-3.00'])
 })

 it('matches by seat even when a player renamed since the game',async()=>{
  const {db,players:[a,b,c]}=await setup()
  await book(db,'game-0002',[c,a,b],a)
  await db.rpc(a,'set_username',['annika'])
  expect(await luck(db,'game-0002',['clara','anna','boris'],[3,-4,1])).toBe(true)
  expect(await stored(db)).toEqual([{username:'annika',luck:'-4.00'},{username:'boris',luck:'1.00'},{username:'clara',luck:'3.00'}])
 })

 it('falls back to usernames for games without seats, and refuses when they do not match',async()=>{
  const {db,players:[a,b,c]}=await setup()
  const {id}=await book(db,'game-0003',[a,b,c],b)
  await db.pg.query(`update public.round_players set seat=null where round_id=(select round_id from public.round_games where id=$1)`,[id])
  expect(await luck(db,'game-0003',['boris','clara','dima'],[1,2,-3])).toBe(false) // dima did not play
  expect(await stored(db)).toEqual([])
  expect(await luck(db,'game-0003',['clara','anna','boris'],[2,1,-3])).toBe(true)
  expect(await stored(db)).toEqual([{username:'anna',luck:'1.00'},{username:'boris',luck:'-3.00'},{username:'clara',luck:'2.00'}])
 })

 it('needs the secret, a booked game and sane values',async()=>{
  const {db,players:[a,b,c]}=await setup()
  await book(db,'game-0004',[a,b,c],a)
  await expect(luck(db,'game-0004',['anna','boris','clara'],[1,1,-2],{secret:'wrong'})).rejects.toThrow(/Not allowed/)
  expect(await luck(db,'game-9999',['anna','boris','clara'],[1,1,-2])).toBe(false)
  await expect(luck(db,'game-0004',['anna','boris'],[1,-1])).rejects.toThrow(/One luck value per player/)
  await expect(luck(db,'game-0004',['anna','boris','clara'],[1,1,-500])).rejects.toThrow(/Invalid luck/)
  await expect(luck(db,'game-0004',['anna','Anna','clara'],[1,1,-2])).rejects.toThrow(/exactly once/)
  await expect(db.rows(`select 1 from private.online_luck`)).resolves.toEqual([])
 })

 it('ranks you and your friends by average luck per game, without strangers',async()=>{
  const {db,players:[a,b,c,d]}=await setup()
  await befriend(db,a,b,'boris')
  await befriend(db,a,c,'clara')
  await book(db,'game-0005',[a,b,c],c); await luck(db,'game-0005',['anna','boris','clara'],[4,6,-10])
  await book(db,'game-0006',[a,b,d],d); await luck(db,'game-0006',['anna','boris','dima'],[8,-6,-2])
  const rows=await db.rpcRows<LuckRow>(a,'friends_luck',[])
  expect(rows.map(r=>[r.username,r.games,Number(r.luck),Number(r.avg_luck)])).toEqual([
   ['anna',2,12,6],['boris',2,0,0],['clara',1,-10,-10],
  ])
  // boris is only friends with anna: he sees the two of them
  expect((await db.rpcRows<LuckRow>(b,'friends_luck',[])).map(r=>r.username)).toEqual(['anna','boris'])
 })
})
