import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDesktopPlan,desktopPlanningGoal,validDesktopProposal,executeDesktopPlan,captureDesktopWindow,snapshotPixel} from '../src/core/desktop-command.ts';
const apps=['notepad','edge'].map(id=>({id,name:id,available:true,canOpen:true,canControl:true,canRead:true}));
const api=(events,overrides={})=>({
 desktopAppCatalog:async()=>apps,
 desktopAppOpen:async(id,req)=>{events.push(['open',id,req]);return {kind:'opened'};},
 desktopAppWindows:async(id)=>[{id:'w',appId:id,title:'Window',minimized:false,maximized:false}],
 desktopWindowAction:async(id,action,req)=>events.push([action,id,req]),
 contextSearch:async()=>({text:'',matchedFiles:0,folders:[]}),...overrides
});
test('explicit multi-app commands are bounded and inspect only at end',()=>{
  const p=parseDesktopPlan('Planifica: abre Bloc de notas; enfoca Edge; captura Edge');
  assert.deepEqual(p?.map(x=>x.action),['open','focus','capture']);
  assert.equal(parseDesktopPlan('Planifica: captura Edge; abre Bloc de notas'),null);
  assert.equal(parseDesktopPlan('Planifica: abre Edge; ejecuta powershell'),null);
  assert.equal(desktopPlanningGoal('Novo, planifica organizar mis ventanas'),'organizar mis ventanas');
});
test('AI proposal is not an executable script and rejects unknown commands or fields',()=>{
  assert.equal(validDesktopProposal({steps:[{appId:'a',appName:'Editor',action:'open'}]}),true);
  assert.equal(validDesktopProposal({steps:[{appId:'a',appName:'Editor',action:'shell'}]}),false);
  assert.equal(validDesktopProposal({steps:[{appId:'a',appName:'Editor',action:'open',script:'x'}]}),false);
});
test('stop on unconfirmed intermediate window; never run remaining steps',async()=>{
  const events=[];const commands=parseDesktopPlan('Planifica: abre Bloc de notas; enfoca Edge; abre Edge');
  const r=await executeDesktopPlan(api(events,{desktopAppWindows:async()=>[]}),commands,()=>true,()=>String(events.length),()=>({}),()=>{});
  assert.equal(events.length,1);assert.match(r.response,/Detuve/);assert.equal(r.confirmed,undefined);
});
test('preflight failure prevents all actions',async()=>{
  const events=[];const commands=parseDesktopPlan('Planifica: abre Bloc de notas; abre Otra');
  await executeDesktopPlan(api(events),commands,()=>true,()=>'*',()=>({}),()=>{});
  assert.deepEqual(events,[]);
});
test('local capture accepts only bounded image payload, never external URI',async()=>{
  const w={id:'w',appId:'edge'};const img={dataUrl:'data:image/png;base64,iVBORw0=',width:640,height:400};
  assert.deepEqual((await captureDesktopWindow(api([],{desktopCapture:async()=>img}),w,'r',()=>true)).image,img);
  const unsafe=await captureDesktopWindow(api([],{desktopCapture:async()=>({...img,dataUrl:'https://example.com'})}),w,'r',()=>true);
  assert.equal(unsafe.image,undefined);
});

test('preview point excludes letterbox and maps resized image',()=>{
  const rect={left:20,top:30,width:200,height:200},image={width:400,height:200};
  assert.equal(snapshotPixel({x:30,y:40},rect,image),null);
  assert.deepEqual(snapshotPixel({x:120,y:130},rect,image),{x:200,y:100});
  assert.equal(snapshotPixel({x:220,y:130},rect,image),null);
});
