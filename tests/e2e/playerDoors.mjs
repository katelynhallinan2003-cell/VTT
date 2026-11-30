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
  // A browser also used to GM can have a saved hidden editing layer.
  await player.evaluate(()=>window.__vtt.ui.set({showWalls:false}));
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
  const visible=menu.getByRole('checkbox',{name:'Walls visible to players',exact:true});
  const midpoint={x:(door.a.x+door.b.x)/2,y:(door.a.y+door.b.y)/2};
  // Each kind had a different legacy flag. The map switch covers all of them.
  const marks=await dm.evaluate(async door=>{
    const {client}=window.__vtt, mid={x:(door.a.x+door.b.x)/2,y:(door.a.y+door.b.y)/2};
    const walls=['wall','window','wall'].map((k,i)=>{
      const p={x:mid.x+120*(i+1),y:mid.y};
      const a={x:p.x-25,y:p.y}, b={x:p.x+25,y:p.y};
      return {k,a,b,vis:false,open:false,one:0,h:i===2?8:0,
        ...(i===2 ? {face:{a,b,low:0,top:8,one:1,terrainPxPerFt:12}} : {})};
    });
    await client.addWalls(walls);
    return walls.map(w=>({x:(w.a.x+w.b.x)/2,y:w.a.y}));
  },door);
  // Read the wall layer's rendered alpha at the handle, independent of map art.
  const displayed=(page,expected,p=midpoint)=>page.waitForFunction(({p,expected})=>{
    const b=window.__vtt.board, layer=b.wallLayer.container;
    let ink=false;
    if(layer.visible && layer.getLocalBounds().width>0) {
      const pix=b.app.renderer.extract.pixels({target:layer.children[0],frame:bounds()});
      ink=pix.pixels.some((v,i)=>i%4===3 && v>0);
    }
    return ink===expected;
    function bounds(){const r=layer.getLocalBounds().rectangle.clone();r.x=p.x-2;r.y=p.y-2;r.width=4;r.height=4;return r;}
  },{p,expected});
  for(const p of [midpoint,...marks]) await displayed(player,true,p);
  const sceneId=await dm.evaluate(()=>window.__vtt.client.viewSceneId);
  await dm.evaluate(()=>window.__vtt.client.updateScene({showPlayerWalls:undefined}));
  await dm.waitForFunction(()=>document.querySelector('.wall-menu input:indeterminate'));
  await displayed(player,true);
  for(const p of marks) await displayed(player,false,p);
  await visible.check();
  for(const p of marks) await displayed(player,true,p);
  await visible.uncheck();
  for(const p of [midpoint,...marks]) await displayed(player,false,p);
  assert.equal(await player.evaluate(p=>!!window.__vtt.board.doorAt(p),midpoint),false);
  await visible.check();
  for(const p of [midpoint,...marks]) await displayed(player,true,p);
  // Preview must ignore the GM's private layer switch and selection handles.
  await dm.evaluate(()=>window.__vtt.ui.set({dmPreview:true,showWalls:false}));
  await displayed(dm,true);
  await visible.uncheck(); await displayed(dm,false); await displayed(player,false);
  await visible.check(); await displayed(dm,true); await displayed(player,true);
  await dm.evaluate(()=>window.__vtt.ui.set({dmPreview:false}));
  await doorAccess.uncheck();
  await player.waitForFunction(id => !window.__vtt.client.scene.walls.get(id).playersCanOpen, door.id);
  await player.mouse.click(handle.x,handle.y);
  assert.equal(await player.evaluate(id => window.__vtt.client.scene.walls.get(id).open, door.id), false);
  await menu.getByRole('button',{name:'Window',exact:true}).click();
  await doorAccess.waitFor({state:'detached'});
  await visible.uncheck();
  // A second map gets its own setting, and returning retains the first one.
  const second=await dm.evaluate(()=>window.__vtt.client.createScene({name:'Second map',makeActive:true}));
  await player.waitForFunction(id=>window.__vtt.client.scene?.id===id && window.__vtt.client.scene.meta?.showPlayerWalls===true,second);
  await dm.evaluate(id=>window.__vtt.client.setActiveScene(id),sceneId);
  await player.waitForFunction(id=>window.__vtt.client.scene?.id===id && window.__vtt.client.scene.meta?.showPlayerWalls===false,sceneId);
  console.log('PASS map-wide walls, windows, cliffs and doors, mixed legacy maps, both preview and player rendering, hidden GM layers, two map settings and door permission changes');
} finally {
  await browser.close();
}
