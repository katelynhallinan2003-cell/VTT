import assert from 'node:assert/strict';
import { launch } from './lib.mjs';

const base = (process.env.BASE || 'http://127.0.0.1:4174/') + '?demo';
const {browser, context} = await launch();
context.setDefaultTimeout(15000);
try {
  const dm = await context.newPage();
  await dm.goto(base);
  await dm.getByRole('button', {name:/Start as the DM/}).click();
  await dm.getByPlaceholder('New table name').fill('Drawing controls');
  await dm.getByRole('button', {name:'Create table'}).click();
  await dm.getByRole('button', {name:'+ New scene'}).first().click();
  await dm.getByRole('button', {name:'Use sample dungeon'}).click();
  await dm.locator('.modal .muted', {hasText:'Sample dungeon.png'}).waitFor();
  await dm.getByRole('button', {name:'Create scene'}).click();
  await dm.waitForFunction(() => window.__vtt?.board?.mapSprite);
  await dm.keyboard.press('p');
  const tool = name => dm.locator('.flyout').getByRole('button',{name,exact:true});
  await tool('Pen').click();
  assert.equal(await dm.getByText('Hold and drag to draw freehand.').count(),0);
  assert(await tool('Clear all').isVisible());
  await dm.mouse.move(460,200); await dm.mouse.down();
  await dm.mouse.move(590,215,{steps:8}); await dm.mouse.move(590,275,{steps:6});
  const labels = () => {
    const b=window.__vtt.board;
    return b.plotLabels.filter(t=>t.visible && t.text.endsWith(' ft')).map(t=>t.text);
  };
  await dm.waitForFunction(() => window.__vtt.board.plotLabels.filter(t=>t.visible && t.text.endsWith(' ft')).length === 2);
  const preview = await dm.evaluate(labels);
  await dm.mouse.up();
  await dm.waitForFunction(() => window.__vtt.ui.data.drawSel.size === 1);
  assert.deepEqual(await dm.evaluate(labels),preview);
  await tool('Select').click();
  await dm.mouse.click(770,200);
  await dm.waitForFunction(() => !window.__vtt.ui.data.drawSel.size);
  await dm.mouse.click(525,207);
  await dm.waitForFunction(() => window.__vtt.ui.data.drawSel.size === 1);
  const original = await dm.evaluate(() => {
    const {client,board,ui} = window.__vtt;
    const mark = client.scene.draws.get([...ui.data.drawSel][0]);
    const handle = board.drawingHandles(mark).find(h=>h.id==='se');
    return {id:mark.id,p:mark.p,corner:board.worldToScreen(handle)};
  });
  await dm.mouse.move(original.corner.x,original.corner.y); await dm.mouse.down();
  await dm.mouse.move(original.corner.x+65,original.corner.y+40,{steps:5}); await dm.mouse.up();
  await dm.waitForFunction(({id,p}) => window.__vtt.client.scene.draws.get(id).p!==p,original);
  assert((await dm.evaluate(labels)).every((label,i)=>parseInt(label)>parseInt(preview[i])));
  await dm.keyboard.press('Control+z');
  await dm.waitForFunction(({id,p}) => window.__vtt.client.scene.draws.get(id).p===p,original);
  console.log('PASS pen, Select, live dimensions, resize and undo');
  for (const shape of ['Line','Arrow','Box','Circle']) {
    await tool(shape).click();
    await dm.mouse.move(700,240); await dm.mouse.down(); await dm.mouse.move(810,325,{steps:4});
    await dm.waitForFunction(() => window.__vtt.board.plotLabels.filter(t=>t.visible && t.text.endsWith(' ft')).length === 2);
    const live = await dm.evaluate(labels);
    await dm.mouse.up();
    await dm.waitForFunction(kind => {
      const {client,ui} = window.__vtt;
      return client.scene.draws.get([...ui.data.drawSel][0])?.k===kind;
    }, {Box:'rect',Circle:'ellipse'}[shape] ?? shape.toLowerCase());
    assert.deepEqual(await dm.evaluate(labels),live);
  }
  await tool('Text').click();
  await dm.mouse.click(640,170);
  const input = dm.locator('textarea.text-editor');
  await input.fill('North hall');
  await dm.waitForFunction(() => window.__vtt.board.plotLabels.filter(t=>t.visible && t.text.endsWith(' ft')).length === 2);
  const textSize = await dm.evaluate(labels);
  await input.press('Enter');
  await dm.waitForFunction(() => {
    const {client,ui}=window.__vtt;
    return client.scene.draws.get([...ui.data.drawSel][0])?.k==='text';
  });
  assert.deepEqual(await dm.evaluate(labels),textSize);
  console.log('PASS live width and height for lines, arrows, boxes, circles and text');

  const pl = await context.newPage();
  await pl.goto(base + new URL(dm.url()).hash);
  await pl.getByPlaceholder('e.g. Aria').fill('Aria');
  await pl.getByRole('button',{name:'Join table'}).click();
  await pl.waitForFunction(() => window.__vtt?.board?.mapSprite);
  await dm.evaluate(async () => {
    const c = window.__vtt.client;
    await c.setPermissions({...c.settings.perm,playersDraw:true,playersMoveAnyToken:true});
    await c.updateScene({fog:{vision:true,partyVision:true}});
  });
  await pl.waitForFunction(() => window.__vtt.client.canDo('draw'));
  await pl.keyboard.press('p');
  await pl.locator('.flyout').getByRole('button',{name:'Select',exact:true}).waitFor();
  assert.equal(await pl.locator('.flyout').getByRole('button',{name:'Clear all',exact:true}).count(),0);
  const uid = await pl.evaluate(() => window.__vtt.client.uid);
  const id = await dm.evaluate(async ownerUid => {
    const {client,board,ui}=window.__vtt;
    const id=await client.addToken({...board.viewCenterWorld(),name:'Scout',sight:30,ownerUid});
    ui.set({tool:'select'}); ui.select([id]); return id;
  },uid);
  await pl.waitForFunction(id => window.__vtt.client.scene.tokens.get(id)?.ownerUid === window.__vtt.client.uid,id);
  await pl.evaluate(id=>window.__vtt.ui.select([id]),id);
  await dm.locator('.tokentag').getByRole('button',{name:'Edit',exact:true}).click();
  const editor=dm.getByRole('dialog');
  await editor.getByLabel('Controlled by').selectOption({label:'Nobody'});
  await editor.getByRole('button',{name:'Save',exact:true}).click();
  await pl.waitForFunction(id => window.__vtt.client.scene.tokens.get(id)?.gmOnly,id);
  await pl.waitForFunction(id => !window.__vtt.ui.data.selection.has(id), id);
  assert.deepEqual(await pl.evaluate(id=>{
    const c=window.__vtt.client,t=c.scene.tokens.get(id);
    return [t.ownerUid,c.canDo('claim',t),c.canDo('move',t),c.canDo('edit',t),c.sharesSight(t)];
  },id),[null,false,false,false,false]);
  await dm.keyboard.press('Control+z');
  await pl.waitForFunction(id=>{
    const c=window.__vtt.client,t=c.scene.tokens.get(id);
    return t.ownerUid===c.uid && c.canDo('move',t) && c.sharesSight(t);
  },id);
  console.log('PASS player drawing controls, revoking control and shared sight, undoing reassignment');
} finally {
  await browser.close();
}
