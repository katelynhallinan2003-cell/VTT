// Round 7i: saved tokens for the DM, characters for players, and tokens that keep their hit points between scenes.
import { launch, watch, sleep } from './lib.mjs';
import { mkdirSync } from 'node:fs';
const BASE = (process.env.BASE || 'http://127.0.0.1:4174/') + '?demo';
const errors = [];
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); };
mkdirSync('/tmp/shots', { recursive: true });
const { browser, context } = await launch();
const dm = await context.newPage();
watch(dm, 'dm', errors);
await dm.goto(BASE);
await dm.evaluate(() => localStorage.clear());
await dm.reload();
await dm.getByRole('button', { name: /Start as the DM/ }).click();
await dm.getByPlaceholder('New table name').fill('Z9');
await dm.getByRole('button', { name: 'Create table' }).click();
await dm.waitForSelector('.board-host canvas');
await dm.getByRole('button', { name: '+ New scene' }).first().click();
await dm.getByRole('button', { name: 'Use sample dungeon' }).click();
await dm.locator('.modal .muted', { hasText: 'Sample dungeon.png' }).waitFor();
await dm.getByRole('button', { name: 'Create scene' }).click();
await dm.waitForFunction(() => window.__vtt?.board?.mapSprite);
await sleep(500);
const tid = await dm.evaluate(() => location.hash.replace('#/t/', ''));
const sid1 = await dm.evaluate(() => window.__vtt.client.viewSceneId);

// ---- the DM saves a token with all its settings
const ogre = await dm.evaluate(() => window.__vtt.client.addToken({ x: 315, y: 315, name: 'Ogre', size: 2, sight: 60, hp: 59, maxHp: 59, light: { b: 20, d: 20, c: '#ffc27a' } }));
await sleep(400);
await dm.evaluate((id) => window.__vtt.ui.select([id]), ogre);
await sleep(300);
await dm.getByRole('button', { name: 'Save to library' }).click();
await sleep(500);
check('Save to library keeps it', (await dm.evaluate(() => window.__vtt.client.tokenLib.map((e) => e.name))).join() === 'Ogre');
await dm.getByRole('button', { name: 'Library', exact: true }).click();
await dm.locator('.modal .tabs button', { hasText: 'Saved tokens' }).click();
await sleep(300);
check('the Library has a Saved tokens tab listing it', (await dm.locator('.modal [data-saved]').count()) === 1 && (await dm.locator('.modal .lib-name', { hasText: 'Ogre' }).count()) === 1);
await dm.screenshot({ path: '/tmp/shots/z9-saved.png' });
await dm.locator('.modal [data-saved] .btn', { hasText: 'Add to board' }).click();
await sleep(500);
const ogres = await dm.evaluate(() => [...window.__vtt.client.scene.tokens.values()].filter((t) => t.name === 'Ogre').map((t) => ({ id: t.id, size: t.size, sight: t.sight, hp: t.hp, maxHp: t.maxHp, light: t.light })));
check('Add to board makes another with the same settings and full health', ogres.length === 2 && ogres.every((o) => o.size === 2 && o.sight === 60 && o.maxHp === 59) && ogres.some((o) => o.id !== ogre && o.hp === 59 && o.light?.b === 20), JSON.stringify(ogres));
check('the library closes and the new token is selected', (await dm.locator('.modal').count()) === 0 && (await dm.evaluate(() => window.__vtt.ui.data.selection.size)) === 1);

// ---- a player joins, makes a token and keeps it as a character
const pl = await context.newPage();
watch(pl, 'pl', errors);
await pl.goto(`${BASE}#/t/${tid}`);
await pl.getByPlaceholder('e.g. Aria').fill('Aria');
await pl.getByRole('button', { name: 'Join table' }).click();
await pl.waitForSelector('.board-host canvas');
await pl.getByRole('heading', { name: 'Your tokens' }).waitFor();
check('entering the first map without a token offers the chooser', true);
await pl.keyboard.press('Escape');
await pl.keyboard.press('?');
const shortcuts = pl.locator('.keys');
await shortcuts.waitFor();
check('player shortcuts omit GM actions', !/Teleport|initiative|player view|fog|walls/i.test(await shortcuts.innerText()));
check('player shortcuts include permitted tools', /draw and write/.test(await shortcuts.innerText()));
await pl.keyboard.press('Escape');
async function placeAtCenter(page) {
  const point = await page.evaluate(() => {
    const board = window.__vtt.board;
    const point = {x:315,y:315};
    board.centerOn(point);
    return board.worldToScreen(point);
  });
  await page.mouse.click(point.x,point.y);
}
await dm.evaluate(() => window.__vtt.client.resetFog('clear'));
await pl.getByRole('button', {name:'My tokens'}).click();
await pl.getByText('You have no assigned tokens.').waitFor();
await pl.getByRole('button', {name:'Make a new token'}).click();
const form=pl.locator('.modal');
check('player sees Ally and Player and starts with Player selected', await form.getByRole('button',{name:'Ally',exact:true}).count()===1 &&
  await form.getByRole('button',{name:'Player',exact:true}).count()===1 && await form.getByRole('button',{name:'Hostile',exact:true}).count()===0 &&
  await form.getByRole('button',{name:'Player',pressed:true,exact:true}).count()===1);
