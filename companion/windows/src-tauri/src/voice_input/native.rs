use super::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use windows::{
    core::PSTR,
    Win32::{
        Foundation::{CloseHandle, HANDLE, WAIT_FAILED},
        Media::Audio::*,
        System::{
            SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Threading::{CreateEventW, WaitForSingleObject},
        },
    },
};

struct Request {
    id: String,
    cancelled: Arc<AtomicBool>,
    finish: AtomicBool,
    done: AtomicBool,
    reason: Mutex<Option<&'static str>>,
}
#[derive(Default)]
struct Registry {
    active: Option<Arc<Request>>,
    cancelled: VecDeque<String>,
}
fn registry() -> &'static Mutex<Registry> {
    static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(Registry::default()))
}
pub(super) fn active() -> bool {
    registry()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .active
        .is_some()
}
pub(super) fn cancel(id: Option<&str>) {
    let mut state = registry().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(id) = id {
        if !state.cancelled.iter().any(|old| old == id) {
            state.cancelled.push_back(id.into());
        }
        if state.cancelled.len() > 128 {
            state.cancelled.pop_front();
        }
    }
    if let Some(active) = &state.active {
        if id.is_none() || id == Some(active.id.as_str()) {
            active.cancelled.store(true, Ordering::SeqCst);
        }
    }
}
pub(super) fn finish(id: &str) {
    if let Some(active) = &registry().lock().unwrap_or_else(|e| e.into_inner()).active {
        if active.id == id {
            active.finish.store(true, Ordering::SeqCst);
        }
    }
}
pub(super) fn available_memory() -> u64 {
    let mut memory = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut memory) }.is_ok() {
        memory.ullAvailPhys
    } else {
        0
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event<'a> {
    request_id: &'a str,
    state: &'a str,
    text: Option<&'a str>,
    code: Option<&'a str>,
    emitted_at_ms: u64,
    signal: Option<&'static str>,
}
fn emit(
    app: &tauri::AppHandle,
    request: &Request,
    state: &str,
    text: Option<&str>,
    code: Option<&str>,
    signal: Option<&'static str>,
) {
    let _ = app.emit(
        "novo-voice-input",
        Event {
            request_id: &request.id,
            state,
            text,
            code,
            signal,
            emitted_at_ms: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|v| v.as_millis() as u64)
                .unwrap_or(0),
        },
    );
}
fn enabled(app: &tauri::AppHandle) -> bool {
    app.state::<crate::Shared>()
        .settings
        .lock()
        .map(|s| s.voice_input_mode == crate::settings::VoiceInputMode::Local)
        .unwrap_or(false)
}
pub(super) fn start(
    app: tauri::AppHandle,
    id: String,
    clip: Option<Vec<i16>>,
    hands_free: bool,
) -> Result<(), String> {
    if !enabled(&app) {
        return Err("speech_disabled".into());
    }
    let request = Arc::new(Request {
        id,
        cancelled: Arc::new(AtomicBool::new(false)),
        finish: AtomicBool::new(false),
        done: AtomicBool::new(false),
        reason: Mutex::new(None),
    });
    {
        let mut state = registry().lock().unwrap_or_else(|e| e.into_inner());
        if state.active.is_some() {
            return Err("speech_busy".into());
        }
        if state.cancelled.contains(&request.id) {
            return Err("cancelled".into());
        }
        state.active = Some(request.clone());
    }
    let worker = request.clone();
    if std::thread::Builder::new()
        .name("novo-voice-input".into())
        .spawn(move || {
            let started = Instant::now();
            let mut timings = crate::voice_metrics::PipelineTimings::default();
            let watcher = worker.clone();
            let watch_app = app.clone();
            let monitor = std::thread::Builder::new()
                .name("novo-voice-guard".into())
                .spawn(move || {
                    while !watcher.done.load(Ordering::SeqCst)
                        && !watcher.cancelled.load(Ordering::SeqCst)
                    {
                        let reason = if !enabled(&watch_app) {
                            Some("speech_disabled")
                        } else if !crate::voice::session_unlocked() {
                            Some("session_unavailable")
                        } else if available_memory() < MEMORY_FLOOR {
                            Some("speech_memory_low")
                        } else {
                            None
                        };
                        if let Some(reason) = reason {
                            *watcher.reason.lock().unwrap_or_else(|e| e.into_inner()) =
                                Some(reason);
                            watcher.cancelled.store(true, Ordering::SeqCst);
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(25));
                    }
                });
            let result = if monitor.is_ok() {
                run(&app, &worker, &mut timings, clip, hands_free)
            } else {
                Err("speech_unavailable".into())
            };
            worker.done.store(true, Ordering::SeqCst);
            if let Ok(monitor) = monitor {
                let _ = monitor.join();
            }
            let cancelled = worker.cancelled.load(Ordering::SeqCst);
            let reason = *worker.reason.lock().unwrap_or_else(|e| e.into_inner());
            timings.native_total_ms = started.elapsed().as_millis() as u64;
            crate::log::line(format!("voice-input {}", serde_json::json!({
                "requestId":&worker.id,
                "outcome":if cancelled {"cancelled"} else if result.is_ok() && reason.is_none() {"accepted"} else {"rejected"},
                "code":reason.or_else(|| if cancelled {None} else {result.as_ref().err().map(String::as_str)}),
                "timings":timings,
            })));
            registry().lock().unwrap_or_else(|e| e.into_inner()).active = None;
            let signal = timings.pcm.as_ref().and_then(|pcm| {
                if pcm.clipped_samples >= 16 {Some("clipped")}
                else if pcm.peak == 0 {Some("silent")}
                else if pcm.peak < 1000 {Some("quiet")}
                else {None}
            });
            if let Some(reason) = reason {
                emit(&app, &worker, "error", None, Some(reason), None);
            } else if cancelled {
                emit(&app, &worker, "stopped", None, None, None);
            } else {
                match result {
                    Ok(text) => emit(&app, &worker, "finished", Some(&text), None, signal),
                    Err(code) => emit(&app, &worker, "error", None, Some(&code), signal),
                }
            }
        })
        .is_err()
    {
        registry().lock().unwrap_or_else(|e| e.into_inner()).active = None;
        return Err("speech_unavailable".into());
    }
    Ok(())
}

