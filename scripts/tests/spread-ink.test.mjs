import test from "node:test";
import assert from "node:assert/strict";
import {beginSpreadInk} from "../../src/diary/spreadInk.ts";

// Fixtures use a 1:1 open spread so the expected seam intersections are explicit.
function paperPair(mobile=false){
  const book={
    querySelector(selector){return pages[Number(selector.match(/data-side="(\d)"/)[1])];},
    closest(){return {querySelector:()=>({getClientRects:()=>mobile?[{}]:[]})};}
  };
  const pages=[0,1].map(side=>({
    dataset:{side:String(side)},closest:()=>book,
    querySelectorAll:()=>[[0,0],[600,0],[600,800],[0,800]].map(([x,y])=>({
      getBoundingClientRect:()=>({x:x+600*side,y})
    })),
    getBoundingClientRect:()=>({left:600*side,top:0,width:600,height:800})
  }));
  return pages;
}

test("crossing and returning preserves both intersections and starts distinct paths",()=>{
  const [left]=paperPair();
  const ink=beginSpreadInk(left,{x:440,y:100},"#243780",6);
  ink.append({x:760,y:260});
  ink.append({x:440,y:420});
  const [l,r]=ink.parts;
  assert.equal(l.length,2);assert.equal(r.length,1);
  assert.deepEqual(l[0].points.at(-1),{x:600,y:180});
  assert.deepEqual(r[0].points[0],{x:0,y:180});
  assert.deepEqual(r[0].points.at(-1),{x:0,y:340});
  assert.deepEqual(l[1].points[0],{x:600,y:340});
  assert.equal(new Set([...l,...r].map(s=>s.id)).size,3);
  assert.ok([...l,...r].every(s=>s.width===6));
});

test("rightward page origin uses local coordinates and clips at the book edge",()=>{
  const [,right]=paperPair();
  const ink=beginSpreadInk(right,{x:870,y:100},"#111",2);
  ink.append({x:-100,y:100});
  const [l,r]=ink.parts;
  assert.deepEqual(r[0].points,[{x:270,y:100},{x:0,y:100}]);
  assert.deepEqual(l[0].points,[{x:600,y:100},{x:0,y:100}]);
});

test("drawing on the mobile right leaf cannot mark the hidden left page",()=>{
  const [,right]=paperPair(true);
  const ink=beginSpreadInk(right,{x:670,y:100},"#111",2);
  ink.append({x:420,y:200});
  const [l,r]=ink.parts;
  assert.deepEqual(l,[]);
  assert.deepEqual(r[0].points,[{x:70,y:100},{x:0,y:128}]);
});
