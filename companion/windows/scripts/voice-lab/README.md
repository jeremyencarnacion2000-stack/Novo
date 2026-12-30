# Spanish hands-free replay

**Research only. Both candidates failed.** Nothing here is bundled, listens on a
microphone or dispatches commands. The Windows app continues to use Whisper.
Manual drafts bypass the new hands-free parser. Wi-Fi changes still use review.

## What was measured

Linux CPU, Python 3.12, Node 24. Vosk small-es-0.42 loaded once, fresh decoder
per utterance, 100 ms input buffers. Each candidate first uses a restricted
grammar with unknown words and distractors. Word confidence must reach 0.90
throughout. A 20 ms energy check rejects more than 120 ms of uncovered speech
before, between or after recognized words. The second decoder can only veto.
The default decoder has an open vocabulary. The contrast variant adds competing
phrases to the first vocabulary. Both use the same acoustic model and can agree
on the same mistake. The scorer compares actual Dialogue intents with fixed
action, app, wake-prefix and duration labels. Deferrals count as misses.

| Second decoder | Correct / 200 | Deferred | Wrong action on a command | False actions / 392 | Command p50 / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Expanded vocabulary | 194 | 6 | 0 | 4 | 213 / 301 ms |
| Open vocabulary | 136 | 64 | 0 | 0 | 525 / 788 ms |

The first decoder alone matched 50 negatives. Alignment reduced that to 10.
Both bounded vocabularies still turned “A ver la calculadora” into “abre la
calculadora” and “pausa el televisor” into “pausa el temporizador”, in both
conditions. Never drop the open-vocabulary check on the basis of recall alone.
The open decoder often returns “no hubo” for “Novo”. Do not map one to the other.

These are sums of per-clip decoder times measured in separate passes on cached
PCM. System load varied. Timing excludes model loading, waiting for speech to
end, wake detection, Windows scheduling, execution, TTS and any fallback.
The capture gate in 0.2.26 still needs 1.2 s of quiet in a standalone turn.

As a separate diagnostic, on the 60 development commands, whisper.cpp 1.9.5
Base q5_1 with Silero, 3 CPU threads, Spanish, the desktop vocabulary and the
unprompted retry produced 44/60 normalized matches. Replaying those transcripts
through the hands-free parser brought correct intents from 44 to 51. That
change handles “block de notas” and “minimisa” in specific complete commands.
It does not change the audio recognizer. The Vosk benchmark below only scores
the two experimental paths. Neither is enabled in the product.

## Replaying the experiment

Run from companion/windows in an isolated Python environment with the packages
from scripts/voice-lab/requirements.txt and the normal Node test dependencies.
Place these three pinned assets in an external directory. The runner verifies
their SHA-256 hashes and extracts only into a temporary directory.

- [Spanish model](https://alphacephei.com/vosk/models/vosk-model-small-es-0.42.zip) as vosk.zip
- [Kokoro model and voices](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) as kokoro-v1.0.int8.onnx and voices-v1.0.bin

For the negative read-speech control use the [FLEURS dataset](https://huggingface.co/datasets/google/fleurs)
from Google, CC BY 4.0, es_419 test partition. Take the first 32 recordings
lasting 2 to 9 seconds in dataset order, saving the original WAVs as 0.wav
through 31.wav. The runner resamples in memory. No dataset audio is in Git.
These clips test rejection of unrelated speech only.

```sh
python scripts/voice-lab/replay.py /path/to/assets --fleurs /path/to/fleurs
python scripts/voice-lab/replay.py /path/to/assets --fleurs /path/to/fleurs --contrast
```

The other 560 cases are synthetic. Three Kokoro voices at three speaking rates
cover 80 phrases each and eSpeak es-419 adds 40. Each runs clean and with a
deterministic simulated fan. This is a regression set used during development.
It cannot establish accuracy for a particular speaker, accent or device.

Provisional development gate per group and condition: at least 95% correct,
zero wrong or false actions, warm command p95 at most 400 ms. Missing public
controls or a failed gate return a nonzero status. No score promotes a build.
Before shipping, use new human command recordings, repeated wake cycles and
end-of-speech to verified-action timings on representative Windows hardware.