#[derive(Deserialize)]
struct ResourceLock {
    files: Vec<Resource>,
}
#[derive(Deserialize)]
struct Resource {
    name: String,
    size: u64,
    sha256: String,
}
pub(super) fn resources(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .resource_dir()
        .map_err(|_| "speech_resources_missing")?
        .join("voice");
    let lock: ResourceLock =
        serde_json::from_str(include_str!("../../../voice-resources.lock.json"))
            .map_err(|_| "speech_resources_invalid")?;
    if lock.files.is_empty() {
        return Err("speech_resources_invalid".into());
    }
    for entry in fs::read_dir(&root).map_err(|_| "speech_resources_missing")? {
        let entry = entry.map_err(|_| "speech_resources_invalid")?;
        if !lock
            .files
            .iter()
            .any(|p| p.name == entry.file_name().to_string_lossy())
        {
            return Err("speech_resources_invalid".into());
        }
    }
    for file in lock.files {
        let mut input =
            fs::File::open(root.join(&file.name)).map_err(|_| "speech_resources_missing")?;
        if input
            .metadata()
            .map_err(|_| "speech_resources_invalid")?
            .len()
            != file.size
        {
            return Err("speech_resources_invalid".into());
        }
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 65536];
        loop {
            let length = input
                .read(&mut buffer)
                .map_err(|_| "speech_resources_invalid")?;
            if length == 0 {
                break;
            }
            hash.update(&buffer[..length]);
        }
        if format!("{:x}", hash.finalize()) != file.sha256 {
            return Err("speech_resources_invalid".into());
        }
    }
    Ok(root)
}
struct Files(PathBuf);
impl Drop for Files {
    fn drop(&mut self) {
        for name in [
            "recording.wav",
            "result.json",
            "codex-hint.json",
            "recovery.json",
        ] {
            let _ = fs::remove_file(self.0.join(name));
        }
        let _ = fs::remove_dir(&self.0);
    }
}
pub(crate) fn cleanup() {
    let root = crate::platform::local_dir().join("voice-requests");
    let Ok(parent) = root.canonicalize() else {
        return;
    };
    let Ok(entries) = fs::read_dir(&parent) else {
        return;
    };
    for entry in entries.flatten() {
        if uuid::Uuid::parse_str(&entry.file_name().to_string_lossy()).is_err() {
            continue;
        }
        let path = entry.path();
        if path
            .canonicalize()
            .ok()
            .and_then(|p| p.parent().map(Path::to_path_buf))
            == Some(parent.clone())
        {
            drop(Files(path));
        }
    }
}
fn decoder_args(resources: &Path, files: &Files, model: &Path, language: &str) -> Vec<String> {
    let threads = std::thread::available_parallelism()
        .map_or(2, |n| n.get().clamp(1, 4))
        .to_string();
    let mut args: Vec<String> = [
        "--no-gpu",
        "--threads",
        &threads,
        "--processors",
        "1",
        "--language",
        language,
        "--vad",
        "--vad-speech-pad-ms",
        "180",
        "--vad-min-silence-duration-ms",
        "500",
        "--vad-min-speech-duration-ms",
        "160",
        "--output-json-full",
        "--temperature",
        "0",
        "--temperature-inc",
        "0",
        "--logprob-thold",
        "-0.65",
        "--no-speech-thold",
        "0.6",
    ]
    .into_iter()
    .map(String::from)
    .collect();
    for (flag, path) in [
        ("--model", model.to_path_buf()),
        ("--vad-model", resources.join("ggml-silero-v6.2.0.bin")),
        ("--file", files.0.join("recording.wav")),
        ("--output-file", files.0.join("result")),
    ] {
        args.push(flag.into());
        args.push(path.to_string_lossy().into_owned());
    }
    args
}

// A vocabulary prior, not a grammar: no imperative verbs, wake word, amounts,
// filenames, clipboard contents or dynamic application names in the prompt.
const DESKTOP_WORDS:&str="Escritorio de Windows: Calculadora, Bloc de notas, Explorador de archivos, Google Chrome, Microsoft Edge, Configuración, Spotify, Visual Studio Code, Codex, ChatGPT, calendario, temporizador, recordatorio, ventana y pestaña.";

