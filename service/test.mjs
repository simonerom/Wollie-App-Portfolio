import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as engine from './index.js';
import { readFileSync } from 'node:fs';

const contract = JSON.parse(readFileSync('contract.json','utf8'));
test('versioned service identity and permission surface', () => {
  assert.equal(engine.serviceId,contract.name);
  assert.equal(engine.serviceApi,1);
  assert.ok(contract.chat_reads.every(route=>Object.hasOwn(contract.reads,route)));
  assert.ok(Object.keys(contract.writes).every(op=>!Object.hasOwn(contract.reads,op)));
});

function fixture(t) {
  const driver = new DatabaseSync(':memory:');
  t.after(()=>driver.close());
  driver.exec(engine.SCHEMA);
  const db = {
    async execAsync(sql){ driver.exec(sql); },
    async runAsync(sql,args=[]){return driver.prepare(sql).run(...args);},
    async getFirstAsync(sql,args=[]){return driver.prepare(sql).get(...args) ?? null;},
    async getAllAsync(sql,args=[]){return driver.prepare(sql).all(...args);},
    async transaction(fn) {
      driver.exec('BEGIN IMMEDIATE');
      try {const value=await fn(db);driver.exec('COMMIT');return value;}
      catch(error){driver.exec('ROLLBACK');throw error;}
    },
  };
  return {db,now:()=> '2026-12-19T10:00:00.000Z',schemaManaged:false};
}
test('account ownership and persistent identity across a restart', async t=>{
  const deps=fixture(t);
  const open=ownerId=>engine.createPortfolioStore({...deps,ownerId});
  const first=await open(1).addAccount({label:'Practice'});
  assert.equal((await open(2).accounts()).length,0);
  await open(1).renameAccount('Practice','Renamed');
  const again=await open(1).accounts();
  assert.equal(again.length,1);
  assert.equal(again[0].id,first.id);
  assert.equal(again[0].label,'Renamed');
  assert.equal(await open(2).accountById(first.id),null);
});
test('no trading operations in the service',()=>{
  assert.equal(Object.keys(contract.writes).length,8);
  assert.ok(!Object.keys(contract.writes).some(name=>/trade|withdraw|transfer|send/.test(name)));
});
test('offline discovery leaves stale account status and price history intact', async t=>{
  const deps=fixture(t);
  const store=engine.createPortfolioStore({...deps,ownerId:1});
  await store.addAccount({label:'Practice'});
  const before=await store.accounts();
  let refreshed=false;
  const reader={refreshStale(){refreshed=true;return Promise.resolve([]);},reading(){return [];}};
  const quotes=engine.createQuotes({offline:true});
  const result=await engine.portfolioQuery({uid:1,lang:'en',clock:{today:()=>deps.now().slice(0,10)},
    store,reader,quotes,history:{offline:true}},'assets',{});
  assert.equal(result.accounts.length,1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(refreshed,false);
  assert.deepEqual(await store.accounts(),before);
  assert.deepEqual(await store.snapshots('1970-01-01T00:00:00.000Z'),[]);
});
test('the engine registers only scoped routes and enforces the acting profile', async () => {
  const runtime=engine.createRuntime({
    managed:()=>true,connected:()=>false,createCoinMarket:()=>({}),coinList:()=>[],
  });
  assert.equal(runtime.module.name,contract.name);
  assert.equal(runtime.module.schema,engine.SCHEMA);
  const routes=Object.entries(runtime.routes);
  assert.ok(routes.length>0);
  for (const [path,route] of routes){
    assert.ok(path.startsWith('/modules/'+contract.name+'/') || path.startsWith('/maintenance/'+contract.name+'/'));
    const status=path.startsWith('/maintenance/')?400:403;
    await assert.rejects(route({body:{},who:()=>({uid:1,caps:new Set()}),
      HttpError:class extends Error{constructor(status){super();this.status=status;}}
    }),error=>error.status===status);
  }
});

test('cloud operation policy is enforced independently of the page', () => {
  const make=connected=>engine.createRuntime({
    managed:()=>true,connected:()=>connected,createCoinMarket:()=>({}),coinList:()=>[],
  });
  const path='/modules/portfolio/act';
  assert.equal(make(true).permitsCloud(path,{action:'set_price_key'}),false);
  assert.equal(make(false).permitsCloud(path,{action:'read_price_key'}),false);
  assert.equal(make(false).permitsCloud(path,{action:'set_small'}),true);
});
