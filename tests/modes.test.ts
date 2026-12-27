import {describe,expect,it} from 'vitest'
import {Db} from './sql/db'

// Physical (natural) and Online are the only modes left; the old modes are kept but cannot be started.
describe('physical and online modes', ()=>{
 it('only Physical tables can be created', async ()=>{
  const db=await Db.create({allModesStartable:false})
  const [a]=await db.users('anna')
  await expect(db.rpc(a,'create_table',['natural',null])).resolves.toBeTruthy()
  for(const mode of ['double_single','single_double','double_double','online','speedrun'])
   await expect(db.rpc(a,'create_table',[mode,null])).rejects.toThrow(/not available/)
 })
 it('every player has an Online rating starting at 1200', async ()=>{
  const db=await Db.create({allModesStartable:false})
  const [a]=await db.users('anna')
  const rows=await db.rows<{rating:number;games:number}>(`select rating,games from public.ratings where user_id=$1 and mode='online'`,[a])
  expect(rows).toEqual([{rating:1200,games:0}])
 })
 it('players who existed before the migration get an Online rating too', async ()=>{
  const db=await Db.create({before:'202612040001_online_mode.sql'})
  const [a]=await db.users('anna')
  await db.applyMigration('202612040001_online_mode.sql')
  await db.applyMigration('202612040002_physical_and_online_only.sql')
  const rows=await db.rows(`select 1 from public.ratings where user_id=$1 and mode='online'`,[a])
  expect(rows).toHaveLength(1)
 })
})