fn desktop_hint(args: &mut Vec<String>, hands_free: bool, language: &str, n: usize) -> bool {
    if !hands_free || language != "es" || n > 8 * 16000 {
        return false;
    }
    args.splice(0..0, ["--prompt".to_owned(), DESKTOP_WORDS.to_owned()]);
    true
}

fn prompt_echo(text: &str) -> bool {
    let clean = text.to_lowercase();
    let clean = clean.trim_matches(|c: char| !c.is_alphanumeric());
    clean.chars().count() >= 5
        && (DESKTOP_WORDS.to_lowercase().contains(clean)
            || clean.contains("escritorio de windows:")
            || clean.contains("escritorio de windows,"))
}

#[test]
fn prompt_is_not_an_instruction_and_never_seeds_a_wake_or_draft() {
    let mut args = vec!["--vad".to_string()];
    assert!(!desktop_hint(&mut args, false, "es", 8000));
    assert!(!desktop_hint(&mut args, true, "en", 8000));
    assert!(!desktop_hint(&mut args, true, "es", 160000));
    assert!(desktop_hint(&mut args, true, "es", 8000));
    assert!(!DESKTOP_WORDS.to_lowercase().contains("novo"));
    assert!(prompt_echo(DESKTOP_WORDS));
    assert!(prompt_echo("Calculadora, Bloc de notas."));
    assert!(!prompt_echo("No."));
    assert!(!prompt_echo("No abras la calculadora."));
    assert!(!prompt_echo("Abre la calculadora."));
}

fn run(
    app: &tauri::AppHandle,
    request: &Request,
    timings: &mut crate::voice_metrics::PipelineTimings,
    clip: Option<Vec<i16>>,
    hands_free: bool,
) -> Result<String, String> {
    if !memory_ready(available_memory()) {
        return Err("speech_memory_low".into());
    }
    if request.cancelled.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    if !crate::voice::session_unlocked() {
        return Err("session_unavailable".into());
    }
    let (selected, spanish_ui) = {
        let shared = app.state::<crate::Shared>();
        let settings = shared.settings.lock().map_err(|_| "speech_unavailable")?;
        let spanish_ui = if settings.language.is_empty() {
            #[link(name = "kernel32")]
            extern "system" {
                fn GetUserDefaultUILanguage() -> u16;
            }
            // PRIMARYLANGID masks off region (for example, es-DO and es-ES).
            (unsafe { GetUserDefaultUILanguage() } & 0x03ff) == 0x0a
        } else {
            settings.language.split('-').next() == Some("es")
        };
        (settings.voice_input_language.code(), spanish_ui)
    };
    let started = Instant::now();
    let combined = clip.is_some();
    let samples = if let Some(clip) = clip {
        timings.audio_ms = Some((clip.len() / 16) as u64);
        timings.endpoint_reason = Some("wake_phrase");
        timings.pcm = crate::voice_metrics::pcm_levels(&clip);
        clip
    } else {
        let captured = record(
            request,
            || emit(app, request, "listening", None, None, None),
            timings,
        );
        if let (Some(prepare), Some(capture)) =
            (timings.microphone_prepare_ms, timings.capture_wall_ms)
        {
            timings.capture_cleanup_ms =
                Some((started.elapsed().as_millis() as u64).saturating_sub(prepare + capture));
        }
        captured?
    };
    let (language, retry_language) = input_languages(selected, spanish_ui, samples.len());
    let decode = |bytes: &[u8], hinted: bool| {
        let text = transcript(bytes)?;
        if hinted && prompt_echo(&text) {
            return Err("speech_uncertain".into());
        }
        if combined {
            phrase::command(text)
        } else {
            Ok(text)
        }
    };
    if request.cancelled.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    if !memory_ready(available_memory()) {
        return Err("speech_memory_low".into());
    }
    emit(app, request, "processing", None, None, None);
    let started = Instant::now();
    let resources = resources(app);
    timings.resource_validation_ms = Some(started.elapsed().as_millis() as u64);
    let resources = resources?;
    if request.cancelled.load(Ordering::SeqCst) || !crate::voice::session_unlocked() {
        return Err("cancelled".into());
    }
    let root = crate::platform::local_dir().join("voice-requests");
    crate::platform::ensure_private_dir(&root).map_err(|_| "speech_unavailable")?;
    let directory = root.join(&request.id);
    fs::create_dir(&directory).map_err(|_| "speech_unavailable")?;
    let files = Files(directory);
    let small = precision::usable();
    if request.cancelled.load(Ordering::SeqCst) || !crate::voice::session_unlocked() {
        return Err("cancelled".into());
    }
    let model = if small.is_some() {
        precision::FILE
    } else {
        voice_model(available_memory())
    };
    let path = small.unwrap_or_else(|| resources.join(model));
    timings.model = Some(if model == precision::FILE {
        "small"
    } else if model == BASE_MODEL {
        "base"
    } else {
        "tiny"
    });
    timings.language = Some(language);
    let enhanced = condition_audio(&samples);
    let first = enhanced.as_deref().unwrap_or(&samples);
    fs::write(
        files.0.join("recording.wav"),
        wav(&conditioning::pad(first))?,
    )
    .map_err(|_| "speech_unavailable")?;
    let mut args = decoder_args(&resources, &files, &path, language);
    let hinted = desktop_hint(&mut args, hands_free, language, samples.len());
    let started = Instant::now();
    let output = crate::project_work::process::run_guarded_diagnostics(
        &resources.join("whisper-cli.exe"),
        &args,
        Some(&resources),
        60,
        64 * 1024,
        request.cancelled.clone(),
    );
    timings.process_ms = Some(started.elapsed().as_millis() as u64);
    let (output, diagnostic) = output.map_err(|_| "speech_unavailable")?;
    timings.engine = crate::voice_metrics::engine_timings(&diagnostic);
    if !output.success || request.cancelled.load(Ordering::SeqCst) {
        return Err("speech_unavailable".into());
    }
    let path = files.0.join("result.json");
    if fs::metadata(&path).map_err(|_| "speech_uncertain")?.len() > 256 * 1024 {
        return Err("speech_uncertain".into());
    }
    let validation_started = Instant::now();
    let result = decode(&fs::read(&path).map_err(|_| "speech_uncertain")?, hinted);
    timings.transcript_validation_ms = Some(validation_started.elapsed().as_millis() as u64);
    if !matches!(
        result.as_ref().err().map(String::as_str),
        Some("speech_uncertain" | "no_speech")
    ) || request.cancelled.load(Ordering::SeqCst)
        || !crate::voice::session_unlocked()
        || !memory_ready(available_memory())
    {
        return result;
    }

    // Reuse only this request's PCM, locally, and preserve the original result
    // unless the second decode passes the same confidence check.
    if hinted {
        args.drain(..2);
    }
    if !hinted && enhanced.is_none() && language == retry_language {
        return result;
    }
    if model == precision::FILE && (!precision::ready() || !precision::selected()) {
        return result;
    }
    if model == BASE_MODEL && voice_model(available_memory()) != BASE_MODEL {
        return result;
    }
    // A clean alternate decode, never the previous transcript or command as a prompt.
    // Keep VAD, the confidence floor and the independent wake-word check.
    let Some(index) = args.iter().position(|s| s == "--language") else {
        return result;
    };
    args[index + 1] = retry_language.to_owned();
    if fs::write(
        files.0.join("recording.wav"),
        wav(&conditioning::pad(&samples))?,
    )
    .is_err()
    {
        return result;
    }
    timings.retried = true;
    let retry_output = files.0.join("recovery");
    let Some(output_arg) = args.last_mut() else {
        return result;
    };
    *output_arg = retry_output.to_string_lossy().into_owned();
    let retry = crate::project_work::process::run_guarded_diagnostics(
        &resources.join("whisper-cli.exe"),
        &args,
        Some(&resources),
        12,
        64 * 1024,
        request.cancelled.clone(),
    );
    timings.process_ms = Some(started.elapsed().as_millis() as u64);
    if request.cancelled.load(Ordering::SeqCst) || !crate::voice::session_unlocked() {
        return Err("cancelled".into());
    }
    let Ok((output, _)) = retry else {
        return result;
    };
    if !output.success {
        return result;
    }
    let retry_json = retry_output.with_extension("json");
    if !fs::metadata(&retry_json).is_ok_and(|metadata| metadata.len() <= 256 * 1024) {
        return result;
    }
    if let Ok(recovered) = fs::read(retry_json)
        .map_err(|_| "speech_uncertain".to_string())
        .and_then(|bytes| decode(&bytes, false))
    {
        return Ok(recovered);
    }
    result
}

