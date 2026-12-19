// Local-only Electron smoke test with isolated data and no game connections.
const {app,BrowserWindow,ipcMain}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'binder-wish-'));
app.setPath('userData',dir);
const H=require('../src/core/hub');
const {Store}=require('../src/store');
const {pretty,baseOf}=require('../src/game-adapter');
require('../src/features/gear-wishlist');
require('../src/features/auditor');
const gear='axe_t10_tide|a:1,b:2,c:3#smoke';
Object.assign(H,{store:new Store(dir),games:new Map(),log:{dir:()=>dir},fs,path,pretty,baseOf});
H.store.data.accounts=[{id:1,name:'Alpha'},{id:2,name:'Beta'}];
for(const accId of [1,2]) H.games.set(accId,{accId,adapter:{inv:new Map([[gear,1]])}});
ipcMain.handle('dash:gear-wishlist',(_, ...args)=>H.gearWishlist(...args));
ipcMain.handle('dash:item-history',()=>H.itemHistory());
ipcMain.handle('dash:state',()=>H.store.data);
ipcMain.handle('dash:app-info',()=>({userData:dir,version:'test',activeGameUrl:'https://example.com/'}));
ipcMain.handle('dash:stats-summary',()=>({}));
app.whenReady().then(async()=>{
  const w=new BrowserWindow({show:false,webPreferences:{preload:path.resolve(__dirname,'../src/preload-dashboard.js')}});
  await w.loadFile(path.resolve(__dirname,'../src/dashboard/settings.html'));
  const run=js=>w.webContents.executeJavaScript(js);
  async function until(test) {
    for(let i=0;i<100;i++){
      if(await run(test)) return;
      await new Promise(r=>setTimeout(r,30));
    }
    throw Error(test);
  }
  await run("var wish=id=>document.getElementById('wish-'+id)");
  await until("wish('scope').options.length===3");
  await run("wish('scope').value='2';wish('scope').onchange()");
  await until("!wish('save').disabled");
  await run("wish('search').value='ขวานมือเดียวtideboundrare+';wish('preview').click()");
  await until("wish('choices').textContent.includes('Beta')");
  assert.equal(H.store.data.settings.gearWishlist.length,0);
  await run("wish('search').focus()");
  for(const type of ['keyDown','char','keyUp']) w.webContents.sendInputEvent({type,keyCode:'Enter'});
  await until("wish('list').textContent.includes('Beta')");
  assert.equal(new Store(dir).data.settings.gearWishlist[0].account,2);
  assert(!await run("wish('list').textContent.includes('Alpha')"));
  H.recordWish(2,gear,1);
  await run("wish('history-load').click()");
  await until("wish('history').textContent.includes('Beta')");
  console.log('Electron preview, Enter, account isolation, persistence and journal passed');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
