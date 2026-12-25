import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as engine from './index.js';
import { readFileSync } from 'node:fs';

import { blockscoutFor } from './src/markets/blockscout.js';
import { readWallet } from './src/markets/wallets/readers.js';
import { walletTransactions } from './src/portfolio/transactions.js';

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

function fakeSecrets() {
  const values = new Map();
  return async (uid, op, value) => {
    assert.ok(Number.isSafeInteger(uid) && uid > 0);
    if (op === 'get') return values.get(uid) ?? null;
    if (op === 'exists') return values.has(uid);
    if (op === 'put') values.set(uid, value);
    else if (op === 'delete') values.delete(uid);
    else assert.fail('unknown operation');
    return true;
  };
}
const exampleKey = 'proapi_synthetic_test_only';
const exampleWallet = { kind:'wallet', label:'Example', id:1, chain:'eth', chains:['eth'], address:'0x'+'1'.repeat(40) };
const dates = { since:'2026-03-01', until:'2026-03-03' };
const reply = (data, status=200) => ({ status, ok:status===200, json:async()=>data });

test('only a verified replacement is saved and a limited profile cannot block its neighbor', async () => {
  const vault = fakeSecrets();
  const calls = [];
  let status = 200;
  const verify = async (target,init) => {
    calls.push({target,init});
    return reply({total_blocks:'100'}, status);
  };
  const alice = blockscoutFor(vault, 61, verify);
  const bob = blockscoutFor(vault, 62, verify);
  assert.equal(await alice.save('a'.repeat(64)), 'invalid');
  assert.equal(calls.length, 0);
  assert.equal(await alice.save(' '+exampleKey+' '), 'saved');
  assert.equal(calls[0].target,'https://api.blockscout.com/1/api/v2/stats');
  assert.equal(calls[0].init.redirect,'error');
  assert.equal(calls[0].init.headers.authorization,'Bearer '+exampleKey);
  assert.equal(await bob.source('eth'), null);
  for (const [code,error] of [[401,'invalid'], [403,'unavailable'], [429,'limited']]) {
    status = code;
    assert.equal(await alice.save('another_test_key'),error);
    assert.equal(await vault(61,'get'),exampleKey);
  }
  status = 200;
  assert.equal(await bob.save('another_test_key'),'saved');
  await alice.remove();
  assert.equal(await alice.configured(),false);
  assert.equal(await vault(62,'get'),'another_test_key');
});

test('same explorer key covers balances, transfers and history with no disclosure on errors', async () => {
  const vault = fakeSecrets();
  await vault(7,'put',exampleKey);
  let mode = 'ok';
  const calls = [];
  const explorer = blockscoutFor(vault,7,async(url, init) => {
    calls.push([url,init.headers.authorization,init.redirect]);
    if (mode === 'throw') throw Error(exampleKey);
    if (mode === 'denied') return reply({},403);
    if (mode === 'missing') return reply({},404);
    if (mode === 'incomplete') return reply({items:[]});
    if (url.endsWith(exampleWallet.address)) return reply({coin_balance:'1000000000000000000'});
    if (url.endsWith('/token-balances')) return reply([]);
    return reply({items:[],next_page_params:null});
  });
  const deps = { explorer,fetch:async()=>{throw Error('unexpected fallback');} };
  const read = () => readWallet('eth',exampleWallet.address,deps);
  assert.equal(Number((await read()).native.amount),1);
  for (const category of ['transactions','tokens','internal']) {
    assert.equal((await walletTransactions(exampleWallet,{...dates,category},deps)).complete,true);
  }
  const base='https://api.blockscout.com/1/api/v2/addresses/'+exampleWallet.address;
  assert.deepEqual(calls, ['', '/token-balances','/transactions','/token-transfers','/internal-transactions']
    .map(route=>[base+route,'Bearer '+exampleKey,'error']));
  assert.equal(await explorer.source('btc'),null);
  const source = await explorer.source('eth');
  await assert.rejects(source.fetch('https://api.blockscout.com.other.test/1/api/v2/stats', {}));
  assert.equal(calls.length,5);
  for (mode of ['throw','missing','incomplete','denied']) {
    await assert.rejects(read(),e=>!String(e).includes(exampleKey));
    const result = await walletTransactions(exampleWallet,dates,deps);
    assert.equal(result.status,'unavailable');
    if (mode==='denied') assert.match(result.reason,/Settings → Credentials → Blockscout/);
    assert.equal(result.complete,false);
    assert.ok(!JSON.stringify(result).includes(exampleKey));
  }
});