struct Recording {
    handle: Option<HWAVEIN>,
    event: HANDLE,
    headers: Vec<Box<WAVEHDR>>,
    buffers: Vec<Box<[i16; 1600]>>,
    prepared: usize,
}
impl Drop for Recording {
    fn drop(&mut self) {
        #[cfg(test)]
        let started = Instant::now();
        unsafe {
            if let Some(handle) = self.handle {
                let _ = waveInReset(handle);
                for header in self.headers.iter_mut().take(self.prepared) {
                    let _ = waveInUnprepareHeader(
                        handle,
                        &mut **header,
                        std::mem::size_of::<WAVEHDR>() as u32,
                    );
                }
                let _ = waveInClose(handle);
            }
            let _ = CloseHandle(self.event);
        }
        #[cfg(test)]
        eprintln!("MIC CLEANUP {} ms", started.elapsed().as_millis());
    }
}
impl Recording {
    fn drain_stopped(
        &self,
        order: &mut CaptureOrder,
        samples: &mut Vec<i16>,
        gate: &mut SignalGate,
    ) {
        // Stopped headers remain marked DONE. Traverse the ring only once.
        for _ in 0..CAPTURE_BUFFERS {
            if samples.len() == MAX_SAMPLES {
                break;
            }
            let Some((_, chunk)) = self.ready_chunk(order, MAX_SAMPLES - samples.len()) else {
                break;
            };
            samples.extend_from_slice(chunk);
            gate.push(chunk);
        }
    }
    fn ready_chunk(&self, order: &mut CaptureOrder, remaining: usize) -> Option<(usize, &[i16])> {
        let index = order.take(|i| unsafe {
            std::ptr::read_volatile(std::ptr::addr_of!(self.headers[i].dwFlags)) & WHDR_DONE != 0
        })?;
        let bytes = unsafe {
            std::ptr::read_volatile(std::ptr::addr_of!(self.headers[index].dwBytesRecorded))
        } as usize;
        let buffer = &self.buffers[index];
        Some((
            index,
            &buffer[..(bytes / 2).min(buffer.len()).min(remaining)],
        ))
    }
}

