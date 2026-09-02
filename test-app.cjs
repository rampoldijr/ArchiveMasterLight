const { chromium } = require('playwright');

(async () => {
  console.log('=== Starting Playwright test ===');
  
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  try {
    await page.goto('http://localhost:5174');
    await page.waitForTimeout(5000);
    
    console.log('=== Page loaded ===');
    console.log('Title:', await page.title());
    
    const hasArchiveMaster = await page.locator('text=ArchiveMaster').count();
    console.log('ArchiveMaster text found:', hasArchiveMaster > 0);
    
    const hasFileMenu = await page.locator('button:has-text("File")').count();
    console.log('File menu found:', hasFileMenu > 0);
    
    const hasWorkspace = await page.locator('text=Workspace').count();
    console.log('Workspace found:', hasWorkspace > 0);
    
    // Take a screenshot
    await page.screenshot({ path: 'C:\\ronaldo-dev\\ArchiveMaster\\test-screenshot.png' });
    console.log('Screenshot saved to test-screenshot.png');
    
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    await browser.close();
    console.log('=== Test completed ===');
  }
})();
