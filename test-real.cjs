const { chromium } = require('playwright');

(async () => {
  console.log('=== Iniciando teste real do ArchiveMaster ===');
  
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  try {
    // Conectar ao aplicativo
    await page.goto('http://localhost:5173');
    await page.waitForTimeout(5000);
    
    console.log('=== Aplicativo carregado ===');
    console.log('Titulo:', await page.title());
    
    // Verificar elementos basicos
    const hasArchiveMaster = await page.locator('text=ArchiveMaster').count();
    console.log('ArchiveMaster encontrado:', hasArchiveMaster > 0);
    
    const hasFileMenu = await page.locator('button:has-text("File")').count();
    console.log('Menu File encontrado:', hasFileMenu > 0);
    
    const hasWorkspace = await page.locator('text=Workspace').count();
    console.log('Workspace encontrado:', hasWorkspace > 0);
    
    // Clicar no menu File
    if (hasFileMenu > 0) {
      await page.locator('button:has-text("File")').first().click();
      await page.waitForTimeout(1000);
      console.log('=== Menu File aberto ===');
      
      // Verificar itens do menu
      const hasNewProject = await page.locator('text=New Project').count();
      console.log('New Project encontrado:', hasNewProject > 0);
      
      const hasOpenProject = await page.locator('text=Open Project').count();
      console.log('Open Project encontrado:', hasOpenProject > 0);
      
      // Fechar menu
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
    
    // Navegar para Workspace
    if (hasWorkspace > 0) {
      await page.locator('text=Workspace').first().click();
      await page.waitForTimeout(1000);
      console.log('=== Navegou para Workspace ===');
      
      // Verificar elementos do Workspace
      const hasProjectName = await page.locator('text=Project Name').count();
      console.log('Project Name encontrado:', hasProjectName > 0);
      
      const hasSourceFolders = await page.locator('text=Source Folders').count();
      console.log('Source Folders encontrado:', hasSourceFolders > 0);
      
      const hasDestination = await page.locator('text=Destination Folder').count();
      console.log('Destination Folder encontrado:', hasDestination > 0);
    }
    
    // Tirar screenshot
    await page.screenshot({ path: 'C:\\ronaldo-dev\\ArchiveMaster\\test-screenshot.png', fullPage: true });
    console.log('Screenshot salvo em test-screenshot.png');
    
    console.log('=== Teste concluido com sucesso ===');
    
  } catch (e) {
    console.error('Erro:', e.message);
  } finally {
    await browser.close();
  }
})();
