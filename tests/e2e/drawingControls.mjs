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
  const painted = () => dm.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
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
    await painted();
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
  await painted();
  const textSize = await dm.evaluate(labels);
  await input.press('Enter');
  await dm.waitForFunction(() => {
    const {client,ui}=window.__vtt;
    return client.scene.draws.get([...ui.data.drawSel][0])?.k==='text';
  });
  await painted();
  assert.deepEqual(await dm.evaluate(labels),textSize);
  console.log('PASS live width and height for lines, arrows, boxes, circles and text');

  // Click an existing mark with the eraser active. Neither click may erase it.
  await tool('Erase').click();
  await dm.mouse.dblclick(525,207);
  await dm.waitForFunction(id=>window.__vtt.ui.data.drawTool==='select' && window.__vtt.ui.data.drawSel.has(id),original.id);
  assert.equal(await dm.locator('canvas').first().evaluate(el=>getComputedStyle(el).cursor),'default');
  await dm.keyboard.press('Control+c');
  await dm.mouse.move(640,355);
  await dm.mouse.wheel(0,-100);
  const target=await dm.evaluate(()=>window.__vtt.board.worldFromClient(640,355));
  await dm.keyboard.press('Control+v');
  await dm.waitForFunction(id=>{
    const {ui,client}=window.__vtt;
    const copy=[...ui.data.drawSel][0];
    return copy && copy!==id && client.scene.draws.get(copy)?.k==='pen';
  },original.id);
  const center=await dm.evaluate(()=>{
    const {ui,client}=window.__vtt;
    const nums=client.scene.draws.get([...ui.data.drawSel][0]).p.split(',').map(Number);
    const mid=axis=>{const a=nums.filter((_,i)=>i%2===axis);return (Math.min(...a)+Math.max(...a))/2;};
    return {x:mid(0),y:mid(1)};
  });
  assert(Math.hypot(center.x-target.x,center.y-target.y)<1);
  await dm.keyboard.press('Control+z');
  const scout=await dm.evaluate(async ()=>{
    const {board,client}=window.__vtt;
    const pos=board.worldFromClient(620,350);
    return client.addToken({...pos,name:'Double-click scout'});
  });
  const before=await dm.evaluate(()=>window.__vtt.client.scene.draws.size);
  await dm.evaluate(()=>window.__vtt.ui.set({tool:'height',groundKind:'height',heightMode:'paint'}));
  await dm.waitForFunction(id=>{const b=window.__vtt.board;return b.hitToken(b.worldFromClient(620,350))?.id===id;},scout);
  assert.equal(await dm.evaluate(()=>document.elementFromPoint(620,350)?.tagName),'CANVAS');
  await dm.mouse.dblclick(620,350);
  await dm.waitForFunction(id=>window.__vtt.ui.data.tool==='select' && window.__vtt.ui.data.selection.has(id),scout);
  await dm.keyboard.press('Control+c');
  await dm.mouse.move(733,404);
  await dm.keyboard.press('Control+v');
  await dm.waitForFunction(id=>{
    const {ui,client,board}=window.__vtt;
    const copy=client.scene.tokens.get([...ui.data.selection][0]), p=board.worldFromClient(733,404);
    return copy && copy.id!==id && Math.hypot(copy.x-p.x,copy.y-p.y)<1;
  },scout);
  assert.equal(await dm.evaluate(()=>window.__vtt.client.scene.draws.size),before);
  console.log('PASS double-click through Erase and Paint, arrow cursor, drawing and token paste at pointer after zoom');

  const seeds=await dm.evaluate(async()=>{
    const {board,client}=window.__vtt;
    const pos=(x,y)=>board.worldFromClient(x,y);
    const wall=await client.addWalls([{a:pos(650,180),b:pos(800,180),k:'door',open:false,vis:true,h:20,one:0}]);
    const a=pos(790,365), b=pos(830,365);
    const spell=await client.addDrawing({k:'sphere',p:[a.x,a.y,b.x,b.y].join(','),color:'#aa3344',w:2,fill:0.25,dash:false,txt:'',fs:20,bw:5});
    return {wall:wall[0],spell};
  });
  await dm.evaluate(()=>window.__vtt.ui.set({tool:'ruler',showWalls:true}));
  await dm.mouse.dblclick(725,180);
  await dm.waitForFunction(id=>window.__vtt.ui.data.wallSel.has(id),seeds.wall);
  await dm.keyboard.press('Control+c');
  await dm.mouse.move(725,240);
  await dm.keyboard.press('Control+v');
  await dm.waitForFunction(id=>{
    const {client,ui,board}=window.__vtt;
    const wall=client.scene.walls.get([...ui.data.wallSel][0]), p=board.worldFromClient(725,240);
    return wall && wall.id!==id && wall.k==='door' && !wall.open && wall.h===20 && Math.abs(wall.a.y-p.y)<1;
  },seeds.wall);
  await dm.evaluate(()=>window.__vtt.ui.set({tool:'fog',fogShape:'brush'}));
  const fogOps=await dm.evaluate(()=>window.__vtt.client.scene.fogOps.size);
  await dm.mouse.dblclick(790,365);
  await dm.waitForFunction(id=>window.__vtt.ui.data.tplMode==='select' && window.__vtt.ui.data.drawSel.has(id),seeds.spell);
  assert.equal(await dm.evaluate(()=>window.__vtt.client.scene.fogOps.size),fogOps);
  const advanced = dm.locator('.drawtag .spell-advanced summary');
  const closed = await advanced.boundingBox();
  await advanced.click();
  assert.deepEqual(await advanced.boundingBox(),closed, 'the bottom spell inspector keeps Advanced under the pointer');
  await advanced.click();
  await dm.keyboard.press('Control+c');
  await dm.mouse.move(610,220);
  await dm.keyboard.press('Control+v');
  await dm.waitForFunction(id=>{
    const {client,ui,board}=window.__vtt, spell=client.scene.draws.get([...ui.data.drawSel][0]);
    const p=board.worldFromClient(610,220);
    if (!spell || spell.id===id || spell.k!=='sphere') return false;
    const [x,y]=spell.p.split(',').map(Number);
    return Math.hypot(x-p.x,y-p.y)<1;
  },seeds.spell);
  console.log('PASS double-click and paste doors and spheres from Ruler and Fog, preserving door settings and fog');

  const spot=await dm.evaluate(()=>{
    const {board,ui}=window.__vtt;
    ui.selectDrawings([]);
    ui.set({tool:'height',heightMode:'erase',showWalls:false});
    for(let y=165;y<400;y+=30) for(let x=450;x<875;x+=35) {
      const p=board.worldFromClient(x,y);
      if (document.elementFromPoint(x,y)?.tagName==='CANVAS' && !board.hitToken(p) && !board.templateAt(p) && !board.hitDrawingAt(p,true,true) && board.groundAtPoint(p)===0) return {x,y};
    }
    throw new Error('No open canvas point for terrain');
  });
  const ground=await dm.evaluate(async spot=>{
    const {board,client,ui}=window.__vtt;
    const p=board.worldFromClient(spot.x,spot.y);
    const id=await client.addDrawing({k:'terrain',hg:'clipboard-source',hz:15,p:[p.x,p.y].join(','),color:'#aa8855',w:45,fill:0,dash:false,txt:'',fs:20,bw:5});
    ui.selectDrawings([]);
    ui.set({tool:'height',heightMode:'erase',showWalls:false});
    return id;
  },spot);
  await dm.waitForFunction(p=>{const b=window.__vtt.board;return b.groundAtPoint(b.worldFromClient(p.x,p.y))===15;},spot);
  await dm.mouse.dblclick(spot.x,spot.y);
  await dm.waitForFunction(id=>window.__vtt.ui.data.heightMode==='move' && window.__vtt.ui.data.drawSel.has(id),ground);
  await dm.keyboard.press('Control+c');
  await dm.mouse.move(630,270);
  await dm.keyboard.press('Control+v');
  await dm.waitForFunction(id=>{
    const {client,ui,board}=window.__vtt, copy=client.scene.draws.get([...ui.data.drawSel][0]);
    return copy && copy.id!==id && copy.hg!=='clipboard-source' && board.groundAtPoint(board.worldFromClient(630,270))===15;
  },ground);
  await dm.keyboard.press('Control+z');
  await dm.waitForFunction(p=>{
    const b=window.__vtt.board;
    return b.groundAtPoint(b.worldFromClient(630,270))===0 && b.groundAtPoint(b.worldFromClient(p.x,p.y))===15;
  },spot);
  console.log('PASS copy selected elevation as independent ground and undo just the paste');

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
    return [t.ownerUid,c.canDo('delete',t),c.canDo('move',t),c.canDo('edit',t),c.sharesSight(t)];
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
