'use strict';
const assert = require('node:assert/strict');
const H = require('../src/core/hub');
const adapter = require('../src/game-adapter');
for (const f of ['commands','guard','market-listings','bag','by-name','auditor']) require('../src/features/' + f);
const key = 'axe_t12|rare#unique';
const listingPrice = 1250000;
const fresh = () => ({ at:Date.now(), last:listingPrice, q:{ src:'sales', fair:listingPrice, ask:listingPrice, sellable:true, sure:true, days:1, sold7:7, sold14:14 } });
function reset() {
  let captures = 0;
  const g = {accId:1, inGame:true, status:'online', pending:[], win:{
    isDestroyed:()=>false, isFocused:()=>false, webContents:{capturePage:()=>{ captures++; assert.fail('market pricing must not capture the game window'); }}
  },
    adapter:{inv:new Map([[key,1]]),bound:new Set(),locks:new Set()},
    data:{stats:{weightPct:91},log(){},itemPrices:new Map([[key,fresh()]])}};
  const sent = [];
  H.store = {data:{settings:{},accounts:[{id:1},{id:2}]},save(){}};
  Object.assign(H, {games:new Map([[1,g]]),rt:id=>H.games.get(id),account:id=>H.store.data.accounts.find(a=>a.id===id),
    baseOf:adapter.baseOf,rarityOf:adapter.rarityOf,pretty:adapter.pretty,log:{info(){},warn(){}},sleep:async()=>{},
    priceGear:async()=>{},pushState(){},isPremium:()=>true,guardDoneToday:()=>({salvaged:[]}),
    sendInput:async (_,m)=>{sent.push(m);return true;}});
  return {g,sent,captureCount:()=>captures};
}
(async () => {
  {
    const {sent,captureCount} = reset();
    const realSetTimeout = global.setTimeout;
    try {
      global.setTimeout = callback => callback();
      assert(await H.requestPrice(1,key,'live'));
    } finally { global.setTimeout = realSetTimeout; }
    assert.deepEqual(sent.map(message => [message.type, message.itemId]), [
      ['marketItem', key], ['marketGuide', key]
    ]);
    assert.equal(captureCount(),0);
  }
  {
    const {g,sent} = reset();
    const p = {at:Date.now(),last:22000,q:{src:'sales',sold14:3,soldAny:3,fair:22000,ask:22000}};
    g.data.itemPrices.set(key,p);
    H.sendInput = async (_,m) => { sent.push(m); g.adapter.inv.delete(m.itemId); return true; };
    const run = () => H.gameCommand(1,'salvage',{itemIds:[key],onlyWorthless:true,automatic:true});
    const ok = await run();
    assert.deepEqual(ok.confirmed,[key]);
    g.adapter.inv.set(key,1);
    p.q.fair = 2000000;
    await run();
    assert.equal(sent.length,1,'recheck price immediately before salvage');
  }
  {
    const {g,sent,captureCount} = reset();
    const r = await H.bagRun(1);
    assert.deepEqual(sent.map(m=>m.type),['marketList'],'never salvage after an unanswered listing');
    assert.equal(captureCount(),0);
    assert.equal(H.bagLedger(1).fees,0); assert.equal(H.bagLedger(1).listedN,0);
    assert.equal(r.ok,false); assert.equal(H.account(1).bdOnce,undefined);
    await H.bagRun(1); assert.equal(sent.length,1,'no retry while waiting');
    assert.equal(H.auditCheck(1,{type:'salvage',itemId:key}).ok,false);
    assert.equal(g.adapter.inv.get(key),1);
    g.adapter.inv.delete(key);
    const row = {itemId:key,qty:1,price:listingPrice,at:Date.now()};
    H.onMyListings(1,[row]); H.onMyListings(1,[row]);
    assert.equal(H.bagLedger(1).fees,12500,'late board confirmation counts exactly once');
    assert.equal(H.bagLedger(1).listedN,1);
  }
  {
    const {g,sent} = reset();
    H.sendInput = async (_,m) => { sent.push(m); g.lastMarket = {ok:true,at:Date.now()}; g.adapter.inv.delete(key); return true; };
    const r = await H.bagRun(1);
    assert.equal(r.listed,1); assert.equal(H.bagLedger(1).fees,12500);
    assert.equal(H.guardRules(g,key).action,'wait');
    g.pending = []; g.adapter.inv.set(key,1);
    assert.equal(H.guardRules(g,key).action,'list','manual recall is not a failed sale');
    H.account(1).bdUnsold = [key];
    assert.equal(H.guardRules({...g,accId:2},key).action,'list');
    assert.equal(H.guardRules(g,key).action,'wait','a verified unsold return worth 1.25M is kept, not listed again and not salvaged (2.1.9)');
  }
  {
    const {g,sent} = reset();
    g.data.itemPrices.set(key,{at:Date.now()-31*60000,last:10,q:{fair:10,src:'sales'}});
    await H.bagRun(1);
    assert.deepEqual(sent,[],'stale cheap price should not destroy gear');
    g.adapter.bound.add(key);
    for (const type of ['salvage','sell','marketList']) assert.equal(H.auditCheck(1,{type,itemId:key}).ok,false);
    g.adapter.bound.clear(); H.keepAdd('axe_t12');
    for (const type of ['salvage','sell','marketList']) assert.equal(H.auditCheck(1,{type,itemId:key}).ok,false);
  }
  {
    const {g,sent} = reset();
    const one = 'ring_t1#a', two = 'ring_t1#b';
    g.adapter.inv = new Map([[one,1],[two,1]]);
    H.sendInput = async (_,m) => { sent.push(m.itemId); g.adapter.inv.delete(m.itemId); g.adapter.bound.add(two); return true; };
    const r = await H.gameCommand(1,'salvage',{itemIds:[one,one,two]});
    assert.deepEqual(sent,[one]); assert.deepEqual(r.confirmed,[one]);
  }
  {
    const {g,sent} = reset();
    const {AccountData} = require('../src/session-data');
    const data = new AccountData();
    const t = Date.now() - 31*60000;
    data.ingest({type:'market',id:key,q:fresh().q,t});
    data.ingest({type:'market',id:key,q:{src:'series',fair:5},t:t+25*60000});
    assert.equal(data.itemPrices.get(key).qAt,t);
    g.data.itemPrices = data.itemPrices;
    await H.bagRun(1);
    data.ingest({type:'market',id:key,q:{src:'series',fair:5},t:Date.now()});
    await H.bagRun(1);
    assert.deepEqual(sent,[],'board refresh cannot keep an old guide alive or justify salvage');
  }
  {
    const {g} = reset();
    const gear = 'ring_t1|a:1,b:2#sale';
    g.adapter.inv.set(gear,1);
    g.win.webContents = {executeJavaScript:async code => {
      if (code.includes(gear)) g.adapter.inv.delete(gear);
      return true;
    }};
    assert.equal((await H.gameCommand(1,'sellNpc',{items:[{itemId:gear,qty:1}]})).n,1);
    const late = 'ring_t1#late';
    g.adapter.inv.set(late,1);
    H.sendInput = async () => true;
    let elapsed = 0;
    H.sleep = async ms => { elapsed += ms; if (elapsed >= 2200) g.adapter.inv.delete(late); };
    assert.deepEqual((await H.gameCommand(1,'salvage',{itemIds:[late]})).confirmed,[late]);
    g.adapter.inv.set('drop_fang',5);
    g.adapter.inv.set('drop_hide',2);
    g.win.webContents = {executeJavaScript:async code => {
      if (code.includes('drop_fang')) g.adapter.inv.delete('drop_fang');
      return true;
    }};
    const result = await H.gameCommand(1,'sellNpc',{items:[{itemId:'drop_fang',qty:5},{itemId:'drop_hide',qty:2}]});
    assert.equal(result.n,1,'do not count a refused stack');
    assert.equal((await H.runCommand(1,'sellNpc',{items:[{itemId:'drop_hide',qty:2}]})).ok,false);
  }
  {
    const {g} = reset();
    H.sendInput = async () => { g.lastMarket = {ok:true,at:Date.now()}; return true; };
    const cmd = {itemId:key,qty:1,unitPrice:250000};
    const inFlight = H.gameCommand(1,'marketList',cmd);
    assert.equal((await H.gameCommand(1,'marketList',cmd)).ok,false);
    assert.equal((await inFlight).unsure,true,'a generic market ack alone does not prove the gear left');
  }
  {
    const {g,sent} = reset();
    H.sleep = async () => { g.lastNotice = {text:'warp cooldown',at:Date.now()}; };
    const cmd = {itemId:key,qty:1,unitPrice:250000};
    assert.equal((await H.gameCommand(1,'marketList',cmd)).unsure,true);
    assert(H.listingPending(g,key));
    for (const type of ['sell','salvage','marketList']) assert(!H.auditCheck(1,{type,itemId:key}).ok);
    await H.gameCommand(1,'marketList',cmd);
    assert.equal(sent.length,1);
    g.pending[0].at -= 61 * 60000;
    H.marketTick();
    assert(H.listingPending(g,key),'no reply is not a refusal');
    H.onMyListings(1,[],{ids:[123]});
    assert(H.listingPending(g,key),'missing rows do not prove rejection');
    H.onMyListings(1,[],{ids:[]});
    assert(!H.listingPending(g,key),'complete board and piece still in bag');
  }
  {
    const {g} = reset();
    let ticks = 0;
    H.sleep = async () => {
      if (++ticks === 1) g.lastNotice = {text:'warp cooldown',at:Date.now()};
      else { g.lastMarket = {ok:true,at:Date.now()}; g.adapter.inv.delete(key); }
    };
    assert((await H.gameCommand(1,'marketList',{itemId:key,qty:1,unitPrice:250000})).ok);
  }
  {
    // no reply stays held (above) but not for ever: after 24 h a piece still in the bag is free again, one that left the bag is 'notSeen'
    const {g,sent} = reset();
    H.addPending(g,key,1,250000,false);
    g.pending[0].at -= 23 * 3600000; H.marketTick();
    assert(H.listingPending(g,key),'still held at 23 h');
    g.pending[0].at -= 2 * 3600000; H.marketTick();
    assert(!H.listingPending(g,key),'free after 24 h'); assert.equal(g.pending.length,0);
    H.addPending(g,key,1,250000,false); g.adapter.inv.delete(key);
    g.pending[0].at -= 25 * 3600000; H.marketTick();
    assert(!H.listingPending(g,key)); assert.equal(g.pending.length,0);
    // past 1 h the market is asked every 10 minutes, not every 50 seconds
    H.addPending(g,key,1,250000,false); g.pending[0].at -= 2 * 3600000;
    sent.length = 0; g.myListings = {list:[],at:Date.now() - 5 * 60000};
    H.marketTick(); assert.equal(sent.length,0,'asked again after 5 minutes');
    g.myListings.at = Date.now() - 11 * 60000; H.marketTick();
    assert.deepEqual(sent.map(m => m.type),['marketQuery']);
    // a young waiting piece is still asked every 50 seconds
    g.pending[0].at = Date.now() - 6 * 60000; sent.length = 0; g.myListings.at = Date.now() - 60 * 1000; H.marketTick();
    assert.deepEqual(sent.map(m => m.type),['marketQuery']);
  }
  {
    // an NPC sale is confirmed when the stack went down, even if the same drop arrives again while we wait
    const {g} = reset();
    g.adapter.inv.set('drop_fang',5);
    g.win.webContents = {executeJavaScript:async code => { if (code.includes('drop_fang')) g.adapter.inv.set('drop_fang',1); return true; }};
    const r = await H.gameCommand(1,'sellNpc',{items:[{itemId:'drop_fang',qty:5}]});
    assert.equal(r.n,1); assert(r.ok);
    // a stack that did not change is still not counted
    g.adapter.inv.set('drop_hide',2);
    g.win.webContents = {executeJavaScript:async () => true};
    assert.equal((await H.gameCommand(1,'sellNpc',{items:[{itemId:'drop_hide',qty:2}]})).ok,false);
  }
  {
    // A listing below the market floor is marked unsold at cancellation and salvaged when it returns late.
    const {g,sent} = reset();
    const lowPrice = 250000;
    const quote = fresh();
    g.data.itemPrices.set(key, { ...quote, last: lowPrice, q: { ...quote.q, fair: lowPrice, ask: lowPrice } });
    H.account(1).bdListed = [key.slice(key.lastIndexOf('#') + 1)];
    H.marketMiss = () => {};
    H.sendInput = async (_,m) => {
      sent.push(m);
      if (m.type === 'marketQuery') g.myListings = {list:[{id:'L1',itemId:key,qty:1,price:lowPrice,at:Date.now() - 25 * 3600000}],at:Date.now(),pending:0,soldToday:0};
      return true;
    };
    g.adapter.inv.delete(key);
    const out = await H.marketUpkeep(1,g);
    assert(sent.some(m => m.type === 'marketCancel'));
    assert.equal(out.cancelled,0,'not counted as taken down before it is back');
    assert(H.unsoldReturn(1,key),'marked unsold although it had not returned yet');
    g.adapter.inv.set(key,1);
    assert.equal(H.guardRules(g,key).action,'salvage','the late piece is not listed again');
  }
  {
    const {g} = reset();
    require('../src/features/potions');
    g.adapter.inv.set('drop_fang',3);
    H.store.data.settings = {autoBuy:{on:true},autoJunk:false};
    const calls = [];
    H.notify = () => {}; H.selftest = {count(){}};
    H.runCommand = async (_,cmd) => { calls.push(cmd); return {ok:false,error:'กระเป๋าหนัก'}; };
    await H.autoBuyPotion(1,g,{id:'potion',name:'ยา'});
    assert.deepEqual(calls,['buy'],'a failed potion purchase cannot override autoJunk off');
  }
  console.log('market safety: unconfirmed listings, fees, account scope, stale prices and mid-batch changes passed');
})().catch(e=>{ console.error(e); process.exitCode=1; });
