// Run against a production preview with the coast campaign and local artwork:
// node tests/e2e/coastPerformance.mjs campaign.json coast.jpg cat.jpg scout.png [--uncapped]
// BASE and CHROME_PATH override the preview URL and Chrome executable.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { CHROME } from './lib.mjs';

const [file, mapArt, catArt, scoutArt] = process.argv.slice(2);
assert(file && mapArt && catArt && scoutArt, 'Supply the campaign, coast map, cat and scout images.');
const campaign = JSON.parse(await readFile(file, 'utf8'));
const coast = campaign.scenes.find(s => /^Elevation test 2$/i.test(s.name));
assert(coast, 'The campaign needs Elevation test 2.');
const base = new URL(process.env.BASE || 'http://127.0.0.1:4174/');
const assets = new Map([['coast.jpg', mapArt], ['cat.jpg', catArt], ['scout.png', scoutArt]]);
coast.pub.meta.mapUrl = new URL('coast.jpg', base).href;
coast.pub.meta.fog = { ...coast.pub.meta.fog, enabled:true, vision:true, explore:true, dim:true, base:'hidden' };
delete coast.pub.fogOps;
for (const t of Object.values(coast.pub.tokens)) t.img = new URL(t.size === 3 ? 'cat.jpg' : 'scout.png', base).href;
const uncapped = process.argv.includes('--uncapped');
const pointerHz = Number(process.env.POINTER_HZ || 240);
assert(pointerHz >= 30 && pointerHz <= 2000, 'Use a pointer rate between 30 and 2000 Hz.');
const browser = await chromium.launch({ executablePath:CHROME, headless:true,
  args:['--enable-gpu', '--ignore-gpu-blocklist', ...(uncapped ? ['--disable-frame-rate-limit','--disable-gpu-vsync'] : [])] });
