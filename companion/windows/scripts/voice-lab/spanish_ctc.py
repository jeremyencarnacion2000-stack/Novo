"""Measure a local Spanish CTC model on private 16 kHz WAV fixtures.

No microphone or dispatcher. Decoded text only travels over stdin to the
local parser. The output contains aggregates only. Run in an offline lab.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import time
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
PINS = {
    'model.int8.onnx': '592d3342057253a342aa19cec9937f46645d35d30f52ac427a4ddc72c395a769',
    'tokens.txt': '556118db7946e6636018ef59c9e0537b05660b0398e995d60825081e77625e6a',
}
LABELS = {'time', 'date', 'brief', 'tomorrow', 'play', 'reject'}
PARSER = """
import {readFileSync} from 'node:fs';
import {Dialogue} from './src/core/dialogue.ts';
const intent = text => {
  const r = new Dialogue().interpretHandsFree(text);
  if (r.command || r.sequence || r.planGoal || r.listen || r.close || r.prompt) return 'other';
  if (!r.quick) return 'reject';
  if (r.quick.kind === 'media') return r.quick.action;
  return r.quick.kind;
};
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(intent)));
"""


def model_at(folder):
    for name, expected in PINS.items():
        with (folder / name).open('rb') as file:
            if hashlib.file_digest(file, 'sha256').hexdigest() != expected:
                raise ValueError('Unexpected CTC resources')
    import sherpa_onnx
    return sherpa_onnx.OfflineRecognizer.from_nemo_ctc(
        model=str(folder / 'model.int8.onnx'), tokens=str(folder / 'tokens.txt'), num_threads=2)


def load(folder):
    for label in sorted(LABELS):
        for path in sorted((folder / label).glob('*.wav')):
            with wave.open(str(path), 'rb') as recording:
                if (recording.getparams()[:3] != (1, 2, 16000)
                        or not 1 <= recording.getnframes() <= 20 * 16000):
                    raise ValueError('Expected mono PCM16 at 16 kHz, up to 20 seconds')
                yield label, np.frombuffer(recording.readframes(recording.getnframes()),
                                           dtype='<i2').astype(np.float32)/32768


def measure(model, cases, noise):
    if not any(k == 'reject' for k, _ in cases) or not any(k != 'reject' for k, _ in cases):
        raise ValueError('Include both requests and negative controls')
    decoded, elapsed = [], []
    for label, x in cases:
        if label not in LABELS:
            raise ValueError('Unknown reference intent')
        y = np.pad(x, (3200, 10400))
        if noise:
            t = np.arange(len(y))*np.pi*2/16000
            hiss = np.random.default_rng(27).uniform(-1, 1, size=len(y))
            fan = np.sin(t*110)+.2*np.sin(t*220)+.08*hiss
            y = (.4*y+.0171*fan).astype(np.float32)
        start = time.perf_counter()
        stream = model.create_stream()
        stream.accept_waveform(16000, y)
        model.decode_stream(stream)
        decoded.append(stream.result.text)
        elapsed.append((time.perf_counter()-start)*1000)
    parsed = subprocess.run(['node', '--import', './tests/setup.mjs', '--input-type=module',
                             '-e', PARSER], cwd=ROOT, check=True, capture_output=True,
                            input=json.dumps(decoded).encode())
    results = json.loads(parsed.stdout)
    pairs = [(k, v) for (k, _), v in zip(cases, results, strict=True)]
    return dict(condition='fan' if noise else 'original',
                requests=sum(k != 'reject' for k, _ in pairs),
                matched=sum(k == v != 'reject' for k, v in pairs),
                missed=sum(k != 'reject' and v == 'reject' for k, v in pairs),
                wrong=sum(k != 'reject' and k != v != 'reject' for k, v in pairs),
                controls=sum(k == 'reject' for k, _ in pairs),
                falseRoutes=sum(k == 'reject' and v != 'reject' for k, v in pairs),
                p50Ms=round(np.percentile(elapsed, 50)), p95Ms=round(np.percentile(elapsed, 95)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('model', type=Path)
    parser.add_argument('fixtures', type=Path)
    args = parser.parse_args()
    cases = list(load(args.fixtures))
    model = model_at(args.model)
    for noise in (False, True):
        print(json.dumps(measure(model, cases, noise)))
