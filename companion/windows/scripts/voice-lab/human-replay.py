"""Offline private human-command replay. No microphone, executor or network.

Supply a local WAV and manifest outside the repository. Only aggregate metrics
are emitted. This compares transcript-to-intent routing, not actual execution.
No candidate is promoted by a successful replay.
"""
import argparse
import json
import hashlib
from pathlib import Path
import re
import subprocess
import time
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
ROUTER = r"""
import {readFileSync} from 'node:fs';
import {Dialogue} from './src/core/dialogue.ts';
import {agrees} from './scripts/voice-lab/agreement.mjs';
const rows=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(rows.map(({text,context,wake,guarded})=>{
  const exactWake=/^[\s¿¡]*novo(?=[\s,.:!?¿¡])/iu.test(text);
  if(guarded&&(!guarded.confident||!guarded.aligned||!agrees(guarded,true)))return {kind:'defer',wake:exactWake};
  const d=new Dialogue();
  if(context)d.remember({kind:'app',id:context},1000);
  // Do not convert 'nuevo', 'nobo', background prefixes or missing wakes
  // into a wake. A separate wake detector still needs live verification.
  if(wake&&!exactWake)return {kind:'defer',wake:false};
  const {command,quick,sequence,planGoal,prompt,listen,close}=d.interpretHandsFree(text,1001);
  if(command){
    if(command.afterOpen||command.projectName||command.projectQuery||command.scroll||
      (command.target&&(command.target.kind!=='invoke'||command.target.label!=='Cerrar ventana')))
      return {kind:'other',wake:exactWake};
    return {kind:command.action+':'+command.appId.toLowerCase()+
      (command.target?':close-review':''),wake:exactWake};
  }
  if(quick)return {kind:'quick:'+quick.kind+
    (quick.kind==='focus'?':'+(quick.minutes??'default'):quick.kind==='media'?':'+quick.action:''),wake:exactWake};
  if(sequence||planGoal||prompt||listen||close)return {kind:'other',wake:exactWake};
  return {kind:'defer',wake:exactWake};
})));
"""


def cases_at(wav, manifest):
    with wave.open(str(wav), 'rb') as w:
        if w.getparams()[:3] != (1, 2, 16000):
            raise ValueError('Expected PCM16 mono WAV at 16 kHz')
        waveform = np.frombuffer(w.readframes(w.getnframes()), '<i2').astype(np.float32)/32768
    items = json.loads(manifest.read_text(encoding='utf8'))
    if not isinstance(items, list) or not 1 <= len(items) <= 1000:
        raise ValueError('Expected 1–1000 independent cases')
    for row in items:
        a, b = (row[k] for k in ('start_ms', 'end_ms'))
        if not (isinstance(a, int) and isinstance(b, int) and
                0 <= a < b <= len(waveform)*1000/16000 and b-a <= 20000):
            raise ValueError('Invalid time range')
        if not isinstance(row.get('expect'), str) or not isinstance(row.get('wake', True), bool):
            raise ValueError('Expected an intent label and optional wake flag')
        if row.get('context') is not None and not re.fullmatch(r'[a-z0-9_-]{1,80}', row['context']):
            raise ValueError('Context must be a known verified app ID')
        yield row, waveform[a*16:b*16]


# Local-only faster-whisper Base and Small models from Systran's CTranslate2 conversion.
# Pin exact files used for the comparison, never fetch or load remote code.
FW_BASE = {
    'config.json': '56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a',
    'model.bin': 'd01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9',
    'tokenizer.json': 'fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab',
    'vocabulary.txt': '34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913',
}


FW_SMALL = {
    **FW_BASE,
    'config.json': 'b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828',
    'model.bin': '3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671',
}


def faster_model(model, small=False, vocabulary=False):
    for name, digest in (FW_SMALL if small else FW_BASE).items():
        with (model / name).open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
                raise ValueError('Unexpected faster-whisper resources')
    from faster_whisper import WhisperModel
    recognizer = WhisperModel(str(model), device='cpu', compute_type='int8',
                              cpu_threads=2, local_files_only=True)
    def decode(x):
        # These are app names only, and the optional Novo hint disqualifies
        # this result from proving an independent wake. No action prompts.
        kwargs = dict(hotwords='Novo, Codex, Google Chrome, Bloc de notas.') if vocabulary else {}
        segments, _ = recognizer.transcribe(np.pad(x, (2400, 8000)), language='es',
            beam_size=1 if small else 3, temperature=0, condition_on_previous_text=False,
            without_timestamps=True, vad_filter=False, **kwargs)
        return ' '.join(segment.text for segment in segments).strip()
    return decode


