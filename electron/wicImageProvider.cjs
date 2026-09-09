const path = require('path');
const { spawn } = require('child_process');

let worker = null;
let nextId = 0;
const pending = new Map();
let inputBuffer = '';

function helperPath() {
  return path.join(__dirname, 'wic-image-helper.ps1');
}

function ensureWorker() {
  if (worker) return worker;
  worker = spawn('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    `& { . '${helperPath().replace(/'/g, "''")}' }`,
  ], { windowsHide: true, stdio: ['pipe','pipe','pipe'] });
  worker.stdout.setEncoding('utf8');
  worker.stdout.on('data', (chunk) => {
    inputBuffer += chunk;
    const lines = inputBuffer.split(/\r?\n/);
    inputBuffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let parsed;
      try { parsed = JSON.parse(line); } catch { parsed = { ok:false, error:'Invalid WIC response.' }; }
      let key, resolve;
      if (parsed && typeof parsed.id === 'number' && pending.has(parsed.id)) { key = parsed.id; resolve = pending.get(key); }
      else { key = pending.keys().next().value; resolve = pending.get(key); }
      if (resolve) { pending.delete(key); resolve(parsed); }
    }
  });
  const fail = (err) => { for (const [k,r] of pending) { pending.delete(k); r({ ok:false, error: err.message }); } worker=null; };
  worker.on('error', fail);
  worker.on('exit', () => fail(new Error('WIC helper exited.')));
  return worker;
}

function dispatch(payload){
  const id = nextId++;
  return new Promise((resolve)=>{
    pending.set(id, resolve);
    try{ ensureWorker().stdin.write(JSON.stringify({ id, ...payload })+'\n'); }catch(e){ pending.delete(id); resolve({ ok:false, error:e.message }); }
  });
}

async function getJpegThumbnail(filePath, width=320, height=240, quality=90){
  const res = await dispatch({ path: filePath, width, height, quality, operation:'thumbnail' });
  if(!res.ok) throw new Error(res.error||'WIC thumbnail failed.');
  return Buffer.from(res.jpeg,'base64');
}
async function getGrayPixels(filePath, width, height){
  const res = await dispatch({ path: filePath, width, height, operation:'pixels' });
  if(!res.ok) throw new Error(res.error||'WIC decode failed.');
  return {
    width: res.width,
    height: res.height,
    origWidth: res.origWidth || res.width,
    origHeight: res.origHeight || res.height,
    pixels: Buffer.from(res.pixels,'base64')
  };
}
function close(){ if(worker) try{worker.kill();}catch{} worker=null; pending.clear(); inputBuffer=''; }
module.exports = { getJpegThumbnail, getGrayPixels, close };
