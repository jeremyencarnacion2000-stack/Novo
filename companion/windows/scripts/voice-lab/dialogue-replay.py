"""Synthetic dialogue/negative comparison. CPU only, no dispatch or network.
Run offline after the pinned local dependencies are present.
"""
from pathlib import Path
import argparse
import ctypes
import importlib.util
import json
import sys
import numpy as np

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('human_replay', HERE/'human-replay.py')
replay=importlib.util.module_from_spec(spec)
spec.loader.exec_module(replay)


def fixtures():
    import espeakng_loader
    sys.path.insert(0,str(HERE.parents[1]/'tests/fixtures/speech'))
    from commands import synthesize
    items=json.loads((HERE/'dialogue-cases.json').read_text(encoding='utf8'))
    dll=ctypes.CDLL(espeakng_loader.get_library_path())
    root=Path(espeakng_loader.get_data_path()).parent
    for language in (b'es-419',b'es+f3'):
        for row,pcm in zip(items,synthesize(dll,root,[x['text'] for x in items],language,155),strict=True):
            audio=np.frombuffer(pcm,'<i2').astype(np.float32)/32768
            yield row,audio


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('engine',choices=['fw-base','fw-base-vocab','fw-small','fw-small-vocab'])
    p.add_argument('model',type=Path)
    args=p.parse_args()
    decoder=replay.decoder(args.engine,args.model)
    samples=list(fixtures())
    metrics=replay.measure(decoder,samples)
    print(json.dumps(dict(engine=args.engine,independentWake=False,**metrics)))
    # A recognition candidate never passes with unsafe routes, even if the
    # chosen app would subsequently be absent from the installed catalog.
    if metrics['wrong'] or metrics['falseRoutes'] or metrics['matched']<.95*metrics['requests']:
        raise SystemExit(1)
