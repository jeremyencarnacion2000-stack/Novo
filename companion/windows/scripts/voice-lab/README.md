# Spanish hands-free replay

**Research only. No candidate has passed the full gate.** Nothing here is bundled, listens on a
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

The initial set includes 560 synthetic cases. Three Kokoro voices at three speaking rates
cover 80 phrases each and eSpeak es-419 adds 40. Each runs clean and with a
deterministic simulated fan. This is a regression set used during development.
It cannot establish accuracy for a particular speaker, accent or device.

Provisional development gate per group and condition: at least 95% correct,
zero wrong or false actions, warm command p95 at most 400 ms. Missing public
controls or a failed gate return a nonzero status. No score promotes a build.
Before shipping, use new human command recordings, repeated wake cycles and
end-of-speech to verified-action timings on representative Windows hardware.

## Guarded replay and desktop preparation

Run the same command with `--guarded` instead of `--contrast`. This adds
alternative objects, verbs and modifiers to the second decoder. For app
launches an open-vocabulary decoder checks up to the first second of the
command for the verb. A recognized wake prefix is skipped only for this
extra veto. Both whole-utterance passes still check the prefix. The lab does
not simulate SAPI or authorize wake from this result.

The additional eSpeak es+f3 challenge contains 10 commands and 30 negatives,
each clean and with the same simulated fan. It was introduced after designing
the vocabulary. A replay using cached Kokoro PCM and regenerated eSpeak input
produced the following counts. Repeated decoding can vary near a confidence
threshold. Run the full suite on the same inputs when comparing revisions.

| Group | Correct | Deferred | Wrong action | Negative clips | False actions |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original command sets | 189 | 11 | 0 | 360 | 0 |
| Additional synthetic voice | 4 | 16 | 0 | 60 | 0 |
| FLEURS read speech | — | — | — | 32 | 0 |

The earlier run with the additional voice evaluated first accepted 5/20 in
that group. The two complete runs rejected all 452 negatives. Warm command
processing in the second run measured 241 ms median and 556 ms p95 across 220
synthetic commands. The new controls catch previous false launches at the cost
of more misses, especially on eSpeak. Both the accuracy and latency gates
still block promotion. Human command validation on Windows remains outstanding.

The Windows change is separate. On a hands-free turn with fresh microphone
capture, the verifier starts hashing the bundled models after waveInStart.
Files stay open without write/delete sharing until decoding has finished.
Executable and DLL hashes are checked after capture. The optional Small model
keeps its own checks. A failed capture cancels and joins the verification job.
Manual input, combined wake audio and failed thread creation use synchronous
verification. No user audio or model state crosses turns.

In a separate Linux release-mode harness with the pinned resources, five
iterations compared synchronous verification against a simulated 1.2 s
capture. Median verification on the critical path was 147 ms synchronous
and 14 ms after overlap. This measures only remaining file verification.
On Windows, compare `resourceValidationMs` with native total time.
`modelPreflightMs` overlaps capture and must not be added to the total.

## Parallel replay

Run the same replay with `--overlap` instead of `--guarded`. Two decoders
share the acoustic model but own separate recognizers. Only a final result
can reach the scorer. An early "abre" may queue the launch veto. A wake
prefix requires recalculating that veto after the final wake boundary.
A low-confidence article or "de" requires exact agreement across the entire
utterance, a 0.60 floor and a 0.90 geometric mean. Action words, nouns,
numbers and the wake still require 0.90 individually. Run the guard tests
with `python scripts/voice-lab/test_engine.py`.

Linux CPU replay accepted 194 of 220 intended commands, deferred 26 and
matched none of 452 negatives. Median elapsed decoder time was 127 ms
and p95 was 434 ms. Only 6 of 20 transfer commands passed. These results
block promotion. The parallel measurement includes all outstanding work
and is not the sum of worker times. The engine never dispatches commands.

The Windows validation job also runs the pinned Whisper executable against
five synthetic waveforms on Base with and without the desktop vocabulary
and on Small with that vocabulary. It logs these synthetic results and checks the
first pass before confidence filtering or retry, without microphone capture,
conditioning, real wake detection or execution. The job tests that the engine
runs. A successful job does not imply that every intent matched.

## Offline Spanish FastConformer comparison