try {
  const context = await browser.newContext({ viewport:{width:1400,height:850} });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort();
    const asset = assets.get(url.pathname.split('/').pop());
    return asset ? route.fulfill({path:resolve(asset)}) : route.continue();
  });
  const dm = await context.newPage();
  const errors = [];
  dm.on('pageerror', e => errors.push(e.message));
  dm.on('console', m => { if (/shader error|invalid_operation/i.test(m.text())) errors.push(m.text()); });
  await dm.goto(new URL('?demo', base).href);
  await dm.getByRole('button', {name:/Start as the DM/}).click();
  await dm.getByPlaceholder('New table name').fill('Coast performance');
  await dm.getByRole('button', {name:'Create table'}).click();
  await dm.waitForFunction(() => window.__vtt?.client);
  await dm.evaluate(async ({campaign,name}) => {
    const c = window.__vtt.client;
    await c.importCampaign(campaign, {library:false,permissions:false});
    const id = c.sceneIndex.find(s => s.name === name).id;
    c.openScene(id);
    await c.setActiveScene(id);
  }, {campaign,name:coast.name});
  await dm.waitForFunction(name => window.__vtt.client.scene?.meta?.name === name && window.__vtt.board.mapSprite, coast.name);
  const {catId,auraId,start} = await dm.evaluate(async () => {
    const {client:c,board:b,ui} = window.__vtt;
    const cat = [...c.scene.tokens.values()].find(t=>t.size===3);
    const aura = [...c.scene.draws.values()].find(d=>d.k==='emanation' && d.spell?.stick && d.spell.source===cat.id);
    if (!aura) throw Error('The Huge cat needs its attached emanation.');
    const cell = c.grid.cell;
    await c.updateTokens([cat.id], {ownerUid:c.uid});
    await c.updateScene({grid:{visible:true}});
    await c.addDrawing({k:'cone', p:[cat.x-cell*3,cat.y-cell*2,cat.x+cell,cat.y].join(','),
      color:'#2b83d8',w:2,fill:.2,spell:{walls:true,elevation:true,start:10,end:0}});
    ui.set({dmPreview:true,fogEyes:new Set([c.uid])});
    b.zoomBy(.65/b.zoomNow);
    b.centerOn(cat);
    return {catId:cat.id,auraId:aura.id,start:b.worldToScreen(cat)};
  });
  await dm.waitForFunction(id => {
    const {client:c,board:b} = window.__vtt;
    return b.maskActors && b.hitToken(c.scene.tokens.get(id))?.id===id && b.sightSettled() && b.spellPainter.idle;
  }, catId);
  await dm.mouse.move(start.x,start.y);
  await dm.mouse.down();
  const result = await dm.evaluate(async ({catId,auraId,start,pointerHz}) => {
    const {client:c,board:b} = window.__vtt;
    if (b.drag?.anchor!==catId) throw Error('Pointer did not grab the cat.');
    const canvas = b.app.canvas, render = b.app.render, intervals = [];
    const began = performance.now(), duration = 12500, fogBefore = c.scene.fogOps.size, sightBefore=b.sightStats.count;
    let previous = began, liveKey, auraUpdates=0, movedAt=0, lastX, lastY;
    const origin = {...b.views.get(catId).display};
    let travel=0, inputEvents=0;
    b.app.render = function(...args) {
      const value = render.apply(this,args);
      const now = performance.now();
      intervals.push(now-previous);
      previous=now;
      return value;
    };
    try {
      // Sample the route on a clock independent of rendering. A faster build
      // should not receive more pointer events just because it draws faster.
      await new Promise(resolve => {
        const timer = setInterval(() => {
          const elapsed = performance.now()-began, t=elapsed*.144;
          canvas.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',pointerId:1,isPrimary:true,
            bubbles:true,buttons:1,clientX:start.x+390*Math.sin(t/110),clientY:start.y+208*Math.sin(t/73)}));
          inputEvents++;
          const key = b.spellPainter.live.shown.get(auraId)?.key;
          if (key && key!==liveKey) { liveKey=key; auraUpdates++; }
          const pos=b.views.get(catId).display;
          travel=Math.max(travel,Math.hypot(pos.x-origin.x,pos.y-origin.y));
          if (pos.x !== lastX || pos.y !== lastY) movedAt=elapsed;
          lastX=pos.x; lastY=pos.y;
          if (elapsed >= duration) { clearInterval(timer); resolve(); }
        },1000/pointerHz);
      });
      // Include the render caused by the final motion before releasing the token.
      const lastInput = performance.now();
      await new Promise(requestAnimationFrame);
      if (previous < lastInput) throw Error('Final pointer movement was never drawn.');
    } finally { b.app.render=render; }
    const elapsed=previous-began;
    intervals.sort((a,b)=>b-a);
    const slow=intervals.slice(0,Math.ceil(intervals.length*.01));
    return {average:intervals.length*1000/elapsed, slowestPercent:slow.length*1000/slow.reduce((a,b)=>a+b,0),
      frames:intervals.length, inputEvents, seconds:elapsed/1000, worstMs:intervals[0], over33ms:intervals.filter(t=>t>1000/30).length, travel, movedAt, auraUpdates, sightUpdates:b.sightStats.count-sightBefore,
      fogRecords:c.scene.fogOps.size-fogBefore, walls:b.wallSegs().sight.length};
  }, {catId,auraId,start,pointerHz});
  await dm.mouse.up();
  const gpu = (await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')).gpu;
  console.log(JSON.stringify({uncapped,pointerHz,renderer:gpu.auxAttributes.glRenderer,...result},null,2));
  assert.deepEqual(errors,[]);
  assert(result.travel>200 && result.movedAt>12000 && result.auraUpdates>1 && result.sightUpdates>1 && result.fogRecords>0 && result.walls>100,
    'Drag, spell, sight, exploration and dense terrain must all be active.');
  assert(result.average>=144 && result.slowestPercent>=30, 'Frame budget missed.');
} finally { await browser.close(); }