fn record(
    request: &Request,
    ready: impl FnOnce(),
    timings: &mut crate::voice_metrics::PipelineTimings,
) -> Result<Vec<i16>, String> {
    unsafe {
        let started = Instant::now();
        let event = CreateEventW(None, false, false, None).map_err(|_| "microphone_unavailable")?;
        #[cfg(test)]
        eprintln!("MIC EVENT {} ms", started.elapsed().as_millis());
        let mut recording = Recording {
            handle: None,
            event,
            headers: Vec::new(),
            buffers: Vec::new(),
            prepared: 0,
        };
        let format = WAVEFORMATEX {
            wFormatTag: 1,
            nChannels: 1,
            nSamplesPerSec: 16000,
            nAvgBytesPerSec: 32000,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        let mut handle = HWAVEIN::default();
        if waveInOpen(
            Some(&mut handle),
            WAVE_MAPPER,
            &format,
            Some(event.0 as usize),
            None,
            CALLBACK_EVENT,
        ) != 0
        {
            return Err("microphone_unavailable".into());
        }
        #[cfg(test)]
        eprintln!("MIC OPEN {} ms", started.elapsed().as_millis());
        recording.handle = Some(handle);
        for _ in 0..CAPTURE_BUFFERS {
            let mut buffer = Box::new([0i16; 1600]);
            let mut header = Box::new(WAVEHDR {
                lpData: PSTR(buffer.as_mut_ptr().cast()),
                dwBufferLength: 3200,
                ..Default::default()
            });
            let ptr = &mut *header as *mut WAVEHDR;
            recording.buffers.push(buffer);
            recording.headers.push(header);
            if waveInPrepareHeader(handle, ptr, std::mem::size_of::<WAVEHDR>() as u32) != 0 {
                return Err("microphone_unavailable".into());
            }
            recording.prepared += 1;
            if waveInAddBuffer(handle, ptr, std::mem::size_of::<WAVEHDR>() as u32) != 0 {
                return Err("microphone_unavailable".into());
            }
        }
        #[cfg(test)]
        eprintln!("MIC PREPARED {} ms", started.elapsed().as_millis());
        if request.cancelled.load(Ordering::SeqCst) {
            return Err("cancelled".into());
        }
        if waveInStart(handle) != 0 {
            return Err("microphone_unavailable".into());
        }
        timings.microphone_prepare_ms = Some(started.elapsed().as_millis() as u64);
        ready();
        #[cfg(test)]
        eprintln!("MIC STARTED {} ms", started.elapsed().as_millis());
        let started = Instant::now();
        let mut samples = Vec::with_capacity(MAX_SAMPLES);
        let mut gate = SignalGate::default();
        let mut order = CaptureOrder::default();
        let mut endpoint = "duration_limit";
        'capture: while started.elapsed() < Duration::from_secs(20) && samples.len() < MAX_SAMPLES {
            if request.cancelled.load(Ordering::SeqCst) {
                #[cfg(test)]
                eprintln!("MIC SAW CANCEL {} ms", started.elapsed().as_millis());
                return Err("cancelled".into());
            }
            if request.finish.load(Ordering::SeqCst) {
                endpoint = "manual";
                // WaveIn returns the in-progress buffer on stop. Do not requeue or
                // run auto-endpointing while draining the already recorded tail.
                if waveInStop(handle) != 0 {
                    return Err("microphone_unavailable".into());
                }
                recording.drain_stopped(&mut order, &mut samples, &mut gate);
                break;
            }
            if WaitForSingleObject(event, 25) == WAIT_FAILED {
                return Err("microphone_unavailable".into());
            }
            while let Some((i, chunk)) =
                recording.ready_chunk(&mut order, MAX_SAMPLES - samples.len())
            {
                samples.extend_from_slice(chunk);
                if gate.push(chunk) {
                    endpoint = "energy_silence";
                    break 'capture;
                }
                let ptr = &mut *recording.headers[i] as *mut WAVEHDR;
                (*ptr).dwBytesRecorded = 0;
                if waveInAddBuffer(handle, ptr, std::mem::size_of::<WAVEHDR>() as u32) != 0 {
                    return Err("microphone_unavailable".into());
                }
            }
            if !gate.has_speech() && started.elapsed() > Duration::from_secs(8) {
                endpoint = "no_speech";
                break;
            }
        }
        timings.capture_wall_ms = Some(started.elapsed().as_millis() as u64);
        timings.endpoint_reason = Some(endpoint);
        timings.endpoint_quiet_ms = Some(gate.quiet as u64 * 1000 / 16000);
        timings.audio_ms = Some(samples.len() as u64 * 1000 / 16000);
        timings.pcm = crate::voice_metrics::pcm_levels(&samples);
        if !gate.has_speech() {
            return Err("no_speech".into());
        }
        Ok(samples)
    }
}