await pl.evaluate(async () => {
  const canvas=document.createElement('canvas'); canvas.width=40; canvas.height=20;
  canvas.getContext('2d').fillRect(0,0,40,20);
  const data=new DataTransfer(); data.items.add(new File([await new Promise(resolve=>canvas.toBlob(resolve))],'Pasted.png',{type:'image/png'}));
  document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
});
await form.getByText('Pasted.png',{exact:true}).waitFor();
await form.getByPlaceholder('Goblin 1').fill('Aria');
await form.getByRole('button',{name:'Add to board'}).click();
await pl.getByText('Click revealed ground where your token should appear.').waitFor();
await placeAtCenter(pl);
await pl.waitForFunction(()=>window.__vtt.client.myTokens().length===1);
const {id:aria,cid}=await pl.evaluate(()=>window.__vtt.client.myTokens()[0]);
await pl.getByRole('button',{name:'My tokens'}).click();
await pl.locator('.assigned-row img').waitFor();
check('one assigned, framed token with Release',await pl.locator('.assigned-row').count()===1 && await pl.locator('.assigned-ring').count()===1 &&
  await form.getByRole('button',{name:'Release'}).isVisible());
await pl.screenshot({ path: '/tmp/shots/z9-claim.png' });
await pl.keyboard.press('Escape');
await pl.locator('.modal').waitFor({ state: 'detached' }).catch(() => undefined);

// Bo owns two tokens on the first map. Only one is prepared on the destination.
const bo=await context.newPage();
watch(bo,'bo',errors);
await bo.goto(BASE+'#/t/'+tid);
await bo.getByPlaceholder('e.g. Aria').fill('Bo');
await bo.getByRole('button',{name:'Join table'}).click();
await bo.getByRole('heading',{name:'Your tokens'}).waitFor();
await bo.keyboard.press('Escape');
const boUid=await bo.evaluate(async ()=>{
  const c=window.__vtt.client;
  await c.addToken({name:'Scout',x:70,y:70});
  await c.addToken({name:'Familiar',x:210,y:70});
  return c.uid;
});

await dm.bringToFront();
await dm.evaluate((id) => window.__vtt.client.updateToken(id, { hp: 11, maxHp: 40 }), aria);
await dm.evaluate((id) => window.__vtt.client.updateToken(id, { fx: [{ id: 'fx1', n: 'Poisoned', ic: '', c: '#51cf66', look: 'badge', tint: false }] }), aria);
await sleep(900);
const sid2 = await dm.evaluate(() => window.__vtt.client.createScene({ name: 'Camp' }));
await sleep(500);
await dm.locator('select.folder-select').selectOption('all').catch(() => undefined);
await dm.locator('select.scene-select').selectOption(sid2);
await sleep(600);
check('the DM is looking at the camp', (await dm.evaluate(() => window.__vtt.client.viewSceneId)) !== sid1);
const scout=await dm.evaluate(uid=>window.__vtt.client.addToken({name:'Scout',ownerUid:uid,x:210,y:350}),boUid);
await dm.getByRole('button', { name: 'Summon players' }).first().click();
await pl.getByRole('heading',{name:'Your tokens'}).waitFor();
await bo.waitForFunction(sid=>window.__vtt.client.scene?.id===sid && window.__vtt.client.scene.tokensReady,sid2);
check('the player with no token on the destination gets the picker',await pl.evaluate(()=>window.__vtt.client.myTokens().length===0));
check('the other player goes straight to their one prepared token',await bo.locator('.modal').count()===0 &&
  await bo.evaluate(id=>{const ts=window.__vtt.client.myTokens();return ts.length===1 && ts[0].id===id && ts[0].x===210 && ts[0].y===350;},scout));
check('summoning created no destination tokens',await dm.evaluate(()=>window.__vtt.client.scene.tokens.size===1));