This candidate stays outside the app and installer. It reads only local WAV
fixtures. Use Python 3.12, NumPy and sherpa-onnx 2.0.4 in an isolated offline
environment. Supply model.int8.onnx and tokens.txt from the
[pinned Spanish CTC conversion](https://huggingface.co/krut42/voice-fastconformer-es-ctc-int8/tree/d7694ab533e189621361a30deb701f189abc7568).
NVIDIA's Spanish FastConformer is licensed under CC BY 4.0. OpenVoiceOS
exported the model and the Slyshno project quantized the graph to INT8.
The runner verifies both files before loading. No weights are redistributed.

Group consented PCM16 mono 16 kHz clips under time, date, brief, tomorrow,
play and reject directories outside the repository. Include at least one
request and one control. From companion/windows run
`python scripts/voice-lab/spanish_ctc.py MODEL_DIRECTORY FIXTURE_DIRECTORY`.
The comparison adds a deterministic simulated fan to each recording in
memory, retains no transcripts, and never calls the desktop executor.
A request counts as matched only when the hands-free parser returns its
reference intent. A clarification counts as a miss for requests and as
abstention for controls. A reported false route includes plans and commands,
even if Windows would later reject the target. Latency excludes loading,
capture, parsing, speech synthesis and execution. There is no wake detector
in this comparison. Use a separate unseen set to evaluate generalization.

## Private human-command replay (no dispatch)

Use a consented, local PCM16 16 kHz mono WAV and an external JSON manifest
of non-overlapping utterance windows. Keep both outside Git; do not upload
human audio to CI or a speech provider. Each case records the expected
intent, and may specify a verified previous app ID (only to test contextual
routing). Example schema:

```json
[
  {"start_ms":0,"end_ms":2500,"expect":"open:notepad"},
  {"start_ms":3000,"end_ms":5500,"expect":"inspect:notepad:close-review","context":"notepad"},
  {"start_ms":6000,"end_ms":8000,"expect":"defer"}
]
```

The sample timestamps above are illustrative. The "defer" cases must cover
negations, non-wake speech, competing app names, silence, media audio and
"nuevo" versus "Novo". Default wake policy requires an exact leading Novo
token; set `"wake": false` only for a separately validated active session.
The reviewed close intent targets a unique observed Close button; it must
not force-close a process, discard edits, dismiss a save prompt, or execute
without the existing control review. The UI and native permission checks
remain unchanged.

```sh
python scripts/voice-lab/human-replay.py vosk-guarded MODEL_DIR INPUT.wav MANIFEST.json
python scripts/voice-lab/human-replay.py vosk-speech-gaps MODEL_DIR INPUT.wav MANIFEST.json
python scripts/voice-lab/human-replay.py ctc MODEL_DIR INPUT.wav MANIFEST.json
python scripts/voice-lab/human-replay.py moonshine-small MODEL_DIR INPUT.wav MANIFEST.json
python scripts/voice-lab/test_human_replay.py
python scripts/voice-lab/test_engine.py
```

The speech-gap candidate allows a quiet interword pause but still rejects
more than 120 ms of uncovered active signal. It does not alter the default
guard, lower word confidence, infer a wake from phonetics, or run any command.
Repeat the full guarded negative suite before considering adoption.

Third-party offline comparisons require separately verified model assets and
licenses: `moonshine-voice==0.1.6` with the Spanish tiny/small streaming
models `quantized_26_08_24` (upstream [model documentation](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md);
the evaluated package emits an older non-commercial warning, so distribution
licensing must be reverified), or `sherpa-onnx==2.0.4` with
[NVIDIA Parakeet TDT v3 INT8](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-transducer/nemo-transducer-models.html).
No models are added to the installer. Other than the guarded Vosk variants,
the replay measures raw recognizer-to-parser routing only. A plausible
transcript is not a validated wake detector, and a routed app name is not a
verified installed app or an executed action. The tool emits counts and
decoder latency, not recording content or transcripts.

**Promotion remains blocked** until independent human command and rejection
sets meet the earlier accuracy/latency gate and the real Windows capture,
wake, action receipts and reply pipeline pass on representative hardware.
Do not optimize thresholds solely against a single speaker's test clip.

## Hybrid recognition experiment: explicit, bounded cloud fallback

`hybrid-voice.mjs` is a test-only consent/capture boundary. It has no
network destination, credentials, recorder, settings access or executor.
The mock tests cover off-by-default consent, exact native wake
receipt, a single bounded command clip, stale or mismatched sessions,
cancellation/revocation races, invalid responses and a never-settling
provider. A positive result is a non-executable transcription candidate.

The current web feature POSTs audio to `/api/ai/transcribe`, authenticated
by a NextAuth user session; `lib/whisper.ts` sends it to OpenAI's
`whisper-1` in Spanish. The Companion currently uses a separate
device/OAuth authorization model; its cloud mode uses Web Speech for manual
dictation, while SAPI local wake and the native local capture path are
distinct. Reusing the authenticated web endpoint unmodified, granting
voice upload via a broad chat permission, or streaming continuously would
be incorrect.

The next integration must be separately opt-in, with an explicit account
and device-bound voice transcription scope, a server-side kill switch off
by default, bounded PCM or a validated WAV, no background audio preceding
the trusted wake, and no audio retention or logging. Enforce the byte limit
during streaming, verify the active device/grant and rate limit before
calling the provider, and check the same authorization after the response.
Do not place server keys in the Companion. The native capture must cancel
on pause, lock, playback or revoked consent; the client must discard stale
results (a network cancellation cannot retract already transmitted audio).
The local detector, actual audio capture, provider performance and
execution receipts are separate gates and have not been validated by this
mock. Do not enable a network destination or ship the experiment as-is.

Run `node --test tests/hybrid-voice-lab.test.mjs`. No recording, API call,
window control or charge occurs in these tests.

## Faster Whisper CPU comparison and repeated conversation

The private replay accepts `fw-base`, `fw-base-vocab`, `fw-small`, and
`fw-small-vocab` with faster-whisper 1.2.1. The local CTranslate2 models
from [Systran Base](https://huggingface.co/Systran/faster-whisper-base)
and [Systran Small](https://huggingface.co/Systran/faster-whisper-small/tree/536b0662742c02347bc0e980a01041f333bce120)
are pinned by all four model file digests in the replay source. No
installer or desktop runtime loads them. The model stays loaded across
cases, uses two CPU threads, a new transcription per clip, Spanish,
INT8 and no preceding transcript. Base uses beam width three; Small
uses greedy decoding. The vocabulary option contains Novo and three
application names. This can improve recognition of names, but it can
also bias a non-wake phrase into Novo. In particular, exact transcription
of the word Novo with this option **cannot establish activation**.
Use a separately validated native wake receipt, and keep both variants
out of automatic dispatch until negative and independent live tests pass.

Run the same isolated lab with `python scripts/voice-lab/dialogue-replay.py
fw-small-vocab MODEL_DIRECTORY` for 20 positive and 40 rejection clips
from two synthetic voices. It tests exact wake spelling, negation,
competing wake words, previous-app close review, formal speech, and
duration. The runner returns failure for any wrong/false route or less
than 95% correct; latency excludes audio capture and execution. No real
user waveform or transcription is included in the repository.

The production wake worker now respects the configured Spanish/English
language. It only loads the combined recognition grammar when the
installed SAPI language matches the selected speech language, otherwise
it uses standalone activation. The combined grammar allows up to
1250 ms ambiguous silence to accommodate a pause after Novo; ordinary
end silence is 650 ms. Standalone and stop-only timing is unchanged.
This is a deliberate latency/continuation trade-off for human pauses.
The Windows CI probes only synthetic WAVs and reports misses or absent
recognizers as diagnostics. It does not test a microphone or prove
repeated physical activation. The connected-desktop tests exercise
two complete wake, reply, follow-up silence and re-arm cycles, plus
manual dictation and a no-model conversation re-prompt.

### Evaluation results (private consented recording)

The recorded four Spanish requests were user-confirmed: two app launches,
a third app launch, and a contextual close review. Only aggregate results
are recorded here; no original audio, excerpts, transcripts, or reference
timestamps are included. Linux CPU inference only, warm model, two threads.

| Candidate / condition | Correct intents | Decoder p50 / p95 |
| --- | ---: | ---: |
| Faster Whisper Base, no vocabulary | 0 / 4 | Not reported |
| Faster Whisper Base, names | 3 / 4 | 928 / 996 ms |
| Faster Whisper Small, names | 4 / 4 | 2319 / 3149 ms |
| Faster Whisper Small, names, simulated fan +15 dB | 4 / 4 | 2774 / 3117 ms |
| Faster Whisper Small, names, simulated fan +5 dB | 2 / 4 | 2555 / 2831 ms |

Append `--fan-snr 15` or `--fan-snr 5` to the private human replay
command to reproduce the deterministic interference in memory. These
levels refer to the 90th percentile of 20 ms frame RMS, not measured
original SNR. Timings vary with CPU load; they exclude endpointing,
execution and TTS. The original recording contains the wake and command;
the hinted wake must not be treated as independently detected. In another
diagnostic, approximate post-wake-only slices with the Novo hint removed
matched only 2/4. This is not a continuous-capture benchmark.

The Small vocabulary configuration transferred poorly to the 60 synthetic
dialogue cases: 1/20 correct requests, 18 deferred, one incorrect route,
4/40 false routes (all evaluation-only, never executed). The Windows CI
synthetic first-pass diagnostics measured Base 0/5, unprompted Base 0/5
and Small 2/5. The Windows wake probe identified a Spanish request
falling back to standalone wake on an available English recognizer, and
matched 0/3 synthetic activation probes. CI success confirms runnable
code, not accuracy. **Neither model nor wake is cleared for release.**

The hybrid mock now retains wake receipt IDs only until their fixed
validity window expires, rejects nonmonotonic/invalid clocks before sending,
and preserves the active request when a duplicate or malformed receipt
arrives. Tests include 1100 successive re-arms and cancellation failures.
This is transport-state validation only, not measured acoustic activation.