#[cfg(test)]
mod physical_acceptance {
    use super::*;
    use std::io::Write;

    #[test]
    fn request_cleanup_removes_retry_output() {
        let path =
            std::env::temp_dir().join(format!("novo-voice-cleanup-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        let files = Files(path.clone());
        for name in [
            "recording.wav",
            "result.json",
            "codex-hint.json",
            "recovery.json",
        ] {
            fs::write(path.join(name), b"synthetic").unwrap();
        }
        drop(files);
        assert!(!path.exists());
    }

    #[test]
    fn ready_chunks_preserve_fifo_and_partial_tail_without_padding() {
        let mut recording = std::mem::ManuallyDrop::new(Recording {
            handle: None,
            event: HANDLE::default(),
            headers: vec![
                Box::new(WAVEHDR {
                    dwFlags: WHDR_DONE,
                    dwBytesRecorded: 3200,
                    ..Default::default()
                }),
                Box::new(WAVEHDR {
                    dwFlags: WHDR_DONE,
                    dwBytesRecorded: 6,
                    ..Default::default()
                }),
                Box::new(WAVEHDR::default()),
            ],
            buffers: vec![
                Box::new([10; 1600]),
                Box::new([20; 1600]),
                Box::new([30; 1600]),
            ],
            prepared: 0,
        });
        let mut order = CaptureOrder::default();
        assert_eq!(
            recording.ready_chunk(&mut order, 2000).unwrap().1,
            &[10; 1600]
        );
        assert_eq!(recording.ready_chunk(&mut order, 2).unwrap().1, &[20; 2]);
        assert!(recording.ready_chunk(&mut order, 400).is_none());
        recording.headers[2].dwFlags = WHDR_DONE;
        recording.headers[2].dwBytesRecorded = 2;
        let mut order = CaptureOrder::default();
        let mut tail = Vec::new();
        recording.drain_stopped(&mut order, &mut tail, &mut SignalGate::default());
        assert_eq!(tail.len(), 1604, "each completed block is consumed once");
        assert_eq!(&tail[1600..], &[20, 20, 20, 30]);
        let mut order = CaptureOrder::default();
        let mut bounded = vec![0; MAX_SAMPLES - 1];
        recording.drain_stopped(&mut order, &mut bounded, &mut SignalGate::default());
        assert_eq!(bounded.len(), MAX_SAMPLES);
        recording.headers.clear();
        recording.buffers.clear();
    }

    fn normalized(value: &str) -> String {
        value
            .chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    }

    fn recognize_phrase(resources: &Path, phrase: &str, language: &str) -> bool {
        let request = Request {
            id: uuid::Uuid::new_v4().to_string(),
            cancelled: Arc::new(AtomicBool::new(false)),
            finish: AtomicBool::new(false),
            done: AtomicBool::new(false),
            reason: Mutex::new(None),
        };
        print!("MIC CAPTURE ({language}) starts in 4 seconds: say ‘{phrase}’; silence stops capture.\n");
        let _ = std::io::stdout().flush();
        std::thread::sleep(Duration::from_secs(4));
        let started = Instant::now();
        let samples = record(
            &request,
            || {},
            &mut crate::voice_metrics::PipelineTimings::default(),
        )
        .expect("physical microphone capture failed");
        let capture_ms = started.elapsed().as_millis();
        let audio_ms = samples.len() as u128 * 1000 / 16_000;
        assert!(
            memory_ready(available_memory()),
            "insufficient available memory for local speech"
        );

        let root = crate::platform::local_dir().join("voice-requests");
        crate::platform::ensure_private_dir(&root)
            .expect("could not prepare private speech temp directory");
        let directory = root.join(&request.id);
        fs::create_dir(&directory).expect("could not create private speech request directory");
        let files = Files(directory);
        fs::write(files.0.join("recording.wav"), wav(&samples).unwrap()).unwrap();
        let mut fast_accepted = false;
        for (variant, model_language, threads, beam) in [
            ("current", "auto", "2", "5"),
            ("fixed-fast", language, "4", "1"),
        ] {
            let mut args: Vec<String> = [
                "--no-gpu",
                "--threads",
                threads,
                "--processors",
                "1",
                "--beam-size",
                beam,
                "--language",
                model_language,
                "--vad",
                "--no-prints",
                "--output-json-full",
                "--temperature",
                "0",
                "--temperature-inc",
                "0",
                "--logprob-thold",
                "-0.65",
                "--no-speech-thold",
                "0.6",
            ]
            .into_iter()
            .map(String::from)
            .collect();
            for (flag, path) in [
                ("--model", resources.join(voice_model(available_memory()))),
                ("--vad-model", resources.join("ggml-silero-v6.2.0.bin")),
                ("--file", files.0.join("recording.wav")),
                ("--output-file", files.0.join("result")),
            ] {
                args.push(flag.into());
                args.push(path.to_string_lossy().into_owned());
            }
            let started = Instant::now();
            let output = crate::project_work::process::run_guarded(
                &resources.join("whisper-cli.exe"),
                &args,
                Some(resources),
                None,
                60,
                64 * 1024,
                request.cancelled.clone(),
            )
            .expect("local Whisper/Silero process failed");
            let inference_ms = started.elapsed().as_millis();
            assert!(
                output.success,
                "local Whisper/Silero process returned an error"
            );
            let result = fs::read(files.0.join("result.json")).unwrap();
            let value: Value = serde_json::from_slice(&result).unwrap();
            let detected_language = value["result"]["language"].as_str().unwrap_or("missing");
            let segments = value["transcription"].as_array();
            let raw_text = segments
                .into_iter()
                .flatten()
                .filter_map(|segment| segment["text"].as_str())
                .collect::<String>();
            let phrase_match = normalized(&raw_text).contains(&normalized(phrase));
            let probabilities: Vec<f64> = segments
                .into_iter()
                .flatten()
                .flat_map(|segment| segment["tokens"].as_array().into_iter().flatten())
                .filter(|token| token["id"].as_u64().is_some_and(|id| id < 50257))
                .filter_map(|token| token["p"].as_f64().filter(|p| *p > 0.0 && *p <= 1.0))
                .collect();
            let confidence = (!probabilities.is_empty()).then(|| {
                (probabilities.iter().map(|p| p.ln()).sum::<f64>() / probabilities.len() as f64)
                    .exp()
            });
            let status = match transcript(&result) {
                Ok(text) if phrase_match && normalized(&text).contains(&normalized(phrase)) => {
                    "accepted".to_string()
                }
                Ok(_) => "mismatch".to_string(),
                Err(code) if phrase_match => format!("{code}_phrase_match"),
                Err(code) => code,
            };
            println!("VOICE MODEL: variant={variant}, expected={language}, detected={detected_language}, lexical_tokens={}, phrase_match={phrase_match}, confidence={confidence:?}, audio_ms={audio_ms}, capture_ms={capture_ms}, inference_ms={inference_ms}, status={status}; transcript withheld", probabilities.len());
            fast_accepted |= variant == "fixed-fast" && status == "accepted";
        }
        fast_accepted
    }

    #[test]
    #[ignore = "Manual physical microphone acceptance; requires the user to speak two phrases"]
    fn physical_microphone_whisper_silero_es_en() {
        let resources = crate::platform::local_dir().join("voice");
        assert!(
            resources.join("whisper-cli.exe").is_file(),
            "installed Whisper resources missing"
        );
        let es = recognize_phrase(
            &resources,
            "Novo, abre Codex y continuemos con ClickHome",
            "es",
        );
        let en = recognize_phrase(
            &resources,
            "Novo, open Codex and continue with ClickHome",
            "en",
        );
        assert!(es, "Spanish physical recognition did not pass");
        assert!(en, "English physical recognition did not pass");
    }

    #[test]
    #[ignore = "Manual physical microphone cancellation check"]
    fn physical_microphone_cancel_stops_capture() {
        let request = Arc::new(Request {
            id: uuid::Uuid::new_v4().to_string(),
            cancelled: Arc::new(AtomicBool::new(false)),
            finish: AtomicBool::new(false),
            done: AtomicBool::new(false),
            reason: Mutex::new(None),
        });
        let capture = request.clone();
        let worker = std::thread::spawn(move || {
            record(
                &capture,
                || {},
                &mut crate::voice_metrics::PipelineTimings::default(),
            )
        });
        std::thread::sleep(Duration::from_millis(500));
        let started = Instant::now();
        request.cancelled.store(true, Ordering::SeqCst);
        assert!(matches!(worker.join().unwrap(), Err(ref code) if code == "cancelled"));
        let elapsed_ms = started.elapsed().as_millis();
        println!("VOICE CANCEL RESULT: cancellation completed in {elapsed_ms} ms");
        assert!(elapsed_ms <= 250, "microphone cancellation exceeded 250 ms");
    }
}

#[cfg(test)]
mod fixture_acceptance {
    use super::*;
    use std::io::Write;
    // Run three recognizers on identical input. Neither test PCM nor text goes
    // to the desktop executor. Include gating and reject low-confidence text.
    #[test]
    fn offline_spanish_comparison() {
        let resources = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../resources/voice")
            .canonicalize();
        let Ok(resources) = resources else {
            assert!(std::env::var_os("GITHUB_ACTIONS").is_none());
            return;
        };
        if !resources.join(BASE_MODEL).is_file() && std::env::var_os("GITHUB_ACTIONS").is_none() {
            return;
        }
        let root = std::env::temp_dir().join(format!("novo-offline-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let files = Files(root);
        let clips: [(&str, &[u8]); 3] = [
            (
                "cf",
                include_bytes!("../../../tests/fixtures/speech/cf.pcm"),
            ),
            (
                "mx",
                include_bytes!("../../../tests/fixtures/speech/mx.pcm"),
            ),
            (
                "es",
                include_bytes!("../../../tests/fixtures/speech/es.pcm"),
            ),
        ];
        let mut passed = [0, 0, 0];
        let mut commands = [0, 0, 0];
        let cache = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.tmp/voice-download");
        let mut models = vec![
            (LIGHT_MODEL, resources.join(LIGHT_MODEL)),
            (BASE_MODEL, resources.join(BASE_MODEL)),
        ];
        if cache.join(precision::FILE).is_file() {
            models.push((
                precision::FILE,
                cache.join(precision::FILE).canonicalize().unwrap(),
            ));
        } else {
            assert!(std::env::var_os("GITHUB_ACTIONS").is_none());
        }
        let mut cases = clips
            .into_iter()
            .map(|(id, pcm)| {
                (
                    id,
                    pcm.to_vec(),
                    "unarcoirisoarcoirisesunfenomenooptico",
                    false,
                )
            })
            .collect::<Vec<_>>();
        if cache.join("command-0.pcm").is_file()
            || (cfg!(target_arch = "x86_64") && std::env::var_os("GITHUB_ACTIONS").is_some())
        {
            for (i, (id, expected)) in [
                ("open", "abrelacalculadora"),
                ("maximize", "maximizaelblocdenotas"),
                ("timer", "ponuntemporizadordecincominutos"),
                ("files", "abreelexploradordearchivos"),
                ("wake", "novoabrelacalculadora"),
            ]
            .into_iter()
            .enumerate()
            {
                cases.push((
                    id,
                    fs::read(cache.join(format!("command-{i}.pcm"))).unwrap(),
                    expected,
                    true,
                ));
            }
        }
        for (locale, bytes, expected, command) in cases {
            for (variant, scale, noise) in
                [("clean", 1., 0.), ("quiet", 0.065, 0.), ("fan", 0.40, 560.)]
            {
                if command && variant == "quiet" {
                    continue;
                }
                let mut pcm = vec![0; 6400];
                pcm.extend(
                    bytes
                        .chunks_exact(2)
                        .map(|b| i16::from_le_bytes([b[0], b[1]])),
                );
                pcm.resize(pcm.len() + 19200, 0);
                let mut seed = 12345u32;
                for (i, s) in pcm.iter_mut().enumerate() {
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    let t = std::f64::consts::TAU * i as f64 / 16000.;
                    let fan = (110. * t).sin()
                        + 0.2 * (220. * t).sin()
                        + 0.08 * (seed as i32 as f64 / i32::MAX as f64);
                    *s = (f64::from(*s) * scale + fan * noise) as i16;
                }
                let mut gate = SignalGate::default();
                let mut heard = Vec::new();
                for chunk in pcm.chunks(1600) {
                    heard.extend_from_slice(chunk);
                    if gate.push(chunk) {
                        break;
                    }
                }
                assert!(gate.has_speech(), "{locale} {variant}");
                let enhanced = condition_audio(&heard);
                for (index, (model, path)) in models.iter().enumerate() {
                    let current = index != 0;
                    let mut args = decoder_args(
                        &resources,
                        &files,
                        path,
                        if current { "es" } else { "auto" },
                    );
                    if !current {
                        let start = args
                            .iter()
                            .position(|a| a == "--vad-speech-pad-ms")
                            .unwrap();
                        args.drain(start..start + 6);
                    }
                    let hinted = desktop_hint(&mut args, command && current, "es", heard.len());
                    let audio = if current {
                        conditioning::pad(enhanced.as_deref().unwrap_or(&heard))
                    } else {
                        heard.clone()
                    };
                    fs::write(files.0.join("recording.wav"), wav(&audio).unwrap()).unwrap();
                    let path = files.0.join("result.json");
                    let _ = fs::remove_file(&path);
                    let started = Instant::now();
                    let output = std::process::Command::new(resources.join("whisper-cli.exe"))
                        .args(&args)
                        .current_dir(&resources)
                        .output()
                        .unwrap();
                    assert!(
                        output.status.success(),
                        "{}",
                        String::from_utf8_lossy(&output.stderr)
                    );
                    let json = fs::read(&path).unwrap();
                    let result = transcript(&json).and_then(|text| {
                        if hinted && prompt_echo(&text) {
                            return Err("speech_uncertain".into());
                        }
                        if locale == "wake" {
                            phrase::command(text.clone())?;
                        }
                        Ok(text)
                    });
                    // Fixed public test samples only. Report unfiltered output separately
                    // so a rejected sentence is not counted as an accurate recognition.
                    let fixture = serde_json::from_slice::<serde_json::Value>(&json).unwrap()
                        ["transcription"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .filter_map(|s| s["text"].as_str())
                        .collect::<Vec<_>>()
                        .join(" ");
                    let matched = result.as_ref().is_ok_and(|text| {
                        let plain: String = text
                            .to_lowercase()
                            .replace('í', "i")
                            .replace('ó', "o")
                            .chars()
                            .filter(|c| c.is_alphanumeric())
                            .collect();
                        plain.replace('5', "cinco") == expected
                    });
                    if matched {
                        if command {
                            commands[index] += 1;
                        } else {
                            passed[index] += 1;
                        }
                    }
                    writeln!(std::io::stdout(),"VOICE_AB {locale} {variant} {model} accepted={} exact={matched} ms={} fixture={:?}",result.is_ok(),started.elapsed().as_millis(),fixture).unwrap();
                }
            }
        }
        writeln!(
            std::io::stdout(),
            "VOICE_AB command match out of ten: tiny={} base={} small={}",
            commands[0],
            commands[1],
            commands[2]
        )
        .unwrap();
        writeln!(
            std::io::stdout(),
            "VOICE_AB exact and accepted out of nine: tiny={} base={} small={}",
            passed[0],
            passed[1],
            passed[2]
        )
        .unwrap();
    }
}
