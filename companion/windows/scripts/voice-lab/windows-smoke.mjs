// Synthetic Windows smoke test. No microphone, dispatch, user utterances or stored transcripts.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir,availableParallelism} from 'node:os';
import {join,resolve} from 'node:path';
import {Dialogue} from '../../src/core/dialogue.ts';

const assets=resolve('resources/voice');
const source=readFileSync('src-tauri/src/voice_input/native.rs','utf8');
const prompt=source.match(/const DESKTOP_WORDS\s*:\s*&str\s*=\s*"([^"]+)"/)?.[1];
if(!prompt)throw Error('Missing desktop vocabulary');
const expected=['open-calculadora','maximize-notepad','focus5','open-explorer','novo/open-calculadora'];

function wav(pcm){
  if(pcm.length%2||pcm.length<16000||pcm.length>256000)throw Error('Invalid test PCM');
  const data=Buffer.concat([Buffer.alloc(6400),pcm,Buffer.alloc(20800)]);
  const header=Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(data.length+36,4); header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
  header.writeUInt32LE(16000,24);header.writeUInt32LE(32000,28);
  header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);
  header.write('data',36);header.writeUInt32LE(data.length,40);
  return Buffer.concat([header,data]);
}

const dir=mkdtempSync(join(tmpdir(),'novo-asr-'));
function run(label,model,hint){
  let matched=0, readable=0;
  for(const [i,goal] of expected.entries()){
    const input=join(dir,i+'.wav'),out=join(dir,label+'-'+i);
    writeFileSync(input,wav(readFileSync('.tmp/voice-download/command-'+i+'.pcm')));
    const start=performance.now();
    execFileSync(join(assets,'whisper-cli.exe'),[
      '--no-gpu','--threads',String(Math.min(4,availableParallelism())),'--processors','1',
      '--language','es','--vad','--vad-speech-pad-ms','180','--vad-min-silence-duration-ms','500',
      '--vad-min-speech-duration-ms','160','--output-json-full','--temperature','0','--temperature-inc','0',
      '--logprob-thold','-0.65','--no-speech-thold','0.6','--model',model,
      '--vad-model',join(assets,'ggml-silero-v6.2.0.bin'),...(hint?['--prompt',prompt]:[]),'--file',input,'--output-file',out
    ],{cwd:dir,timeout:45000,windowsHide:true,stdio:'ignore'});
    const ms=Math.round(performance.now()-start);
    const {transcription}=JSON.parse(readFileSync(out+'.json','utf8'));
    const text=transcription.map(s=>s.text.trim()).join(' ').trim();
    if(text)readable++;
    const {command,quick}=new Dialogue().interpretHandsFree(text);
    const id=command?command.action+'-'+command.appId.toLowerCase():quick?quick.kind+(quick.minutes??''):'';
    const ok=(/^novo[ ,]/i.test(text)?'novo/':'')+id===goal;
    if(ok)matched++;
    console.log('VOICE_ASR',label,i,'ms',ms,'matched',ok,'synthetic',JSON.stringify(text.slice(0,100)));
  }
  console.log('VOICE_ASR first pass',label,matched,'of',expected.length);
  if(!readable)throw Error('Decoder produced no speech across all fixtures');
}
try{
  const base=join(assets,'ggml-base-q5_1.bin');
  run('base',base,true);
  run('unprompted',base,false);
  run('small',resolve('.tmp/voice-download/ggml-small-q5_1.bin'),true);
}finally{rmSync(dir,{recursive:true,force:true})}
