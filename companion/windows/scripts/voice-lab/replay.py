"""Reproducible local evaluation. Outputs only aggregate scores, never recorded speech."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import ctypes
import sys
import espeakng_loader
import hashlib
import json
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path

import miniaudio
import numpy as np

from engine import CommandLab, HERE

ASSETS = {
    'vosk.zip': '09b239888f633ef2f0b4e09736e3d9936acfd810bc65d53fad45261762c6511f',
    'kokoro-v1.0.int8.onnx': '6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb',
    'voices-v1.0.bin': 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
}
VOICES = ['ef_dora', 'em_santa', 'em_alex']


def synthesize(root, groups):
    import onnxruntime as ort
    ort.disable_telemetry_events()
    from kokoro_onnx import Kokoro
    config = ort.SessionOptions()
    config.intra_op_num_threads = 2
    config.inter_op_num_threads = 1
    session = ort.InferenceSession(str(root/'kokoro-v1.0.int8.onnx'),
                                   sess_options=config, providers=['CPUExecutionProvider'])
    tts = Kokoro.from_session(session, str(root/'voices-v1.0.bin'))
    for group in groups:
        for voice in VOICES:
            for label in ['positive', 'reject']:
                for phrase in group[label]:
                    a, rate = tts.create(phrase, voice=voice, lang='es', speed=group['speed'])
                    if rate != 24000:
                        raise ValueError('Unexpected fixture rate')
                    a = np.interp(np.arange(0, len(a), 1.5), np.arange(len(a)), a)
                    x = (np.clip(a, -1, 1)*32767).astype('<i2').astype(np.float32)/32768.
                    yield group['name'], phrase if label == 'positive' else None, x


def variants(data):
    for name, expected, x in data:
        y = np.pad(x, (3200, 10400))
        yield name, expected, 'clean', y
        t = np.arange(len(y))*np.pi*2/16000
        noise = np.random.default_rng(27).uniform(-1, 1, size=len(y))
        fan = np.sin(t*110)+.2*np.sin(t*220)+.08*noise
        yield name, expected, 'fan', (.4*y+.0171*fan).astype(np.float32)


def latin_speech(name='es419', language=b'es-419', rate=178):
    sys.path.insert(0, str(HERE.parents[1]/'tests/fixtures/speech'))
    from commands import synthesize as espeak
    group = json.loads((HERE/f'{name}.json').read_text(encoding='utf8'))
    phrases = group['positive']+group['reject']
    dll = ctypes.CDLL(espeakng_loader.get_library_path())
    root = Path(espeakng_loader.get_data_path()).parent
    for i, pcm in enumerate(espeak(dll, root, phrases, language, rate)):
        expected = phrases[i] if i < len(group['positive']) else None
        yield name, expected, np.frombuffer(pcm, '<i2').astype(np.float32)/32768.


def public_speech(folder):
    for i in range(32):
        audio = miniaudio.decode_file(str(folder/f'{i}.wav'),
                                      output_format=miniaudio.SampleFormat.FLOAT32,
                                      nchannels=1, sample_rate=16000)
        yield 'public', None, 'read', np.array(audio.samples, dtype=np.float32)


def score(model, cases, overlap=False):
    rows = []
    with ThreadPoolExecutor(max_workers=2) as pool:
        for group, expected, variant, samples in cases:
            result = model.overlap(samples, pool) if overlap else model.replay(samples)
            rows.append(dict(group=group, expected=expected, variant=variant, **result))
    command = ['node', '--import', './tests/setup.mjs', 'scripts/voice-lab/score.mjs']
    if model.guarded:
        command.append('--guarded')
    return subprocess.run(command,
                          cwd=HERE.parents[1], input=json.dumps(rows).encode(), check=False).returncode


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('assets', type=Path)
    parser.add_argument('--fleurs', type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--overlap', action='store_true', help='Guarded parallel replay with connector corroboration')
    mode.add_argument('--guarded', action='store_true', help='Test expanded alternatives and a separate launch verb check')
    mode.add_argument('--contrast', action='store_true', help='Use a second bounded vocabulary instead of free recognition')
    args = parser.parse_args()
    args.guarded = args.guarded or args.overlap
    for filename, digest in ASSETS.items():
        if hashlib.sha256((args.assets/filename).read_bytes()).hexdigest() != digest:
            raise ValueError(f'Asset mismatch: {filename}')
    groups = json.loads((HERE/'cases.json').read_text(encoding='utf8'))
    # Release the synthesizer before timing the recognizer.
    cases = list(variants(synthesize(args.assets, groups)))
    cases.extend(variants(latin_speech()))
    if args.guarded:
        cases.extend(variants(latin_speech('transfer', b'es+f3', 155)))
    if args.fleurs:
        cases.extend(public_speech(args.fleurs))
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(args.assets/'vosk.zip') as z:
            z.extractall(tmp)
        start = time.perf_counter()
        model = CommandLab(Path(tmp)/'vosk-model-small-es-0.42', args.contrast, args.guarded)
        print('Model load ms', round((time.perf_counter()-start)*1000), flush=True)
        return score(model, cases, args.overlap)


if __name__ == '__main__':
    raise SystemExit(main())
