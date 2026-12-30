"""Lab only. Local 16 kHz mono PCM, one shared model, one decoder per turn.
No microphone, network, OS actions or partial-result dispatch.
"""
import json
import time
from pathlib import Path

import numpy as np
import vosk

HERE = Path(__file__).resolve().parent


def coverage(samples, words):
    # Missing speech before/after a high-confidence span can reverse its meaning.
    # Compare word timestamps against high-pass energy in 20 ms frames.
    if not words:
        return False
    delta = np.diff(samples.astype(float))
    levels = np.sqrt(np.mean(delta[:len(delta)//320*320].reshape(-1, 320)**2, axis=1))
    if not len(levels):
        return False
    low, high = np.quantile(levels, [.10, .95])
    active = np.flatnonzero(levels > max(.00065, 3*low, .025*high))
    if not len(active):
        return False
    start = 1000*words[0]['start'] - 20*active[0]
    tail = 20*(active[-1]+1) - 1000*words[-1]['end']
    gaps = [1000*(b['start']-a['end']) for a, b in zip(words, words[1:])]
    return bool(max(start, tail, *gaps) <= 120)


class CommandLab:
    def __init__(self, path, contrast=False):
        vosk.SetLogLevel(-1)
        self.model = vosk.Model(str(path))
        self.grammar = (HERE/'grammar.json').read_text(encoding='utf8')
        phrases = json.loads(self.grammar)
        self.variant = None
        if contrast:
            extra = json.loads((HERE/'rivals.json').read_text(encoding='utf8'))
            phrases = list(dict.fromkeys(phrases+extra))
            self.variant = json.dumps(phrases, ensure_ascii=False)
        for phrase in phrases:
            for word in phrase.split():
                if word != '[unk]' and self.model.vosk_model_find_word(word) < 0:
                    raise ValueError(f'Unsupported grammar word: {word}')

    def decode(self, samples, restricted):
        started = time.perf_counter()
        grammar = self.grammar if restricted else self.variant
        options = [grammar] if grammar else []
        decoder = vosk.KaldiRecognizer(self.model, 16000, *options)
        if grammar:
            decoder.SetWords(True)
        data = (np.clip(samples, -1, 1)*32767).astype('<i2').tobytes()
        parts = []
        # Replay in 100 ms buffers without sleeping. Keep ALL endpoint segments.
        for offset in range(0, len(data), 3200):
            if decoder.AcceptWaveform(data[offset:offset+3200]):
                parts.append(json.loads(decoder.Result()))
        last = time.perf_counter()
        parts.append(json.loads(decoder.FinalResult()))
        words = [w for part in parts for w in part.get('result', [])]
        text = ' '.join(part['text'] for part in parts).strip()
        if not restricted:
            end = time.perf_counter()
            return dict(openText=text, openMs=round((end-started)*1000, 1),
                        openFinalMs=round((end-last)*1000, 1))
        confident = (bool(words) and text.split() == [w['word'] for w in words]
                     and all(.90 <= w['conf'] <= 1 for w in words))
        aligned = confident and coverage(samples, words)
        end = time.perf_counter()
        return dict(text=text, confident=confident, aligned=aligned,
                    ms=round((end-started)*1000, 1), finalMs=round((end-last)*1000, 1))

    def replay(self, samples):
        result = self.decode(samples, True)
        # A restricted vocabulary can hallucinate an in-scope noun. Use a second
        # decoding of the whole utterance, as a veto only. Neither version is independent evidence of a wake.
        if result['aligned'] and result['text'].startswith((
                'abre ', 'minimiza ', 'maximizar ', 'restaura ', 'enfoca ',
                'pausa ', 'reanuda ', 'pon ', 'novo ')):
            result.update(self.decode(samples, False))
        return result
