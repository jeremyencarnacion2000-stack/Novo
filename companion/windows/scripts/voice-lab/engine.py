"""Lab only. Local 16 kHz mono PCM, one shared model, one decoder per turn.
No microphone, network, OS actions or partial-result dispatch.
"""
import json
import math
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



def speech_coverage(samples, words):
    """Candidate only: permit actual quiet pauses, never omitted voiced audio.

    No effect on the existing guard unless explicitly requested by an offline
    replay. Count high-pass active frames outside the timestamped words,
    including the interior of a pause. Reject non-finite and invalid bounds.
    """
    if not words or len(samples) < 321 or not np.all(np.isfinite(samples)):
        return False
    delta = np.diff(samples.astype(float))
    levels = np.sqrt(np.mean(delta[:len(delta)//320*320].reshape(-1, 320)**2, axis=1))
    low, high = np.quantile(levels, [.10, .95])
    active = levels > max(.00065, 3*low, .025*high)
    if not active.any():
        return False
    centers = np.arange(len(levels))*.020+.010
    covered = np.zeros(len(levels), dtype=bool)
    previous = 0.
    for word in words:
        start, end = word['start'], word['end']
        if not (np.isfinite(start) and np.isfinite(end) and previous <= start < end <= len(samples)/16000+.040):
            return False
        covered |= (centers >= start-.030) & (centers <= end+.030)
        previous = end
    return bool(np.count_nonzero(active & ~covered)*20 <= 120 and (active & covered).any())


def confident_words(text, words, corroboration=False):
    if not words or text.split() != [w['word'] for w in words]:
        return False
    if all(.90 <= w['conf'] <= 1 for w in words):
        return True
    # Only the experimental path can defer a weak connector to the second
    # decoder. A single uncertain action, unit, duration, wake or noun fails.
    return (corroboration and
            all((.60 if w['word'] in {'el', 'la', 'de'} else .90) <= w['conf'] <= 1
                for w in words) and
            sum(math.log(w['conf']) for w in words) >= len(words)*math.log(.90))


def verb_check(model, samples, wake_end):
    offset = max(0, int(16000*wake_end))
    prefix = samples[offset:offset+16000]
    decoder = vosk.KaldiRecognizer(model, 16000)
    decoder.AcceptWaveform((np.clip(prefix, -1, 1)*32767).astype('<i2').tobytes())
    return json.loads(decoder.FinalResult())['text']


class CommandLab:
    def __init__(self, path, contrast=False, guarded=False, speech_only_alignment=False):
        vosk.SetLogLevel(-1)
        self.model = vosk.Model(str(path))
        self.grammar = (HERE/'grammar.json').read_text(encoding='utf8')
        phrases = json.loads(self.grammar)
        self.variant = None
        self.guarded = guarded
        self.speech_only_alignment = speech_only_alignment
        if contrast or guarded:
            extra = json.loads((HERE/'rivals.json').read_text(encoding='utf8'))
            if guarded:
                extra.extend(json.loads((HERE/'competitors.json').read_text(encoding='utf8')))
            phrases = list(dict.fromkeys(phrases+extra))
            self.variant = json.dumps(phrases, ensure_ascii=False)
        for phrase in phrases:
            for word in phrase.split():
                if word != '[unk]' and self.model.vosk_model_find_word(word) < 0:
                    raise ValueError(f'Unsupported grammar word: {word}')

    def decode(self, samples, restricted, *, corroboration=False, on_open=None):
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
            elif on_open and 16000 <= offset+3200 <= 22400:
                partial = json.loads(decoder.PartialResult()).get('partial', '')
                if partial.split()[:1] == ['abre']:
                    on_open()
                    on_open = None
        last = time.perf_counter()
        parts.append(json.loads(decoder.FinalResult()))
        words = [w for part in parts for w in part.get('result', [])]
        text = ' '.join(part['text'] for part in parts).strip()
        if not restricted:
            end = time.perf_counter()
            return dict(openText=text, openMs=round((end-started)*1000, 1),
                        openFinalMs=round((end-last)*1000, 1))
        confident = confident_words(text, words, corroboration)
        check = speech_coverage if self.speech_only_alignment else coverage
        aligned = confident and check(samples, words)
        end = time.perf_counter()
        return dict(text=text, confident=confident, aligned=aligned,
                    weakConnector=confident and any(w['conf'] < .90 for w in words),
                    wakeEnd=words[0]['end'] if aligned and text.startswith('novo ') else 0,
                    ms=round((end-started)*1000, 1), finalMs=round((end-last)*1000, 1))

    def replay(self, samples):
        result = self.decode(samples, True)
        # A restricted vocabulary can hallucinate an in-scope noun. Use a second
        # decoding of the whole utterance, as a veto only. Neither version is independent evidence of a wake.
        if result['aligned'] and result['text'].startswith((
                'abre ', 'minimiza ', 'maximizar ', 'restaura ', 'enfoca ',
                'pausa ', 'reanuda ', 'pon ', 'novo ')):
            result.update(self.decode(samples, False))
        # An unrestricted prefix can veto a launch, never authorize one.
        # Both full passes still include any wake, negation and trailing clause.
        if self.guarded and result['aligned'] and result['text'].startswith(('abre ', 'novo abre ')):
            started = time.perf_counter()
            result['verb'] = verb_check(self.model, samples, result['wakeEnd'])
            result['verbMs'] = round((time.perf_counter()-started)*1000, 1)
        return result

    def overlap(self, samples, pool):
        """Two full passes on separate recognizers. Speculation never emits a command."""
        if not self.guarded:
            raise ValueError('Guarded grammar required')
        started = time.perf_counter()
        alternative = pool.submit(self.decode, samples, False)
        prefix = None

        def prepare_verb():
            nonlocal prefix
            prefix = pool.submit(verb_check, self.model, samples, 0)

        try:
            result = self.decode(samples, True, corroboration=True, on_open=prepare_verb)
            if result['aligned'] and result['text'].startswith(('abre ', 'novo abre ')):
                if prefix is not None and result['wakeEnd'] == 0:
                    result['verb'] = prefix.result()
                else:
                    result['verb'] = verb_check(self.model, samples, result['wakeEnd'])
            result.update(alternative.result())
            if result['weakConnector'] and result['text'] != result['openText']:
                result['aligned'] = False
        finally:
            for job in (alternative, prefix):
                if job is not None and not job.cancel():
                    job.result()
        result['wallMs'] = round((time.perf_counter()-started)*1000, 1)
        return result
