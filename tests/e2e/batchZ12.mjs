// Review, correct and apply a scene-local wall draft through the Walls tool.
import { launch, watch, sleep } from './lib.mjs';
const BASE = (process.env.BASE || 'http://127.0.0.1:4174/') + '?demo';
const errors = [];
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); };
const { browser, context } = await launch();
const dm = await context.newPage();
watch(dm, 'dm', errors);
await dm.goto(BASE);
await dm.evaluate(() => localStorage.clear());
await dm.reload();
await dm.getByRole('button', { name: /Start as the DM/ }).click();
await dm.getByPlaceholder('New table name').fill('Z12');
await dm.getByRole('button', { name: 'Create table' }).click();
await dm.waitForSelector('.board-host canvas');
await dm.getByRole('button', { name: '+ New scene' }).first().click();
await dm.getByRole('button', { name: 'Use sample dungeon' }).click();
await dm.locator('.modal .muted', { hasText: 'Sample dungeon.png' }).waitFor();
await dm.getByRole('button', { name: 'Create scene' }).click();
await dm.waitForFunction(() => window.__vtt?.board?.mapSprite);
await sleep(600);


// Opening a draft leaves the current scene alone. Cancellation is safe.
await dm.keyboard.press('b');
await dm.locator('.flyout .fold-head').click();
async function openDraft() {
  const open = dm.getByRole('button', {name: 'Auto wall map',exact:true});
  if (!await dm.locator('.wall-menu').count()) await dm.keyboard.press('b');
  if (!await open.count()) await dm.locator('.wall-menu .fold-head').click();
  await open.click();
  await dm.getByRole('dialog', {name:'Auto wall map'}).waitFor();
  await dm.waitForFunction(() => /\d+ new walls/.test(document.querySelector('.modal-foot')?.textContent || ''));
}
await openDraft();
const sampleCount=await dm.locator('.dw-over line:not(.al-wall)').count();
check('sample rooms get a preview',sampleCount>0,String(sampleCount));
const slider = dm.getByRole('slider', { name: 'Wall detail' });
check('the slider starts calibrated and the height is Max', await slider.inputValue() === '50' && await dm.getByRole('dialog').getByRole('button', { name: 'Max', exact: true }).getAttribute('aria-pressed') === 'true');
await slider.focus();
await slider.press('End');
await dm.waitForFunction(() => !document.querySelector('.wall-detail input').disabled);
check('changing detail retraces the preview', await slider.inputValue() === '100' && await dm.getByRole('button', {name:'Undo edit'}).isEnabled());
await dm.getByRole('button', {name:'Undo edit'}).click();
check('undo restores the previous detail and outline', await slider.inputValue() === '50' && await dm.locator('.dw-over line:not(.al-wall)').count() === sampleCount);
await dm.getByRole('button', {name:'Cancel'}).click();
check('cancel leaves the scene empty', await dm.evaluate(()=>window.__vtt.client.wallsList().length===0));
await dm.keyboard.press('Escape');

