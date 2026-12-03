// Christmas tournament and tournaments by id (migration 202612030001).
import {describe,it,expect} from 'vitest'
import {Db} from './sql/db'

const T=180_000
type Standing={user_id:string;username:string;rating:number;games:number;losses:number;qualified:boolean}

describe('christmas tournament',()=>{
 it('replays natural games of 7–20 Dec (Zurich) from 400, 10 games to rank, matching the real Elo from a fresh start',async()=>{
  const db=await Db.create()
  const [a,b,c,d]=await db.users('alice','bob','carol','dave')
  // 00:30 on 7 Dec in Zurich, then one round a day; dave sits out the last two.
  const t0=Date.parse('2026-12-06T23:30:00Z')
  const losers=[[c],[b],[a],[c],[a],[b]]
  for(let i=0;i<6;i++){
   const players=i<4?[a,b,c,d]:[a,b,c]
   await db.insertRound('natural',players,[{losers:losers[i]},{losers:[players[(i+1)%players.length]]}],new Date(t0+i*2*86_400_000))
  }
  await db.insertRound('double_single',[a,b,c],[{losers:[a]}],new Date('2026-12-10T12:00:00Z'))
  await db.setFormula('v2')
  await db.rebuildAll()
  const real=await db.ratings('natural')
  // Outside the window: 23:30 on 6 Dec and 00:30 on 21 Dec in Zurich.
  await db.insertRound('natural',[a,b,d],[{losers:[a]}],new Date('2026-12-06T22:30:00Z'))
  await db.insertRound('natural',[a,b,d],[{losers:[d]}],new Date('2026-12-20T23:30:00Z'))
  const s=await db.rpcRows<Standing>(d,'tournament_standings',['christmas-2026'])
  expect(s).toHaveLength(4)
  for(const row of s){
   expect(Number(row.rating)-400).toBeCloseTo(Number(real[row.user_id].rating)-1200,6)
   expect(row.games).toBe(real[row.user_id].games)
   expect(row.losses).toBe(real[row.user_id].losses)
   expect(row.qualified).toBe(row.games>=10)
  }
  expect(s.find(x=>x.user_id===d)).toMatchObject({games:8,qualified:false})
  expect(s.map(x=>x.qualified)).toEqual([true,true,true,false])
 },T)

 it('keeps the anniversary standings under both calls and ignores unknown tournaments',async()=>{
  const db=await Db.create()
  const [a,b,c]=await db.users('alice','bob','carol')
  await db.insertRound('natural',[a,b,c],[{losers:[c]}],new Date('2026-11-26T12:00:00Z'))
  await db.insertRound('natural',[a,b,c],[{losers:[a]}],new Date('2026-12-08T12:00:00Z'))
  const old=await db.rpcRows<Standing>(a,'tournament_standings')
  expect(old.map(x=>x.games)).toEqual([1,1,1])
  expect(await db.rpcRows<Standing>(a,'tournament_standings',['anniversary-2026'])).toEqual(old)
  expect(await db.rpcRows<Standing>(a,'tournament_standings',['nope'])).toEqual([])
 },T)
})