test('protected settings never prefill the key and scheduled reads use the same profile', async t=>{
  const {db,now} = fixture(t);
  const vault = fakeSecrets();
  const calls = [];
  let denied = false;
  const runtime=engine.createRuntime({
    managed:()=>true,connected:()=>true,createCoinMarket:()=>({}),coinList:{index:async()=>({})},
    nowIso:now,ownerLang:async()=> 'it',blockscoutVault:vault,
    householdClock:async()=>({today:()=>now().slice(0,10),dayOf:s=>s.slice(0,10),timeOf:s=>s.slice(11,16)}),
    portfolioFetch:async(url,init)=>{
      if (!url.startsWith('https://api.blockscout.com/')) return reply({},503);
      calls.push([url,init.headers.authorization]);
      if (denied) return reply({},403);
      if (url.endsWith('/stats')) return reply({total_blocks:'100'});
      if (url.endsWith('/token-balances')) return reply([]);
      return reply({coin_balance:url.includes('/1/api/') ? '1000000000000000000' : '0'});
    },
  });
  const page=await runtime.module.pages(db,{uid:1,lang:'it'});
  const render=async params=>JSON.stringify(await page.view('portfolio',params));
  const change='set_blockscout_key';
  assert.ok(!(await render({})).includes(change));
  assert.ok((await render({secure_input:'1'})).includes(change));
  const result=await page.act(change,{api_key:exampleKey},{});
  assert.equal(result.ok,true);
  const configured=await render({secure_input:'1'});
  assert.ok(configured.includes('remove_blockscout_key'));
  assert.ok(!(JSON.stringify(result)+configured).includes(exampleKey));
  assert.equal(await vault(2,'get'),null);
  const store = runtime.portfolioStoreFor(db,1);
  await store.addAccount(exampleWallet);
  const controls = async section => render({secure_input:'1', protected_section:section});
  const accounts = await controls('accounts');
  assert.ok(accounts.includes('add_account') && accounts.includes(exampleWallet.label));
  assert.ok(!accounts.includes(change));
  const keys = await controls('credentials');
  assert.ok(keys.includes(change) && !keys.includes(exampleKey) && !keys.includes('add_account'));
  assert.ok(!(await controls('plans')).includes(change));
  await assert.rejects(controls('other'));
  const hourly=await runtime.routes['/maintenance/portfolio/hourly']({body:{uid:1},db});
  assert.ok(calls.some(([url,key])=>url.endsWith(exampleWallet.address) && key==='Bearer '+exampleKey));
  assert.ok(!JSON.stringify(hourly).includes(exampleKey));
  const balance=await store.balances();
  assert.ok(balance.some(b=>b.symbol==='ETH' && Number(b.amount)===1));
  await db.runAsync("UPDATE portfolio_account SET read_at='2025-01-01',tried_at='2025-01-01'");
  await db.runAsync("UPDATE portfolio_balance SET seen_at='2025-01-01'");
  const before=await store.balances();
  denied = true;
  const blocked=await runtime.routes['/maintenance/portfolio/hourly']({body:{uid:1},db});
  assert.equal(blocked.reads[0].status,'failed');
  assert.deepEqual(await store.balances(),before);
  assert.equal((await store.accounts())[0].readAt,'2025-01-01');
  assert.match((await store.accounts())[0].note,/Settings → Credentials → Blockscout/);
  assert.equal((await page.act('remove_blockscout_key',{},{})).ok,true);
  assert.equal(await vault(1,'get'),null);
  assert.equal((await store.accounts()).length,1);
});

test('Base plan restriction allows partial balances only and never forwards the key to RPC', async () => {
  const vault = fakeSecrets();
  await vault(7, 'put', exampleKey);
  const explorer = blockscoutFor(vault, 7, async () => reply({}, 402));
  const methods = [];
  const deps = {explorer, fetch: async (url, init) => {
    assert.equal(new URL(url).hostname, 'mainnet.base.org');
    assert.ok(!JSON.stringify(init).includes(exampleKey));
    const {id,method} = JSON.parse(init.body);
    methods.push(method);
    return reply({id,jsonrpc:'2.0',result:{eth_chainId:'0x2105',eth_blockNumber:'0x25',eth_getBalance:'0xde0b6b3a7640000'}[method]});
  }};
  const result = await readWallet('base', exampleWallet.address, deps);
  assert.equal(Number(result.native.amount), 1);
  assert.match(JSON.stringify(result), /listed|public_rpc/);
  const history = await walletTransactions({...exampleWallet,chain:'base',chains:['base']}, dates, deps);
  assert.equal(history.complete,false);
  assert.match(history.reason,/plan does not include/);
  assert.deepEqual(methods,['eth_chainId','eth_blockNumber','eth_getBalance']);
});

test('keeps existing prices usable and moves replacement keys outside SQLite, scoped to one owner', async t=>{
  const {db,now} = fixture(t);
  const priceVault = fakeSecrets();
  const runtime = engine.createRuntime({
    managed:()=>false,connected:()=>true,createCoinMarket:()=>({}),coinList:{index:async()=>({})},
    nowIso:now,ownerLang:async()=> 'en',priceVault,
  });
  const store = runtime.portfolioStoreFor(db, 3);
  const caps = new Set(['manage_portfolio']);
  await db.runAsync('INSERT INTO portfolio_rules(owner_id,cg_key,cg_key_checked,updated_at) VALUES (?,?,?,?)',
      [3,'previous-key',now(),now()]);
  assert.equal((await store.rules()).cgKey,'previous-key');
  await store.setApiKey('replacement-key',now());
  assert.equal((await db.getFirstAsync('SELECT cg_key FROM portfolio_rules WHERE owner_id=3')).cg_key,null);
  assert.equal(await runtime.portfolioKey(db,3,caps),'replacement-key');
  assert.equal(await runtime.portfolioKey(db,4,caps),null);
  assert.equal(await runtime.portfolioKey(db,3,new Set()),null);
  await store.setApiKey(null);
  assert.equal(await runtime.portfolioKey(db,3,caps), null);
  assert.equal(await priceVault(3,'get'),null);
});
