const { chromium } = require('playwright');
(async()=>{
  console.log('Connecting to CDP http://127.0.0.1:9222');
  let browser;
  try{
    browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  }catch(e){
    console.log('connectOverCDP http failed', e.message);
    // try ws
    const ws = 'ws://127.0.0.1:9222/devtools/browser/4c8f27ba-2a50-4bad-b095-485260cb55a0';
    console.log('trying ws', ws);
    browser = await chromium.connectOverCDP(ws);
  }
  console.log('connected contexts', browser.contexts().length);
  let page;
  for(const ctx of browser.contexts()){
    for(const p of ctx.pages()){
      const url=p.url();
      console.log('page url', url);
      if(url.includes('localhost:5173')){
        page=p;
        break;
      }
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
          if(has){ page=p; break; }
        }catch{}
      }
      if(page) break;
    }
  }
  if(!page){ console.error('No page found'); await browser.close(); process.exit(1); }
  console.log('Chosen page', page.url());
  page.on('console', msg=> console.log('CONSOLE', msg.type(), msg.text()));
  page.on('pageerror', err=> console.log('PAGEERROR', err.message, err.stack?.slice(0,500)));
  await page.waitForLoadState();
  await new Promise(r=>setTimeout(r,2000));
  // Try to find Catalog Viewer button
  const catalogBtn = page.locator('button:has-text("Catalog Viewer")');
  console.log('catalogBtn visible', await catalogBtn.isVisible().catch(()=>false));
  if(await catalogBtn.isVisible()){
    await catalogBtn.click();
    console.log('Clicked Catalog Viewer');
    await new Promise(r=>setTimeout(r,3000));
    const html = await page.evaluate(()=> document.documentElement.outerHTML.slice(0,8000));
    console.log('HTML snippet', html.slice(0,3000));
    const bodyText = await page.evaluate(()=> document.body.innerText.slice(0,3000));
    console.log('Body text', bodyText.slice(0,2000));
    // Check for blank screen (no Eye icon, no files)
    const hasEye = await page.locator('text=Catalog Viewer').isVisible().catch(()=>false);
    console.log('hasEye', hasEye);
    const hasSelectArchive = await page.locator('text=Select Archive Folder').isVisible().catch(()=>false);
    console.log('hasSelectArchive', hasSelectArchive);
    const hasGrid = await page.locator('div.grid').isVisible().catch(()=>false);
    console.log('hasGrid', hasGrid);
    await page.screenshot({path:'C:/Users/ronal/AppData/Local/Temp/opencode/catalog-blank-test.png'});
    console.log('screenshot taken');
  } else {
    console.log('Catalog Viewer button not found');
    const buttons = await page.locator('button').allTextContents();
    console.log('buttons', buttons.slice(0,20));
  }
  await browser.close();
  console.log('Done');
})();
