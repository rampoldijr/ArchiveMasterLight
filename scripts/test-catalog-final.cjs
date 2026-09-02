const { chromium } = require('playwright');
const fs=require('fs');
async function getWsUrl(){
  try{
    const log=fs.readFileSync('C:/Users/ronal/AppData/Local/Temp/opencode/devForTest.log','utf8');
    const m=log.match(/ws:\/\/127\.0\.0\.1:9222\/devtools\/browser\/[a-f0-9-]+/);
    if(m) return m[0];
  }catch{}
  return 'ws://127.0.0.1:9222/devtools/browser/d6b8c625-7405-421a-8817-92ce77b22c39';
}
(async()=>{
  const wsUrl=await getWsUrl();
  console.log('Connecting to CDP ws', wsUrl);
  let browser;
  try{
    browser = await chromium.connectOverCDP(wsUrl);
  }catch(e){
    console.log('connectOverCDP ws failed', e.message);
    console.log('trying http');
    browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  }
  console.log('connected contexts', browser.contexts().length);
  let page;
  for(const ctx of browser.contexts()){
    for(const p of ctx.pages()){
      const url=p.url();
      console.log('page', url);
      if(url.includes('localhost:5173')){ page=p; break; }
    }
    if(page) break;
  }
  if(!page){
    console.log('No localhost page, trying any with archiveMaster');
    for(const ctx of browser.contexts()){
      for(const p of ctx.pages()){
        try{
          const has=await p.evaluate(()=>!!window.archiveMaster);
          console.log('page',p.url(),'hasApi',has);
          if(has) page=p;
        }catch{}
      }
    }
  }
  if(!page){ console.error('No page found'); await browser.close(); process.exit(1); }
  console.log('Chosen', page.url());
  page.on('console', msg=> console.log('CONSOLE', msg.type(), msg.text().slice(0,500)));
  page.on('pageerror', err=> console.log('PAGEERROR', err.message));
  await page.waitForLoadState();
  await new Promise(r=>setTimeout(r,2000));
  const catalogBtn = page.locator('button:has-text("Catalog Viewer")');
  console.log('catalogBtn visible', await catalogBtn.isVisible().catch(()=>false));
  await catalogBtn.click();
  console.log('Clicked Catalog Viewer');
  await new Promise(r=>setTimeout(r,3000));
  const hasSelectArchive = await page.locator('text=Select Archive Folder').isVisible().catch(()=>false);
  console.log('hasSelectArchive', hasSelectArchive);
  const hasGrid = await page.locator('div.grid').isVisible().catch(()=>false);
  console.log('hasGrid', hasGrid);
  const bodyText = await page.evaluate(()=> document.body.innerText.slice(0,2000));
  console.log('Body text snippet', bodyText.slice(0,1000));
  const hasErrorBoundary = await page.locator('text=Catalog Viewer failed to render').isVisible().catch(()=>false);
  console.log('hasErrorBoundary', hasErrorBoundary);
  await page.screenshot({path:'C:/Users/ronal/AppData/Local/Temp/opencode/catalog-final.png'});
  console.log('screenshot taken');
  await browser.close();
  console.log('Done');
})();