await dm.evaluate(async ()=>{
  const c=window.__vtt.client;
  await c.resetFog('hidden');
  await c.addFogOp({t:'rect',m:'r',p:'230,230,240,240'});
});
await pl.waitForFunction(()=>window.__vtt.client.scene.fogOps.size>0);
await pl.locator('.assigned-row').getByRole('button',{name:'Add to board'}).click();
await pl.getByText('Click revealed ground where your token should appear.').waitFor();
const hiddenPoint=await pl.evaluate(()=>{
  const b=window.__vtt.board, at={x:700,y:350}; b.centerOn(at); return b.worldToScreen(at);
});
await pl.mouse.click(hiddenPoint.x,hiddenPoint.y);
await pl.getByText('Choose ground revealed to every player.').waitFor({timeout:3500}).catch(async e=>{throw new Error(await pl.locator('body').innerText()+' '+e.message);});
check('a hidden click creates no token',await pl.evaluate(()=>window.__vtt.client.myTokens().length===0));
await placeAtCenter(pl);
await pl.waitForFunction(()=>window.__vtt.client.myTokens().length===1,undefined,{timeout:6000}).catch(async e=>{ throw new Error(await pl.locator('body').innerText()+' '+e.message); });
await sleep(700);
const back = await dm.evaluate(() => [...window.__vtt.client.scene.tokens.values()].filter(t=>t.name==='Aria').map((t) => ({ name: t.name, hp: t.hp, max: t.maxHp, fx: t.fx.map((e) => e.n) })));
check('she is back with her hit points and conditions', back.length === 1 && back[0].hp === 11 && back[0].max === 40 && back[0].fx[0] === 'Poisoned', JSON.stringify(back));
const pct = await pl.evaluate(() => window.__vtt.client.myTokens()[0]?.hpPct);
check('and the player sees her health as a percentage (28%)', pct === 28, String(pct));

await dm.keyboard.press('?');
await dm.locator('.keys').waitFor();
check('GM shortcuts include GM actions', (await dm.locator('.keys kbd').allTextContents()).includes('Q'));
await dm.keyboard.press('Escape');
await dm.keyboard.press('r');
const ruler = dm.locator('.flyout').filter({ hasText: 'Measure in several steps' });
await ruler.waitFor();
check('single-step ruler shows its clear gesture', /Right-click clears/.test(await ruler.innerText()));
await ruler.getByText('Measure in several steps').click();
check('multi-step ruler shows undo and restart gestures', /Right-click undoes a step. Shift-drag starts over/.test(await ruler.innerText()));
await dm.keyboard.press('v');
await dm.evaluate(async () => {
  const c = window.__vtt.client;
  await c.createScene({ name: 'Empty map', makeActive: true });
  await c.setPermissions({ ...c.settings.perm, playersCreateTokens: true, playersDraw: false, playersTemplates: false }, 'custom');
});
await pl.getByRole('heading', { name: 'Your tokens' }).waitFor();
check('entering another empty map offers the chooser again', true);
await pl.keyboard.press('Escape');
await pl.keyboard.press('?');
await pl.waitForFunction(() => document.querySelector('.keys') && !window.__vtt.client.canDo('draw'));
check('disabled player tools disappear from shortcuts', !/draw and write|spell templates|while drawing/i.test(await shortcuts.innerText()));
await pl.keyboard.press('Escape');

await dm.evaluate(()=>window.__vtt.client.openScene(window.__vtt.client.activeSceneId));
await dm.waitForFunction(()=>window.__vtt.client.scene?.meta?.name==='Empty map');
await dm.evaluate(async ()=>{
  const c=window.__vtt.client;
  await c.resetFog('hidden');
  const aria=[...c.players.values()].find(p=>p.name==='Aria');
  await c.addFogOp({t:'rect',m:'r',p:'230,230,240,240'},[c.playerIdentity(aria.uid)]);
});
await pl.waitForFunction(()=>window.__vtt.client.scene.fogOps.size>0);
await pl.waitForFunction(()=>window.__vtt.client.scene?.meta?.fog.base==='hidden' && window.__vtt.client.scene?.meta?.fog.enabled);
await pl.getByRole('button',{name:'My tokens'}).click();
await pl.locator('.assigned-row').getByRole('button',{name:'Add to board'}).click();
await dm.locator('.spawn-prompt').filter({hasText:'Aria wants to add a token'}).waitFor();
check('a private reveal still requires a GM placement',await pl.evaluate(()=>window.__vtt.client.myTokens().length===0));
await placeAtCenter(dm);
await pl.waitForFunction(()=>window.__vtt.client.myTokens().length===1);
await pl.getByRole('button',{name:'My tokens'}).click();
await pl.getByRole('button',{name:'Release'}).click();
await pl.getByText('You have no assigned tokens.').waitFor();
const revoked=await dm.evaluate(async ({sid1,sid2,cid})=>{
  const c=window.__vtt.client;
  const copies=await Promise.all([sid1,sid2,c.activeSceneId].map(sid=>c.backend.get('tables/'+c.tableId+'/scenes/'+sid+'/tokens')));
  return copies.every(rows=>Object.values(rows??{}).some(t=>t.cid===cid && !t.ownerUid && t.gmOnly));
},{sid1,sid2,cid});
check('Release revokes every linked copy across all three maps',revoked);

console.log(errors.filter((e) => !/GL Driver|404|ReadPixels|GPU stall|willReadFrequently/.test(e)).join('\n') || 'no console problems');
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);