def decoder(kind, model):
    if kind in ('fw-base','fw-base-vocab','fw-small','fw-small-vocab'):
        return faster_model(model, small=kind.startswith('fw-small'), vocabulary=kind.endswith('vocab'))
    if kind == 'ctc':
        from spanish_ctc import model_at
        recognizer = model_at(model)
        def decode(x):
            stream=recognizer.create_stream()
            stream.accept_waveform(16000,x)
            recognizer.decode_stream(stream)
            return stream.result.text
        return decode
    if kind in ('moonshine-tiny','moonshine-small'):
        from moonshine_voice import ModelArch, Transcriber
        arch=ModelArch.TINY_STREAMING if kind.endswith('tiny') else ModelArch.SMALL_STREAMING
        recognizer=Transcriber(model,arch)
        def decode(x):
            return ' '.join(line.text for line in recognizer.transcribe_without_streaming(x.tolist(),16000).lines)
        return decode
    if kind == 'parakeet':
        import sherpa_onnx
        recognizer=sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=str(model/'encoder.int8.onnx'), decoder=str(model/'decoder.int8.onnx'),
            joiner=str(model/'joiner.int8.onnx'), tokens=str(model/'tokens.txt'),
            model_type='nemo_transducer', num_threads=2)
        def decode(x):
            stream=recognizer.create_stream()
            stream.accept_waveform(16000,x)
            recognizer.decode_stream(stream)
            return stream.result.text
        return decode
    if kind in ('vosk-guarded','vosk-speech-gaps'):
        from concurrent.futures import ThreadPoolExecutor
        from engine import CommandLab
        recognizer=CommandLab(model,guarded=True,speech_only_alignment=(kind=='vosk-speech-gaps'))
        pool=ThreadPoolExecutor(max_workers=2)
        def decode(x):
            return recognizer.overlap(x,pool)
        return decode
    if kind == 'vosk':
        import vosk
        vosk.SetLogLevel(-1)
        recognizer=vosk.Model(str(model))
        def decode(x):
            d=vosk.KaldiRecognizer(recognizer,16000)
            samples=(np.clip(x,-1,1)*32767).astype('<i2').tobytes()
            parts=[]
            for i in range(0,len(samples),3200):
                if d.AcceptWaveform(samples[i:i+3200]):
                    parts.append(json.loads(d.Result())['text'])
            parts.append(json.loads(d.FinalResult())['text'])
            return ' '.join(parts).strip()
        return decode
    raise ValueError('Unknown engine')


def fan_variant(x, snr_db, index):
    # Reference the 90th percentile of 20 ms RMS. This defines the relative
    # noise level consistently even for a quiet microphone. It is not a
    # measurement of the original recording's SNR.
    frames=x[:len(x)//320*320].reshape(-1,320)
    if not len(frames):
        raise ValueError('Noise test needs at least 20 ms of audio')
    reference=np.quantile(np.sqrt(np.mean(frames**2,axis=1)),.9)
    t=np.arange(len(x))/16000
    rng=np.random.default_rng(30+index)
    noise=np.sin(2*np.pi*110*t)+.3*np.sin(2*np.pi*220*t)+.15*rng.normal(size=len(x))
    scale=reference/(10**(snr_db/20)*np.sqrt(np.mean(noise**2)))
    return np.clip(x+noise*scale,-1,1).astype('float32')


def measure(decode, cases):
    rows=[]; times=[]
    for row, waveform in cases:
        started=time.perf_counter()
        text=decode(waveform)
        times.append((time.perf_counter()-started)*1000)
        guarded=text if isinstance(text,dict) else None
        rows.append(dict(text=guarded['text'] if guarded else text,guarded=guarded,context=row.get('context'),wake=row.get('wake',True)))
    result=subprocess.run(['node','--import','./tests/setup.mjs','--input-type=module','-e',ROUTER],
        cwd=ROOT, input=json.dumps(rows).encode(),capture_output=True,check=True)
    values=json.loads(result.stdout)
    expected=[row['expect'] for row,_ in cases]
    pairs=list(zip(expected,values,strict=True))
    return dict(requests=sum(e!='defer' for e,_ in pairs),
        matched=sum(e!='defer' and e==r['kind'] for e,r in pairs),
        deferred=sum(e!='defer' and r['kind']=='defer' for e,r in pairs),
        wrong=sum(e!='defer' and r['kind'] not in ('defer',e) for e,r in pairs),
        controls=sum(e=='defer' for e,_ in pairs),
        falseRoutes=sum(e=='defer' and r['kind']!='defer' for e,r in pairs),
        wakeRequired=sum(row['expect']!='defer' and row.get('wake',True) for row,_ in cases),
        exactWake=sum(row['expect']!='defer' and row.get('wake',True) and result['wake'] for (row,_),result in zip(cases,values,strict=True)),
        p50Ms=round(np.percentile(times,50)),p95Ms=round(np.percentile(times,95)))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('engine',choices=['ctc','moonshine-tiny','moonshine-small','parakeet','vosk','vosk-guarded','vosk-speech-gaps','fw-base','fw-base-vocab','fw-small','fw-small-vocab'])
    parser.add_argument('model',type=Path)
    parser.add_argument('wav',type=Path)
    parser.add_argument('manifest',type=Path)
    parser.add_argument('--fan-snr',type=int,choices=[5,15],help='Add a reproducible fan-like signal over local audio in memory')
    args=parser.parse_args()
    cases=list(cases_at(args.wav,args.manifest))
    if args.fan_snr is not None:
        cases=[(row,fan_variant(x,args.fan_snr,i)) for i,(row,x) in enumerate(cases)]
    start=time.perf_counter()
    decode=decoder(args.engine,args.model)
    load_ms=round(1000*(time.perf_counter()-start))
    print(json.dumps(dict(engine=args.engine,loadMs=load_ms,
                          independentWake=False,fanSnr=args.fan_snr,wakeVocabularyBias=args.engine.startswith('fw-') and args.engine.endswith('vocab'),
                          **measure(decode,cases))))
