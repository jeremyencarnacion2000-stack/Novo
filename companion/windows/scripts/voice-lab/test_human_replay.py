import importlib.util
from pathlib import Path
import unittest

import numpy as np

spec = importlib.util.spec_from_file_location('human_replay', Path(__file__).with_name('human-replay.py'))
replay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(replay)


class HumanReplayTests(unittest.TestCase):
    def test_exact_wake_independent_context_and_false_actions(self):
        texts=iter(['Novo, abre el bloc de notas','Novo, ciérralo','nuevo abre Chrome',
                    'alguien dijo Novo abre Chrome','Novo abre Codex', 'Novo abre calculadora'])
        cases=[dict(expect='open:notepad'),dict(expect='inspect:notepad:close-review',context='notepad'),
               dict(expect='defer'),dict(expect='defer'),dict(expect='open:codex'),dict(expect='defer')]
        rows=[(row,np.zeros(3200,dtype=np.float32)) for row in cases]
        result=replay.measure(lambda _:next(texts),rows)
        self.assertEqual(result['requests'],3)
        self.assertEqual(result['matched'],3)
        self.assertEqual(result['controls'],3)
        self.assertEqual(result['falseRoutes'],1)
        self.assertEqual(result['wrong'],0)

    def test_close_never_infers_context(self):
        row=dict(expect='defer')
        result=replay.measure(lambda _: 'Novo ciérralo',[(row,np.zeros(3200,dtype=np.float32))])
        self.assertEqual(result['falseRoutes'],0)

    def test_full_action_and_duration_must_match(self):
        texts=iter(['Novo pon un temporizador de diez minutos',
                    'Novo pausa la música', 'Novo abre el bloc de notas y minimízalo'])
        cases=[(dict(expect=label),np.zeros(3200,dtype=np.float32)) for label in
               ('quick:focus:5','quick:media:play','open:notepad')]
        result=replay.measure(lambda _:next(texts),cases)
        self.assertEqual(result['matched'],0)
        self.assertEqual(result['wrong'],3)

    def test_noise_variant_preserves_length_and_is_deterministic(self):
        x=(.04*np.sin(np.arange(16000)*.12)).astype(np.float32)
        a=replay.fan_variant(x,15,0)
        b=replay.fan_variant(x,15,0)
        c=replay.fan_variant(x,5,0)
        np.testing.assert_array_equal(a,b)
        self.assertEqual(a.shape,x.shape)
        self.assertGreater(np.linalg.norm(c-x),np.linalg.norm(a-x))
        self.assertLessEqual(np.max(np.abs(c)),1)

if __name__=='__main__':
    unittest.main()
