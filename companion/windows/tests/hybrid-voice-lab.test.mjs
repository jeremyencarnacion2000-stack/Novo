import test from 'node:test';
import assert from 'node:assert/strict';
import {HybridVoiceLab} from '../scripts/voice-lab/hybrid-voice.mjs';
function setup(provider=async()=>({text:'Abre el bloc de notas'})){
  let now=1000, consent={enabled:true,revision:'consent_001'},calls=[];
  const h=new HybridVoiceLab({clock:()=>now,consent:()=>consent,provider:req=>{
    calls.push(req);return provider(req);
  }});
  const receipt={id:'wake_0001',source:'native-local-wake',keyword:'novo',
    detectedAt:1000,live:true,unlocked:true,paused:false,outputPlaying:false};
  const clip={turnId:receipt.id,source:'post-wake-command',sampleRate:16000,
    startedAt:1100,endedAt:1700,pcm:new Int16Array(9600).fill(1)};
  return {h,receipt,clip,calls,setNow:n=>{now=n;},setConsent:c=>{consent=c;}};
}
test('cloud fallback is off without separate consent and requires a local wake',async()=>{
  const s=setup();s.setConsent({enabled:false,revision:'consent_001'});
  assert.equal(s.h.begin(s.receipt),false);
  s.setConsent({enabled:true,revision:'consent_002'});
  for(const change of [{keyword:'nuevo'},{keyword:'nobo'},{source:'transcript'},
    {live:false},{unlocked:false},{paused:true},{outputPlaying:true}]){
    assert.equal(s.h.begin({...s.receipt,...change}),false);
  }
  assert.equal((await s.h.submit(s.clip)).kind,'blocked');
  assert.equal(s.calls.length,0);
});
test('only one bounded post-wake command clip can produce a non-executable candidate',async()=>{
  const s=setup();assert.equal(s.h.begin(s.receipt),true);s.setNow(1800);
  const result=await s.h.submit(s.clip);
  assert.deepEqual(result,{kind:'candidate',text:'Abre el bloc de notas',mayExecute:false});
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].signal.aborted,true);
  assert.equal(s.calls[0].pcm.every(n=>n===0),true);
  assert.equal(s.clip.pcm[0],1);
  assert.equal((await s.h.submit(s.clip)).kind,'blocked');
  assert.equal(s.h.begin(s.receipt),false);
});
test('pre-wake, future, oversized, wrong source, wrong turn and duration mismatch all block',async()=>{
  for(const change of [{startedAt:900},{endedAt:6000},{pcm:new Int16Array(192001)},
    {source:'ambient'},{turnId:'wake_0002'},{sampleRate:48000},
    {pcm:new Int16Array(1600)}]){
    const s=setup();assert.equal(s.h.begin(s.receipt),true);s.setNow(1800);
    assert.equal((await s.h.submit({...s.clip,...change})).kind,'blocked');
    assert.equal(s.calls.length,0);
  }
});
test('revocation aborts an outstanding request and discards the late result',async()=>{
  let finish;
  const s=setup(()=>new Promise(r=>{finish=r;}));
  assert.equal(s.h.begin(s.receipt),true);s.setNow(1800);
  const pending=s.h.submit(s.clip);
  s.setConsent({enabled:false,revision:'consent_002'});s.h.consentChanged();
  assert.equal(s.calls[0].signal.aborted,true);
  finish({text:'Abre Chrome'});
  assert.equal((await pending).kind,'blocked');
});
test('stale wake, expired turn, changed consent and disposed instance cannot send',async()=>{
  const s=setup();s.setNow(2201);
  assert.equal(s.h.begin(s.receipt),false);
  for(const mode of ['expired','consent','dispose']){
    const x=setup();assert.equal(x.h.begin(x.receipt),true);
    x.setNow(mode==='expired'?20000:1800);
    if(mode==='consent')x.setConsent({enabled:true,revision:'consent_002'});
    if(mode==='dispose')x.h.dispose();
    assert.equal((await x.h.submit(x.clip)).kind,'blocked');
    assert.equal(x.calls.length,0);
  }
});
test('provider errors and malformed responses cannot route or disclose upstream details',async()=>{
  for(const [provider,kind] of [[async()=>{throw Error('private provider detail');},'unavailable'],
    [async()=>({text:'\0wrong'}),'uncertain'],[async()=>({text:'   '}),'uncertain']]){
    const s=setup(provider);assert.equal(s.h.begin(s.receipt),true);s.setNow(1800);
    assert.deepEqual(await s.h.submit(s.clip),{kind});
  }
});
test('cancellation returns even if the mock provider never settles',async()=>{
  const s=setup(()=>new Promise(()=>{}));
  assert.equal(s.h.begin(s.receipt),true);s.setNow(1800);
  const pending=s.h.submit(s.clip);s.h.cancel();
  assert.deepEqual(await pending,{kind:'blocked'});
  assert.equal(s.calls[0].pcm.every(n=>n===0),true);
});

test('duplicate wake receipt leaves a valid sending turn intact',async()=>{
  let finish;
  const s=setup(()=>new Promise(r=>{finish=r;}));
  assert.equal(s.h.begin(s.receipt),true);s.setNow(1800);
  const pending=s.h.submit(s.clip);
  assert.equal(s.h.begin(s.receipt),false);
  assert.equal(s.h.begin({...s.receipt,id:'wake_0002',keyword:'nuevo'}),false);
  assert.equal(s.calls[0].signal.aborted,false);
  finish({text:'Abre el bloc de notas'});
  assert.equal((await pending).kind,'candidate');
});

test('long-running prototype re-arms beyond 1024 expired receipts and blocks replays',()=>{
  const s=setup()
  assert.equal(s.h.begin(s.receipt),true)
  for(let i=0;i<1100;i++){
    const now=3000+i*2000
    s.setNow(now)
    assert.equal(s.h.begin({...s.receipt,id:'wake_'+String(i+2).padStart(5,'0'),detectedAt:now}),true)
  }
  assert.equal(s.h.begin(s.receipt),false)
  s.h.dispose()
})

test('clock regression invalidates pending playback-independent request',async()=>{
  const s=setup(()=>new Promise(()=>{}))
  assert.equal(s.h.begin(s.receipt),true);s.setNow(1800);
  const pending=s.h.submit(s.clip)
  s.setNow(900)
  assert.equal(s.h.begin({...s.receipt,id:'wake_0002',detectedAt:900}),false)
  assert.deepEqual(await pending,{kind:'blocked'})
  assert.equal(s.calls[0].signal.aborted,true)
})

test('clock failure at the final dispatch boundary never invokes the provider',async()=>{
  for(const failed of [900,NaN,new Error('clock unavailable')]){
    const {receipt,clip}=setup();
    const times=[1000,1800,failed];let calls=0;
    const h=new HybridVoiceLab({consent:()=>({enabled:true,revision:'consent_001'}),
      clock:()=>{const value=times.shift();if(value instanceof Error)throw value;return value;},
      provider:async()=>{calls++;return {text:'Abre Chrome'};}});
    assert.equal(h.begin(receipt),true);
    assert.deepEqual(await h.submit(clip),{kind:'blocked'});
    assert.equal(calls,0);
  }
});
