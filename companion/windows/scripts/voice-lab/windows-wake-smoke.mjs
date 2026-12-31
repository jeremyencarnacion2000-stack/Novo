// Offline Windows SAPI diagnostics. Only synthetic fixtures are used.
// Never call the wake worker without -CheckOnly or -ProbeWave.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';

const dir=mkdtempSync(join(tmpdir(),'novo-wake-test-'));
const powershell=join(process.env.WINDIR,'System32','WindowsPowerShell','v1.0','powershell.exe');
const worker=resolve('scripts/voice/wake.ps1');
function run(args){
  const result=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',worker,...args],
    {timeout:25000,maxBuffer:2*1024*1024,windowsHide:true});
  if(result.error)throw result.error;
  if(result.status===2)return null;
  assert.equal(result.status,0,'Wake worker failed with synthetic input');
  return result.stdout;
}
function wav(pcm){
  assert.ok(pcm.length%2===0&&pcm.length>=16000&&pcm.length<=256000);
  const data=Buffer.concat([Buffer.alloc(6400),pcm,Buffer.alloc(41600)]);
  const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(data.length+36,4);h.write('WAVEfmt ',8);
  h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);
  h.writeUInt32LE(16000,24);h.writeUInt32LE(32000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);
  h.write('data',36);h.writeUInt32LE(data.length,40);
  return Buffer.concat([h,data]);
}
try{
  for(const language of ['es','en']){
    const capability=run(['-CheckOnly','-Language',language]);
    if(!capability){console.log('WAKE_CAPABILITY',language,'unavailable');continue;}
    assert.ok(['wake','phrase'].includes(capability.toString('ascii')));
    console.log('WAKE_CAPABILITY',language,capability.toString('ascii'));
  }
  // Real Spanish recognition when a Windows recognizer is available, without
  // a sound device. A miss is diagnostic and does not pass the promotion gate.
  const clip=join(dir,'synthetic.wav');
  writeFileSync(clip,wav(readFileSync('.tmp/voice-download/command-4.pcm')));
  let detections=0,tries=0;
  for(let i=0;i<3;i++){
    const start=performance.now();
    const out=run(['-ProbeWave',clip,'-WithPhrase','-Language','es']);
    if(out===null)break;
    tries++;
    const kind=out.subarray(0,4).toString('ascii')==='RIFF'?'phrase':out.toString('ascii')==='novo'?'wake':'miss';
    if(kind!=='miss')detections++;
    console.log('WAKE_PROBE',i,kind,'wallMs',Math.round(performance.now()-start));
  }
  console.log('WAKE_PROBE matched',detections,'of',tries);
}finally{rmSync(dir,{recursive:true,force:true});}
