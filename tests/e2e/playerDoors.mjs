import assert from 'node:assert/strict';
import { launch } from './lib.mjs';

const base = (process.env.BASE || 'http://127.0.0.1:4174/') + '?demo';
const { browser, context } = await launch();
try {
  const dm = await context.newPage();
  await dm.goto(base);
  await dm.getByRole('button', {name: /Start as the DM/}).click();
  await dm.getByPlaceholder('New table name').fill('Doors');
  await dm.getByRole('button', {name:'Create table'}).click();
  await dm.getByRole('button', {name:'+ New scene'}).first().click();
  await dm.getByRole('button', {name:'Use sample dungeon'}).click();
  await dm.locator('.modal .muted', {hasText:'Sample dungeon.png'}).waitFor();
  await dm.getByRole('button', {name:'Create scene'}).click();
  await dm.waitForFunction(() => window.__vtt?.board?.mapSprite);
  await dm.evaluate(() => window.__vtt.client.updateScene({fog:{enabled:false}}));
  await dm.keyboard.press('b');
  const menu = dm.locator('.wall-menu');
  const doorAccess = menu.getByRole('checkbox', {name:'Players can open doors'});
  await menu.getByRole('button', {name:'Door', exact:true}).click();
  assert.equal(await doorAccess.isChecked(), false);
  await doorAccess.check();
  const ends = await dm.evaluate(() => {
    const {board, client} = window.__vtt, {cell,ox,oy} = client.grid;
    return [11,13].map(i => board.worldToScreen({x:ox+i*cell, y:oy+10*cell}));
  });
  await dm.mouse.move(ends[0].x, ends[0].y);
  await dm.mouse.down();
  await dm.mouse.move(ends[1].x, ends[1].y, {steps:5});
  await dm.mouse.up();
  await dm.waitForFunction(() => window.__vtt.client.wallsList().some(w => w.playersCanOpen));
  const door = await dm.evaluate(() => window.__vtt.client.wallsList().find(w => w.playersCanOpen));
  const player = await context.newPage();
  await player.goto(base + new URL(dm.url()).hash);
  await player.getByPlaceholder('e.g. Aria').fill('Aria');
  await player.getByRole('button', {name:'Join table'}).click();
  await player.waitForFunction(id => window.__vtt?.board?.mapSprite && window.__vtt.client.scene.walls.has(id), door.id);
  await player.keyboard.press('Escape');
  const handle = await player.evaluate(w => {
    const b = window.__vtt.board, mid = {x:(w.a.x+w.b.x)/2,y:(w.a.y+w.b.y)/2};
    b.centerOn(mid);
    const p = b.worldToScreen(mid);
    if (document.elementFromPoint(p.x,p.y)?.tagName !== 'CANVAS') throw Error('Door handle is covered by a panel');
    if (b.doorAt(mid)?.id !== w.id) throw Error('Door handle did not pick the enabled door');
    return p;
  }, door);
  for (const open of [true,false]) {
    await player.mouse.click(handle.x,handle.y);
    await dm.waitForFunction(({id,open}) => window.__vtt.client.scene.walls.get(id)?.open === open, {id:door.id,open});
  }
  await menu.getByRole('button', {name:'Select',exact:true}).click();
  await menu.getByRole('button', {name:'Select all',exact:true}).click();
  assert.equal(await doorAccess.isChecked(),true);
  await doorAccess.uncheck();
  await player.waitForFunction(id => !window.__vtt.client.scene.walls.get(id).playersCanOpen, door.id);
  await player.mouse.click(handle.x,handle.y);
  assert.equal(await player.evaluate(id => window.__vtt.client.scene.walls.get(id).open, door.id), false);
  await menu.getByRole('button',{name:'Window',exact:true}).click();
  await doorAccess.waitFor({state:'detached'});
  console.log('PASS: door drawing, opt-in, player handle open/close, DM synchronization, revocation and window controls');
} finally {
  await browser.close();
}