// a plain floor, a room with thick dark walls and a divider, and a thin printed grid
const b64 = await dm.evaluate(async () => {
  const W = 1400, H = 1000;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#c9c4b8'; x.fillRect(0, 0, W, H);
  x.strokeStyle = 'rgba(120,120,120,0.9)'; x.lineWidth = 1;
  for (let g = 0; g <= W; g += 100) { x.beginPath(); x.moveTo(g + 0.5, 0); x.lineTo(g + 0.5, H); x.stroke(); }
  for (let g = 0; g <= H; g += 100) { x.beginPath(); x.moveTo(0, g + 0.5); x.lineTo(W, g + 0.5); x.stroke(); }
  x.strokeStyle = '#222'; x.lineWidth = 10; x.lineCap = 'square';
  x.strokeRect(200, 200, 1000, 600);
  x.beginPath(); x.moveTo(700, 200); x.lineTo(700, 800); x.stroke();
  return c.toDataURL('image/png').split(',')[1];
});
await dm.locator('.sect input[type=file]').first().setInputFiles({ name: 'room.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
await dm.waitForFunction(() => { const b = window.__vtt.board; return b.mapTex && b.mapTex.w === 1400 && !window.__vtt.client.scene.meta.mapUrl.includes('sample'); }, null, { timeout: 20000 });
await sleep(800);
await dm.evaluate(() => { const m = window.__vtt.client.scene.meta; return window.__vtt.client.updateScene({ mapX: 0, mapY: 0, mapScale: 1, grid: { ...m.grid, shape: 'square', cell: 100, ox: 0, oy: 0, snap: true } }); });
await sleep(500);
const before = await dm.evaluate(() => window.__vtt.client.wallsList().length);

await openDraft();
const canvas=dm.locator('.dw-canvas');
const count=()=>dm.locator('.dw-over line:not(.al-wall)').count();
const n=await count();
check('the room and its divider appear without the printed grid', n>=5 && n<=22,String(n));
const rect=await canvas.boundingBox();
await dm.getByLabel('Preview tool').selectOption('cut');
await canvas.click({position:{x:rect.width*.5,y:rect.height*.5}});
check('a doorway splits the divider',await count()===n+1);
await slider.focus();
await slider.press('Home');
check('tuning protects a hand-cut doorway until retraced', await count() === n + 1 && await dm.getByRole('button', {name:/^Add \d+ walls?$/}).isDisabled());
await dm.getByRole('button', {name:'Retrace map'}).click();
await dm.waitForFunction(() => !document.querySelector('.wall-detail input').disabled);
await dm.getByRole('button', {name:'Undo edit'}).click();
check('undo retrace restores the doorway and slider', await count() === n + 1 && await slider.inputValue() === '50');
await dm.getByRole('button',{name:'Undo edit'}).click();
check('undo edit restores the preview',await count()===n);
await dm.getByLabel('Preview tool').selectOption('refit');
for(const [x,y] of [[.23,.2],[.40,.2],[.31,.13]])
  await canvas.click({position:{x:rect.width*x,y:rect.height*y}});
check('three points replace a straight stretch with a curved wall',await count()>n);
await dm.getByRole('button',{name:'Undo edit'}).click();
check('undo refit restores the original corners',await count()===n);
await dm.getByRole('button', { name: /^Add \d+ walls?$/ }).click();
await sleep(600);
const walls = await dm.evaluate(() => window.__vtt.client.wallsList().map((w) => ({ a: w.a, b: w.b, k: w.k, h: w.h, vis: w.vis, one: w.one })));
check('they were added', walls.length === before + n);
check('as plain Max walls that players can see', walls.every((w) => w.k === 'wall' && w.h === 0 && w.vis === true && w.one === 0));
check('applying opens Select for corrections', await dm.evaluate(() => window.__vtt.ui.data.wallMode === 'edit'));
check('empty selection keeps settings folded and uses a normal cursor',
  !await dm.locator('.wall-menu .wall-height').count() &&
  await dm.locator('.wall-menu .fold-head').getAttribute('aria-expanded') === 'false' &&
  await dm.locator('.board-host canvas').evaluate(c => c.style.cursor === 'default'));
const on = (p) => [[200, 200, 1200, 200], [1200, 200, 1200, 800], [1200, 800, 200, 800], [200, 800, 200, 200], [700, 200, 700, 800]].some(([x0, y0, x1, y1]) => {
  const dx = x1 - x0, dy = y1 - y0, t = Math.max(0, Math.min(1, ((p.x - x0) * dx + (p.y - y0) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (x0 + t * dx), p.y - (y0 + t * dy)) < 12;
});
check('every wall end sits on a drawn wall', walls.every((w) => on(w.a) && on(w.b)), JSON.stringify(walls.slice(0, 2)));
const targets = [[200,200],[1200,200],[1200,800],[200,800],[700,200],[700,800]];
check('all corners and divider ends are represented',targets.every(([x,y])=>walls.some(w=>[w.a,w.b].some(p=>Math.hypot(p.x-x,p.y-y)<14))));
await openDraft();
check('reopening skips already mapped walls',await count()===0);
await dm.getByRole('button',{name:'Cancel'}).click();

// Draw a normal GM-only wall inside the auto-mapped room. Read its actual
// screen pixels so losing the solid stroke cannot pass a data-only check.
const [start,end] = await dm.evaluate(()=>{
  const {board,ui}=window.__vtt;
  ui.set({tool:'wall',wallMode:'draw',wallKind:'wall',wallShape:'line',wallSnap:'off',wallVis:null});
  board.centerOn({x:480,y:480});
  return [350,600].map(x=>board.worldToScreen({x,y:480}));
});
await dm.mouse.move(start.x,start.y); await dm.mouse.down();
await dm.mouse.move(end.x,end.y,{steps:8}); await dm.mouse.up();
await dm.waitForFunction(n=>window.__vtt.client.wallsList().length===n+1,walls.length);
await dm.keyboard.press('Escape');
await dm.mouse.move(end.x,end.y+30);
await dm.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
const stroke=await dm.evaluate(async data=>{
  const {board,client}=window.__vtt;
  const w=client.wallsList().find(w=>!w.vis);
  if(!w) return false;
  const img=new Image(); img.src='data:image/png;base64,'+data; await img.decode();
  const canvas=document.createElement('canvas'); canvas.width=img.width; canvas.height=img.height;
  const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0);
  const a=board.worldToScreen(w.a), b=board.worldToScreen(w.b);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  for(let i=10;i<=90;i++){
    const x=Math.round(a.x+(b.x-a.x)*i/100),y=Math.round(a.y+(b.y-a.y)*i/100);
    const idx=(y*canvas.width+x)*4;
    if(pixels[idx]<220 || pixels[idx+1]<165 || pixels[idx+2]>165) return false;
  }
  return true;
},(await dm.screenshot()).toString('base64'));
check('a manually drawn GM-only wall has an uninterrupted gold stroke after auto mapping',stroke);
await dm.keyboard.press('Control+z');
await dm.waitForFunction(n=>window.__vtt.client.wallsList().length===n,walls.length);
await dm.keyboard.press('Control+z');
await sleep(500);
check('one Ctrl+Z takes them all back', (await dm.evaluate(() => window.__vtt.client.wallsList().length)) === before);

// dark rock with soft, ragged edges on a bluish floor (the kind a fixed setting swallows into the floor)
const softRock = await dm.evaluate(async () => {
  const W = 1400, H = 1000;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#2c4468'; x.fillRect(0, 0, W, H);
  let seed = 9; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 900; k++) { x.strokeStyle = `rgba(20,30,60,${0.15 + rnd() * 0.2})`; x.lineWidth = 2; x.beginPath(); const a = rnd() * 1400, b = rnd() * 1000; x.moveTo(a, b); x.lineTo(a + (rnd() - 0.5) * 60, b + (rnd() - 0.5) * 60); x.stroke(); }
  x.shadowColor = '#0a1038'; x.shadowBlur = 26;
  x.fillStyle = '#0a1038';
  x.beginPath(); x.moveTo(-40, -40); x.lineTo(500, -40); x.lineTo(520, 380); x.lineTo(380, 560); x.lineTo(420, 760); x.lineTo(240, 1040); x.lineTo(-40, 1040); x.closePath(); x.fill();
  x.beginPath(); x.moveTo(900, -40); x.lineTo(1440, -40); x.lineTo(1440, 1040); x.lineTo(1000, 1040); x.lineTo(1040, 700); x.lineTo(940, 420); x.closePath(); x.fill();
  return c.toDataURL('image/png').split(',')[1];
});
await dm.keyboard.press('Escape');
await dm.locator('.sect input[type=file]').first().setInputFiles({ name: 'rock.png', mimeType: 'image/png', buffer: Buffer.from(softRock, 'base64') });
await dm.waitForFunction(() => { const b = window.__vtt.board; return b.mapTex && b.mapTex.w === 1400 && !window.__vtt.client.scene.meta.mapUrl.includes('room'); }, null, { timeout: 20000 });
await sleep(800);
await dm.evaluate(() => { const m = window.__vtt.client.scene.meta; return window.__vtt.client.updateScene({ mapX: 0, mapY: 0, mapScale: 1, grid: { ...m.grid, shape: 'square', cell: 100, ox: 0, oy: 0, snap: false } }); });
await sleep(500);
await openDraft();
const rockN=await count();
check('the rock outline uses a manageable number of walls',rockN>1 && rockN<65,String(rockN));
await dm.getByRole('button', { name: /^Add \d+ walls?$/ }).click();
await sleep(600);
const rockWalls = await dm.evaluate(() => window.__vtt.client.wallsList().map((w) => ({ a: w.a, b: w.b })));
// every wall end lies on the soft edge of the dark rock: within a square of one of the two polygons' sides
const polys = [[[-40, -40], [500, -40], [520, 380], [380, 560], [420, 760], [240, 1040], [-40, 1040]], [[900, -40], [1440, -40], [1440, 1040], [1000, 1040], [1040, 700], [940, 420]]];
const nearEdge = (p) => polys.some((poly) => poly.some((q, i) => { const r = poly[(i + 1) % poly.length]; const dx = r[0] - q[0], dy = r[1] - q[1], t = Math.max(0, Math.min(1, ((p.x - q[0]) * dx + (p.y - q[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(p.x - (q[0] + t * dx), p.y - (q[1] + t * dy)) < 70; }));
check('their ends sit on the edge of the rock (within about half a square)', rockWalls.length > 0 && rockWalls.every((w) => nearEdge(w.a) && nearEdge(w.b)));
await dm.keyboard.press('Control+z');
await sleep(400);

await dm.keyboard.press('v');
await dm.keyboard.press('b');
const panel = dm.locator('.wall-menu');
check('reopening an empty map starts in Draw', await panel.getByRole('button', {name:'Draw', exact:true}).getAttribute('aria-pressed') === 'true');
await panel.getByRole('button', {name:'Erase', exact:true}).click();
check('erasing only offers the brush', !await panel.locator('.wall-height').count() && await panel.getByText('Brush diameter').isVisible());
await dm.evaluate(() => window.__vtt.client.addWalls([0, 17].map((h,i) => ({
  a:{x:100+i*100,y:100}, b:{x:100+i*100,y:300}, k:'wall', open:false, vis:true, one:0, h
}))));
await panel.getByRole('button', {name:'Select', exact:true}).click();
await panel.getByRole('button', {name:'Select all', exact:true}).click();
const heightBox = panel.getByRole('spinbutton', {name:'Wall height in feet'});
check('mixed saved heights are shown explicitly', await heightBox.getAttribute('placeholder') === 'Mixed' && !await panel.locator('.chip.on').count());
await heightBox.fill('37');
await heightBox.press('Enter');
await dm.waitForFunction(() => window.__vtt.client.wallsList().every(w => w.h === 37));
await panel.getByRole('button', {name:'Max', exact:true}).click();
await dm.waitForFunction(() => window.__vtt.client.wallsList().every(w => w.h === 0));
check('custom heights and Max apply to the selected walls', await heightBox.getAttribute('placeholder') === 'Max');

console.log(errors.filter((e) => !/GL Driver|404|ReadPixels|GPU stall|willReadFrequently/.test(e)).join('\n') || 'no console problems');
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
