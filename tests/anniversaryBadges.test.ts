// Founder and anniversary badges, and the app totals for the Home banner (migration 202611250001).
import {describe,it,expect} from 'vitest'
import {Db} from './sql/db'

const T=180_000
type Rep={user_id:string;stars:number;badges:string[]}
const badges=async(db:Db,asUser:string,users:string[])=>
 Object.fromEntries((await db.rpcRows<Rep>(asUser,'player_reputation',[users])).map(r=>[r.user_id,r.badges]))

describe('anniversary badges',()=>{
 it('gives founders and anniversary players their badges by Zurich date',async()=>{
  const db=await Db.create()
  const [a,b,c,d,e,f]=await db.users('alice','bob','carol','dave','erin','frank')
  // Early in the month.
  await db.insertRound('natural',[a,b,c],[{losers:[c]}],new Date('2026-10-28T19:00:00Z'))
  // 00:30 on 26 Nov in Zurich (23:30 UTC on the 25th): the anniversary day.
  await db.insertRound('natural',[b,d,e],[{losers:[e]}],new Date('2026-11-25T23:30:00Z'))
  // 00:30 on 27 Nov in Zurich: too late for either badge.
  await db.insertRound('natural',[c,e,f],[{losers:[f]}],new Date('2026-11-26T23:30:00Z'))
  const got=await badges(db,a,[a,b,c,d,e,f])
  expect(got[a]).toEqual(['founder'])
  expect(got[b]).toEqual(['founder','anniversary'])
  expect(got[c]).toEqual(['founder'])
  expect(got[d]).toEqual(['founder','anniversary'])
  expect(got[e]).toEqual(['founder','anniversary'])
  expect(got[f]).toEqual([])
  // Stars are unchanged alongside.
  expect((await db.rpcRows<Rep>(a,'player_reputation',[[a]]))[0].stars).toBe(5)
 },T)

 it('ignores rounds whose only game was voided or never resolved',async()=>{
  const db=await Db.create()
  const [a,b,c]=await db.users('alice','bob','carol')
  await db.insertRound('natural',[a,b,c],[{losers:[c],state:'void'}],new Date('2026-11-26T12:00:00Z'))
  await db.insertRound('natural',[a,b,c],[{losers:[],state:'unresolved'}],new Date('2026-11-26T13:00:00Z'))
  expect(await badges(db,a,[a,b,c])).toEqual({[a]:[],[b]:[],[c]:[]})
  // A tied game is a recorded result.
  await db.insertRound('double_single',[a,b,c],[{losers:[b,c],state:'tied'}],new Date('2026-11-26T14:00:00Z'))
  expect((await badges(db,a,[b]))[b]).toEqual(['founder','anniversary'])
 },T)

 it('counts recorded games and the players in them for the banner',async()=>{
  const db=await Db.create()
  const [a,b,c,d]=await db.users('alice','bob','carol','dave')
  await db.insertRound('natural',[a,b,c],[{losers:[c]},{losers:[a]}],new Date('2026-11-01T12:00:00Z'))
  await db.insertRound('natural',[a,b,d],[{losers:[d],state:'void'}],new Date('2026-11-02T12:00:00Z'))
  expect(await db.rpc(d,'app_totals')).toEqual({games:2,players:3})
 },T)
})

type Standing={user_id:string;username:string;rating:number;games:number;losses:number;qualified:boolean}
describe('anniversary tournament',()=>{
 it('replays only natural games of 26–27 Nov from 400, matching the real Elo from a fresh start',async()=>{
  const db=await Db.create()
  const [a,b,c,d]=await db.users('alice','bob','carol','dave')
  const t0=Date.parse('2026-11-26T08:00:00Z')
  const rounds:[string[],string[][]][]=[
   [[a,b,c],[[c],[c]]],[[a,b,c],[[b],[c]]],[[a,b,c,d],[[d],[a]]],[[a,b,c],[[a],[c]]],[[b,c,d],[[d],[b]]],
  ]
  for(const [i,[players,games]] of rounds.entries())
   await db.insertRound('natural',players,games.map(losers=>({losers})),new Date(t0+i*3_600_000))
  // Outside: before the window, after it (00:30 on 28 Nov in Zurich), and another mode.
  await db.insertRound('double_single',[a,b,c],[{losers:[a]}],new Date('2026-11-26T12:30:00Z'))
  await db.setFormula('v2') // as in production since 2026-10-26
  await db.rebuildAll()
  const real=await db.ratings('natural')
  await db.insertRound('natural',[a,b,c],[{losers:[a]}],new Date('2026-11-25T22:00:00Z'))
  await db.insertRound('natural',[a,b,d],[{losers:[d]}],new Date('2026-11-27T23:30:00Z'))
  const s=await db.rpcRows<Standing>(d,'tournament_standings')
  // Ranked players first, by rating; then those still short of 5 games.
  expect(s.map(x=>x.qualified)).toEqual([true,true,true,false])
  for(const row of s){
   expect(Number(row.rating)-400).toBeCloseTo(Number(real[row.user_id].rating)-1200,6)
   expect(row.games).toBe(real[row.user_id].games)
   expect(row.losses).toBe(real[row.user_id].losses)
   expect(row.qualified).toBe(row.games>=5)
  }
  expect(s.find(x=>x.user_id===d)).toMatchObject({games:4,qualified:false})
  expect(s.filter(x=>x.qualified).map(x=>Number(x.rating))).toEqual(s.filter(x=>x.qualified).map(x=>Number(x.rating)).sort((p,q)=>q-p))
  // Zero-sum: the field still averages 400.
  expect(s.reduce((t,x)=>t+Number(x.rating),0)/s.length).toBeCloseTo(400,6)
 },T)
})

describe('month 1 review',()=>{
 it('sums up your first month, up to the end of 25 Nov',async()=>{
  const db=await Db.create()
  const [a,b,c,d]=await db.users('alice','bob','carol','dave')
  await db.insertRound('natural',[a,b,c],[{losers:[b]},{losers:[c]}],new Date('2026-10-27T18:00:00Z'))
  await db.insertRound('natural',[a,b,c],[{losers:[b]},{losers:[a]}],new Date('2026-10-28T18:00:00Z'))
  await db.insertRound('double_single',[a,b,d],[{losers:[b]}],new Date('2026-11-03T18:00:00Z'))
  await db.insertRound('natural',[a,c,d],[{losers:[c],state:'void'}],new Date('2026-11-04T18:00:00Z'))
  // 00:30 on 26 Nov in Zurich: not month 1.
  await db.insertRound('natural',[a,b,c],[{losers:[a]}],new Date('2026-11-25T23:30:00Z'))
  await db.rebuildAll()
  const r=await db.rpc<any>(a,'my_month_review')
  expect(r).toMatchObject({games:5,losses:1,days:3,players_met:3,longest_clean_run:3,favourite_mode:'natural'})
  expect(r.rival).toMatchObject({id:b,name:'bob',games:5})
  expect(r.peak.mode).toBe('natural')
  expect(Number(r.peak.rating)).toBeGreaterThan(1200)
  expect(Number(r.best_gain)).toBeGreaterThan(0)
  // Someone with no games in month 1.
  const [e]=await db.users('erin')
  expect(await db.rpc<any>(e,'my_month_review')).toMatchObject({games:0,longest_clean_run:0,peak:null,rival:null})
 },T)
})
