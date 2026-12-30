"""Windows regression input only. No sound device, user input or desktop actions."""
import ctypes as ct
import hashlib
from array import array
from pathlib import Path
import sys
import zipfile


def write_commands(cache):
    wheel = cache / 'espeakng_loader-0.2.4-py3-none-win_amd64.whl'
    digest = hashlib.sha256(wheel.read_bytes()).hexdigest()
    if digest != '41f1e08ac9deda2efd1ea9de0b81dab9f5ae3c4b24284f76533d0a7b1dd7abd7':
        raise ValueError('Unexpected fixture dependency')
    with zipfile.ZipFile(wheel) as archive:
        archive.extractall(cache / 'fixture-tools')
    root = cache / 'fixture-tools' / 'espeakng_loader'
    dll = ct.CDLL(str(root / 'espeak-ng.dll'))
    phrases = ('Abre la calculadora.', 'Maximiza el bloc de notas.',
               'Pon un temporizador de cinco minutos.', 'Abre el explorador de archivos.',
               'Novo, abre la calculadora.')
    for index, pcm in enumerate(synthesize(dll, root, phrases)):
        (cache / f'command-{index}.pcm').write_bytes(pcm)


def synthesize(dll, root, phrases, language=b'es', speed=155):
    # Synchronous output to callback, never play through the speakers.
    rate = dll.espeak_Initialize(2, 100, str(root).encode(), 0x8000)
    if not 16000 <= rate <= 48000:
        raise ValueError('Unexpected sample rate')
    callback = ct.CFUNCTYPE(ct.c_int, ct.c_void_p, ct.c_int, ct.c_void_p)
    data = array('h')

    @callback
    def collect(buffer, count, events):
        if buffer and count:
            data.frombytes(ct.string_at(buffer, count * 2))
        return 0

    dll.espeak_SetSynthCallback(collect)
    dll.espeak_Synth.argtypes = [ct.c_char_p, ct.c_size_t, ct.c_uint, ct.c_int, ct.c_uint, ct.c_uint, ct.c_void_p, ct.c_void_p]
    if dll.espeak_SetVoiceByName(language) != 0:
        raise ValueError('Spanish voice unavailable')
    dll.espeak_SetParameter(1, speed, 0)
    for phrase in phrases:
        del data[:]
        text = phrase.encode()
        if dll.espeak_Synth(text, len(text) + 1, 0, 1, 0, 1, None, None) != 0:
            raise ValueError('Fixture generation failed')
        if not rate // 2 <= len(data) <= rate * 8:
            raise ValueError('Unexpected test duration')
        pcm = array('h')
        for n in range(len(data)*16000//rate):
            i, fraction = divmod(n * rate, 16000)
            a, b = data[i], data[min(i+1,len(data)-1)]
            pcm.append(round(a + (b-a)*fraction/16000))
        yield pcm.tobytes()
    dll.espeak_Terminate()


if __name__ == '__main__':
    write_commands(Path(sys.argv[1]).resolve())
