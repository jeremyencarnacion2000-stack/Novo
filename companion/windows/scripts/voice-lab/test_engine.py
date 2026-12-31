import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from engine import CommandLab, confident_words, coverage, speech_coverage
import numpy as np


class GuardTests(unittest.TestCase):
    def test_only_weak_connectors_can_be_deferred(self):
        def check(text, scores, experimental=True):
            words = [dict(word=w, conf=c) for w, c in zip(text.split(), scores)]
            return confident_words(text, words, experimental)

        self.assertTrue(check('abre la calculadora', [1, .80, 1]))
        self.assertFalse(check('abre la calculadora', [1, .80, 1], False))
        self.assertFalse(check('abre la calculadora', [1, .60, 1]))
        self.assertFalse(check('abre la calculadora', [.89, 1, 1]))
        self.assertFalse(check('novo abre la calculadora', [.85, 1, 1, 1]))
        self.assertFalse(check('pon cinco minutos', [1, .87, 1]))
        self.assertFalse(check('abre la calculadora', [1, 1]))
        self.assertFalse(check('abre la calculadora', [1, float('nan'), 1]))

    def test_quiet_pause_candidate_preserves_voiced_omissions(self):
        # Two recognized bursts separated by a real 400 ms pause.
        samples = np.zeros(16000, dtype=np.float32)
        t = np.arange(16000)/16000
        wav = .04*np.sin(2*np.pi*900*t)
        samples[1600:4800] = wav[1600:4800]
        samples[11200:14400] = wav[11200:14400]
        words = [dict(start=.1,end=.3),dict(start=.7,end=.9)]
        self.assertFalse(coverage(samples,words))
        self.assertTrue(speech_coverage(samples,words))
        with_omission=samples.copy()
        with_omission[5600:8800]=wav[5600:8800]
        self.assertFalse(speech_coverage(with_omission,words))
        self.assertFalse(speech_coverage(samples,[dict(start=.7,end=.9),dict(start=.1,end=.3)]))
        self.assertFalse(speech_coverage(np.zeros(16000),words))

    @patch('engine.verb_check', side_effect=lambda model, samples, offset: str(offset))
    def test_speculative_prefix_does_not_replace_wake_or_authorize_a_disagreement(self, verb):
        lab = object.__new__(CommandLab)
        lab.model = None
        lab.guarded = True

        def decode(samples, restricted, **opts):
            if not restricted:
                return dict(openText='abre la calculadora')
            opts['on_open']()
            return dict(text='novo abre la calculadora', weakConnector=True, aligned=True, wakeEnd=.42)

        lab.decode = decode
        with ThreadPoolExecutor(max_workers=2) as pool:
            result = lab.overlap([], pool)
        self.assertEqual(result['verb'], '0.42')
        self.assertFalse(result['aligned'])
        self.assertGreaterEqual(result['wallMs'], 0)

    def test_no_parallel_replay_without_guarded_grammar(self):
        lab = object.__new__(CommandLab)
        lab.guarded = False
        with self.assertRaises(ValueError):
            lab.overlap([], None)


if __name__ == '__main__':
    unittest.main()
