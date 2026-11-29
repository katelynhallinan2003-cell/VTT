import assert from 'node:assert/strict';
import {launch} from './lib.mjs';

const base = (process.env.BASE || 'http://127.0.0.1:4174/') + '?demo';
const {browser, context} = await launch();
context.setDefaultTimeout(15000);
try {
  const dm = await context.newPage();
  await dm.goto(base);
  await dm.getByRole('button', {name:/Start as the DM/}).click();
  await dm.getByPlaceholder('New table name').fill('Fog players');
  await dm.getByRole('button', {name:'Create table'}).click();
  await dm.getByRole('button', {name:'+ New scene'}).first().click();
  await dm.getByRole('button', {name:'Use sample dungeon'}).click();
  await dm.locator('.modal .muted', {hasText:'Sample dungeon.png'}).waitFor();
  await dm.getByRole('button', {name:'Create scene'}).click();
  await dm.waitForFunction(() => window.__vtt?.board?.mapSprite);
  async function join(name) {
    const page = await context.newPage();
    await page.goto(base + new URL(dm.url()).hash);
    await page.getByPlaceholder('e.g. Aria').fill(name);
    await page.getByRole('button', {name:'Join table'}).click();
    await page.waitForFunction(() => window.__vtt?.board?.mapSprite);
    return page;
  }
  const aria = await join('Aria'), bryn = await join('Bryn');
  const seat = page => page.evaluate(() => window.__vtt.client.uid);
  const ariaId = await seat(aria), brynId = await seat(bryn);
  await dm.evaluate(async ([a,b]) => {
    const c = window.__vtt.client, g = c.grid;
    for (const [name,ownerUid,col] of [['West',a,8],['East',b,18]]) {
      await c.addToken({name,ownerUid,x:g.ox+col*g.cell,y:g.oy+8*g.cell,sight:10});
    }
    await c.updateScene({fog:{enabled:false,vision:true,explore:false}});
  },[ariaId,brynId]);
  await dm.keyboard.press('f');
  const panel = dm.locator('.flyout').filter({has:dm.getByText('Fog of war',{exact:true})});
  const checkbox = name => panel.getByRole('checkbox',{name,exact:true});
  const eye = name => panel.getByRole('button',{name:'Preview as '+name});
  const all = name => panel.getByRole('button',{name,exact:true}).click();
  const covered = (page,expected) => page.waitForFunction(expected => {
    const {client:c,board:b} = window.__vtt;
    return c.scene.meta.fog.enabled && b.fogMask.coveredAt({x:c.grid.ox+12*c.grid.cell,y:c.grid.oy+10*c.grid.cell}) === expected;
  }, expected).catch(async error => {
    console.error('Expected cover',expected, await page.evaluate(() => {
      const {client:c,board:b}=window.__vtt;
      return {uid:c.uid,viewers:b.fogViewers,settings:c.scene.meta.fog,ops:[...c.scene.fogOps],mask:b.fogMask.key};
    }));
    throw error;
  });
  const sights = (page,names) => page.waitForFunction(names => {
    const {board,client} = window.__vtt;
    return board.visionNow().map(s => client.scene.tokens.get(s.id).name).sort().join() === names;
  },names);
  assert(await checkbox('Aria').isChecked());
  assert(await checkbox('Bryn').isChecked());
  assert.equal(await eye('Aria').getAttribute('aria-pressed'),'false');
  console.log('Editing fog for Aria');
  await checkbox('Bryn').uncheck();
  await all('Hide All');
  await covered(aria,true); await covered(bryn,false);
  await sights(dm,'West'); await sights(aria,'West'); await sights(bryn,'East');
  await eye('Bryn').click(); await sights(dm,'East'); await covered(dm,false);
  await eye('Aria').click(); await sights(dm,'East,West'); await covered(dm,false);
  await eye('Bryn').click(); await sights(dm,'West'); await covered(dm,true);
  await all('Reveal All'); await covered(aria,false);
  await eye('Aria').click();
  await checkbox('Bryn').check(); await all('Reveal All');
  // Paint a box only for Aria, then preview the untouched player and their union.
  console.log('Editing fog for Aria');
  await checkbox('Bryn').uncheck();
  await panel.getByRole('button',{name:'Hide',exact:true}).click();
  await panel.getByRole('button',{name:'Box',exact:true}).click();
  const [p,q] = await dm.evaluate(() => {
    const {board:b,client:c} = window.__vtt, g = c.grid;
    return [[11,9],[13,11]].map(([x,y])=>b.worldToScreen({x:g.ox+x*g.cell,y:g.oy+y*g.cell}));
  });
  await dm.mouse.move(p.x,p.y); await dm.mouse.down();
  await dm.mouse.move(q.x,q.y,{steps:6}); await dm.mouse.up();
  await covered(aria,true); await covered(bryn,false); await covered(dm,true);
  await eye('Bryn').click(); await covered(dm,false);
  await eye('Aria').click(); await covered(dm,false);
  await eye('Bryn').click(); await covered(dm,true);
  await dm.keyboard.press('o'); await sights(dm,'West');
  await panel.locator('summary',{hasText:'Advanced'}).click();
  assert.equal(await checkbox('Party shares vision').isChecked(),false);
  await checkbox('Party shares vision').check();
  await sights(aria,'East,West'); await sights(bryn,'East,West');
  await covered(aria,true); await covered(bryn,false);
  await checkbox('Party shares vision').uncheck(); await sights(bryn,'East');
  await checkbox('Aria').uncheck(); await sights(dm,'');
  assert(await panel.getByRole('button',{name:'Hide All',exact:true}).isDisabled());
  await checkbox('Bryn').check(); await dm.keyboard.press('o');
  await sights(dm,'East'); assert.equal(await eye('Bryn').getAttribute('aria-pressed'),'true');
  console.log('PASS two player seats, scoped first edit, box, whole map, separate and combined eyes, GM shading, hotkey and party sharing');
} finally {
  await browser.close();
}
