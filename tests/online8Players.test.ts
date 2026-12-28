import {createHash} from 'node:crypto'
import {describe,expect,it} from 'vitest'
import {Db} from './sql/db'

// Ranked games from Durak Online with 7 and 8 players count too (migration 202612270001).
const SECRET='test-secret-0123456789abcdef'
const NAMES=['anna','boris','clara','dima','elena','fedor','galina','hugo','irina']

async function setup(){
 const db=await Db.create({allModesStartable:false})
 await db.pg.query(`insert into private.online_config(secret_sha256) values($1)`,[createHash('sha256').update(SECRET,'utf8').digest('hex')])
 return {db,players:await db.users(...NAMES)}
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
const book=(db:Db,ref:string,players:string[],durak:string,speedrun=false)=>asAnon<{id:string}>(db,
 `select public.record_online_game($1,$2,$3::uuid[],$4::uuid,now()-interval '10 minutes',$5) as id`,[SECRET,ref,players,durak,speedrun])
const luck=(db:Db,ref:string,names:string[],total:number[])=>asAnon<{ok:boolean}>(db,
 `select public.record_online_luck($1,$2,$3::text[],$4::numeric[],$4::numeric[],$4::numeric[],6) as ok`,[SECRET,ref,names,total]).then(r=>r.ok)

describe('online games with 7 and 8 players',()=>{
 for(const n of [7,8]) for(const speedrun of [false,true]) it(`books ${n} players (${speedrun?'speedrun':'online'}): zero-sum, with every seat and the luck`,async()=>{
  const {db,players}=await setup()
  const table=players.slice(0,n), durak=table[n-1]
  await book(db,'game-0001',table,durak,speedrun)
  const r=await db.ratings(speedrun?'speedrun':'online')
  expect(table.reduce((sum,p)=>sum+r[p].rating,0)).toBeCloseTo(1200*n,6)
  expect(r[durak].rating).toBeLessThan(1200)
  for(const p of table.slice(0,-1)) expect(r[p].rating).toBeGreaterThan(1200)
  expect(table.map(p=>r[p].games)).toEqual(table.map(()=>1))
  expect(await db.rows(`select user_id,seat from public.round_players order by seat`)).toEqual(table.map((user_id,i)=>({user_id,seat:i+1})))

  const values=table.map((_,i)=>i-(n-1)/2)
  expect(await luck(db,'game-0001',NAMES.slice(0,n),values)).toBe(true)
  const stored=await db.rows<{username:string;luck:string}>(`select p.username,l.luck::text from private.online_luck l join public.profiles p on p.id=l.user_id order by p.username`)
  expect(stored.map(s=>[s.username,Number(s.luck)])).toEqual(NAMES.slice(0,n).map((name,i)=>[name,values[i]]))
 })

 it('knows the neighbours at a table of 8',async()=>{
  const {db,players}=await setup()
  await book(db,'game-0001',players.slice(0,8),players[3])
  const seats=await db.rpcRows<{relation:string;username:string}>(players[0],'my_seat_stats',[])
  expect(seats.map(s=>[s.relation,s.username])).toEqual([['after','boris'],['before','hugo']])
 })

 it('still refuses 9 players, and books nothing',async()=>{
  const {db,players}=await setup()
  await expect(book(db,'game-0001',players,players[0])).rejects.toThrow(/3 to 8 players/)
  await expect(luck(db,'game-0001',NAMES,NAMES.map(()=>0))).rejects.toThrow(/One luck value per player/)
  expect((await db.ratings('online'))[players[0]].games).toBe(0)
 })
})
