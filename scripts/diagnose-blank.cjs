const { _electron: electron } = require('playwright');
const http=require('http');
async function waitForVite(url, timeout=30000){
  const start=Date.now();
  while(Date.now()-start < timeout){
    try{
      await new Promise((res,rej)=>{
        const req=http.get(url, r=>{ r.destroy(); res(); });
        req.on('error', rej);
        req.setTimeout(2000, ()=>{ req.destroy(); rej(new Error('timeout')); });
      });
      console.log('Vite ready at',url);
      return;
    }catch{ await new Promise(r=>setTimeout(r,1000)); }
  }
  console.log('Vite wait timeout, launching anyway');
}
process.env.VITE_DEV_SERVER_URL='http://localhost:5173';
(async()=>{
  console.log('Waiting for Vite http://localhost:5173 ...');
  await waitForVite('http://localhost:5173', 30000);
  console.log('Launching Electron with 127.0.0.1...');
  const app = await electron.launch({ args:['.'], env:{...process.env, VITE_DEV_SERVER_URL:'http://localhost:5173'} });
  app.on('console', msg=> console.log('APP CONSOLE', msg.type(), msg.text()));
  app.on('window', async win=>{ win.on('console', msg=> console.log('WIN CONSOLE', msg.type(), msg.text())); win.on('pageerror', err=> console.log('WIN PAGEERROR', err.message)); });
  console.log('Launched');
  // Wait for window
  let win;
  for(let i=0;i<20;i++){
    await new Promise(r=>setTimeout(r,1000));
    const ws=app.windows();
    console.log('windows',ws.length);
    for(const w of ws){
      try{
        const url=w.url();
        const has=await w.evaluate(()=>!!window.archiveMaster);
        console.log('  window',url,'hasApi',has);
        if(has && url.includes('localhost:5173')){ win=w; break; }
      }catch(e){ console.log('  eval err',e.message); }
    }
    if(win) break;
  }
  if(!win){
    // fallback to any with has
    for(const w of app.windows()){
      try{ if(await w.evaluate(()=>!!window.archiveMaster)){ win=w; break; } }catch{}
    }
  }
  if(!win){ console.error('No window with archiveMaster'); await app.close(); process.exit(1); }
  console.log('Chosen url', win.url());
  win.on('console', msg=> console.log('CONSOLE', msg.type(), msg.text()));
  win.on('pageerror', err=> console.log('PAGEERROR', err.message, err.stack));
  await win.waitForLoadState();
  await new Promise(r=>setTimeout(r,2000));
  console.log('Clicking Catalog Viewer...');
  const catalogBtn = win.locator('button:has-text("Catalog Viewer")');
  console.log('catalogBtn visible', await catalogBtn.isVisible().catch(()=>false));
  try{
    await catalogBtn.click();
    console.log('Clicked Catalog Viewer');
  }catch(e){ console.log('click failed',e.message); }
  await new Promise(r=>setTimeout(r,3000));
  // Capture console after click
  const html = await win.evaluate(()=> document.documentElement.outerHTML.slice(0,5000));
  console.log('HTML snippet', html.slice(0,2000));
  // Check for error overlay or blank
  const bodyText = await win.evaluate(()=> document.body.innerText.slice(0,2000));
  console.log('Body text', bodyText.slice(0,1000));
  // Check for React error
  const errors = await win.evaluate(()=> window.__errors || []);
  console.log('errors', errors);
  await win.screenshot({path:'C:/Users/ronal/AppData/Local/Temp/opencode/diagnose-blank.png'});
  console.log('screenshot taken');
  await new Promise(r=>setTimeout(r,2000));
  await app.close();
  console.log('Closed');
})();




