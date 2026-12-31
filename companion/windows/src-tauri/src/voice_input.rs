use serde_json::Value;
mod conditioning;
#[cfg(any(windows, test))]
pub(crate) mod phrase;

const MAX_SAMPLES: usize = 16_000 * 20;
const MEMORY_FLOOR: u64 = 512 * 1024 * 1024;
const MODEL_BUDGET: u64 = 400 * 1024 * 1024;
const BASE_MODEL: &str = "ggml-base-q5_1.bin";
const LIGHT_MODEL: &str = "ggml-tiny-q5_1.bin";

fn voice_model(available: u64) -> &'static str {
    if available >= MEMORY_FLOOR + 620 * 1024 * 1024 {
        BASE_MODEL
    } else {
        LIGHT_MODEL
    }
}

// For a brief, ambiguous utterance use the Spanish UI language rather than
// guessing across all Whisper languages. Respect an explicit choice always.
fn input_languages<'a>(selected: &'a str, spanish_ui: bool, length: usize) -> (&'a str, &'a str) {
    match selected {
        "auto" if spanish_ui && length <= 8 * 16000 => ("es", "auto"),
        "auto" => ("auto", "es"),
        _ => (selected, selected),
    }
}

const CAPTURE_BUFFERS: usize = 3;

#[derive(Default)]
struct CaptureOrder {
    next: usize,
}
impl CaptureOrder {
    fn take(&mut self, ready: impl Fn(usize) -> bool) -> Option<usize> {
        if !ready(self.next) {
            return None;
        }
        let index = self.next;
        self.next = (self.next + 1) % CAPTURE_BUFFERS;
        Some(index)
    }
}

fn wav(samples: &[i16]) -> Result<Vec<u8>, String> {
    if samples.is_empty() || samples.len() > MAX_SAMPLES {
        return Err("no_speech".into());
    }
    let length = (samples.len() * 2) as u32;
    let mut bytes = Vec::with_capacity(length as usize + 44);
    bytes.extend(b"RIFF");
    bytes.extend((length + 36).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(16000u32.to_le_bytes());
    bytes.extend(32000u32.to_le_bytes());
    bytes.extend(2u16.to_le_bytes());
    bytes.extend(16u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(length.to_le_bytes());
    for sample in samples {
        bytes.extend(sample.to_le_bytes());
    }
    Ok(bytes)
}
fn transcript(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > 256 * 1024 {
        return Err("speech_uncertain".into());
    }
    let value: Value = serde_json::from_slice(bytes).map_err(|_| "speech_uncertain")?;
    if !matches!(value["result"]["language"].as_str(), Some("es" | "en")) {
        return Err("speech_uncertain".into());
    }
    let segments = value["transcription"]
        .as_array()
        .filter(|items| !items.is_empty() && items.len() <= 128)
        .ok_or("no_speech")?;
    let mut text = String::new();
    let mut logs = 0.0;
    let mut count = 0;
    for segment in segments {
        let part = segment["text"].as_str().ok_or("speech_uncertain")?;
        if part.chars().any(|c| c.is_control() && !c.is_whitespace()) {
            return Err("speech_uncertain".into());
        }
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(part.trim());
        let tokens = segment["tokens"].as_array().ok_or("speech_uncertain")?;
        for token in tokens {
            let id = token["id"].as_u64().ok_or("speech_uncertain")?;
            if id >= 50257 {
                continue;
            }
            let probability = token["p"]
                .as_f64()
                .filter(|p| p.is_finite() && *p >= 0.1 && *p <= 1.0)
                .ok_or("speech_uncertain")?;
            logs += probability.ln();
            count += 1;
            if count > 2048 {
                return Err("speech_uncertain".into());
            }
        }
    }
    if text.trim().is_empty()
        || text.chars().count() > 6000
        || count == 0
        || (logs / count as f64).exp() < 0.5
    {
        return Err("speech_uncertain".into());
    }
    Ok(text.trim().to_string())
}
fn memory_ready(available: u64) -> bool {
    available >= MEMORY_FLOOR + MODEL_BUDGET
}

// 100 ms frames at 16 kHz. Estimate the quiet end of the distribution
// instead of interpreting a constant fan or a quiet microphone as speech.
fn rms(samples: &[i16]) -> f64 {
    (samples.iter().map(|&v| f64::from(v).powi(2)).sum::<f64>() / samples.len().max(1) as f64)
        .sqrt()
}

#[derive(Default)]
struct SignalGate {
    recent: std::collections::VecDeque<(f64, usize)>,
    voiced: usize,
    quiet: usize,
    floor: Option<f64>,
}
impl SignalGate {
    fn push(&mut self, samples: &[i16]) -> bool {
        if samples.is_empty() {
            return false;
        }
        // In parallel with full-band energy, emphasize changes between
        // samples. A steady low-frequency fan can mask quiet consonants.
        let delta = (samples
            .windows(2)
            .map(|p| (f64::from(p[1]) - f64::from(p[0])).powi(2))
            .sum::<f64>()
            / samples.len() as f64)
            .sqrt();
        let level = rms(samples).max(delta * 3.0);
        // Some audio drivers deliver empty buffers while waking up. Do not pin
        // the acoustic floor to digital zero before the first live frame.
        if self.recent.is_empty() && level == 0.0 {
            return false;
        }
        self.recent.push_back((level, samples.len()));
        if self.recent.len() > 30 {
            self.recent.pop_front();
        }
        let mut levels: Vec<_> = self.recent.iter().map(|p| p.0).collect();
        levels.sort_by(f64::total_cmp);
        // Retain the ambient floor during continuous speech.
        let low = levels[(levels.len() - 1) / 5];
        let floor = self.floor.map_or(low, |old| old.min(low));
        self.floor = Some(floor);
        let threshold = (floor * 1.8).max(85.);
        if !self.has_speech() {
            // Count early speech retroactively when the first pause arrives.
            self.voiced = 0;
            self.quiet = 0;
            for &(energy, count) in &self.recent {
                if energy >= threshold {
                    self.voiced += count;
                    self.quiet = 0;
                } else {
                    self.quiet += count;
                }
            }
        } else if level >= threshold {
            self.voiced += samples.len();
            self.quiet = 0;
        } else {
            self.quiet += samples.len();
        }
        self.has_speech() && self.quiet >= 19200
    }
    fn has_speech(&self) -> bool {
        self.voiced >= 4800
    }
}

fn condition_audio(samples: &[i16]) -> Option<Vec<i16>> {
    conditioning::enhance(samples)
}

#[test]
fn model_and_language_respect_memory_and_explicit_settings() {
    assert_eq!(voice_model(MEMORY_FLOOR + MODEL_BUDGET), LIGHT_MODEL);
    assert_eq!(voice_model(2048 * 1024 * 1024), BASE_MODEL);
    assert_eq!(input_languages("en", true, 12000), ("en", "en"));
    assert_eq!(input_languages("es", false, 12000), ("es", "es"));
    assert_eq!(input_languages("auto", true, 12000), ("es", "auto"));
    assert_eq!(input_languages("auto", false, 12000), ("auto", "es"));
    assert_eq!(input_languages("auto", true, 200000), ("auto", "es"));
}

#[test]
fn quiet_speech_over_loud_hum_after_slow_driver_start() {
    let mut gate = SignalGate::default();
    for _ in 0..15 {
        gate.push(&[0; 1600]);
    }
    let frame = |voice: f64| {
        (0..1600)
            .map(|i| {
                let t = i as f64 * std::f64::consts::TAU / 16000.;
                (700. * (100. * t).sin() + voice * (2200. * t).sin()) as i16
            })
            .collect::<Vec<_>>()
    };
    for _ in 0..16 {
        gate.push(&frame(0.));
    }
    assert!(!gate.has_speech());
    for _ in 0..5 {
        gate.push(&frame(600.));
    }
    assert!(gate.has_speech());
    for _ in 0..11 {
        assert!(!gate.push(&frame(0.)));
    }
    assert!(gate.push(&frame(0.)));
}

#[cfg(test)]
#[test]
fn adapts_to_steady_noise_and_preserves_quiet_or_immediate_speech() {
    for (noise, speech) in [(30i16, 200i16), (680, 1800)] {
        let mut gate = SignalGate::default();
        for _ in 0..40 {
            gate.push(&[noise; 1600]);
        }
        assert!(!gate.has_speech());
        for _ in 0..4 {
            gate.push(&[speech; 1600]);
        }
        assert!(gate.has_speech());
        for _ in 0..11 {
            assert!(!gate.push(&[noise; 1600]));
        }
        assert!(gate.push(&[noise; 1600]));
    }
    let mut gate = SignalGate::default();
    for _ in 0..4 {
        gate.push(&[500; 1600]);
    }
    gate.push(&[20; 1600]);
    assert!(gate.has_speech());
}
#[test]
fn silent_driver_start_does_not_make_a_fan_sound_like_a_command() {
    let mut gate = SignalGate::default();
    for _ in 0..5 {
        gate.push(&[0; 1600]);
    }
    for _ in 0..40 {
        gate.push(&[650; 1600]);
    }
    assert!(!gate.has_speech());
    for _ in 0..5 {
        gate.push(&[1800; 1600]);
    }
    assert!(gate.has_speech());
    for _ in 0..11 {
        assert!(!gate.push(&[650; 1600]));
    }
    assert!(gate.push(&[650; 1600]));
}

#[cfg(test)]
#[test]
fn recovery_is_bounded_and_does_not_amplify_silence() {
    assert!(condition_audio(&[0; 16000]).is_none());
    assert!(condition_audio(&vec![10; MAX_SAMPLES + 1]).is_none());
    let mut quiet = vec![0; 16000];
    for (i, v) in quiet[3200..11200].iter_mut().enumerate() {
        *v = (300.0 * (i as f64 * 0.1).sin()) as i16;
    }
    let recovered = condition_audio(&quiet).unwrap();
    assert_eq!(recovered.len(), quiet.len());
    assert!(rms(&recovered) > rms(&quiet) * 5.);
    assert!(recovered.iter().all(|v| v.unsigned_abs() <= 26000));
}

#[cfg(any(windows, test))]
mod assets;
#[cfg(windows)]
mod native;
#[cfg(windows)]
mod precision;

#[tauri::command]
pub async fn voice_precision(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    if window.label() != "settings" {
        return Err("unavailable".into());
    }
    #[cfg(windows)]
    {
        precision::set(enabled).await
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("unavailable".into())
    }
}

/// Settings diagnostics. Never opens the microphone or changes an account or model.
#[tauri::command]
pub async fn voice_check(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("speech_unavailable".into())
    }
    #[cfg(windows)]
    {
        use tauri::{path::BaseDirectory, Manager};
        tauri::async_runtime::spawn_blocking(move || {
            let microphone = unsafe { windows::Win32::Media::Audio::waveInGetNumDevs() > 0 };
            let resources = native::resources(&app).is_ok();
            let small = precision::usable().is_some();
            let available = native::available_memory();
            let memory = memory_ready(available);
            let mut activation = "unavailable";
            let language = {
                let shared = app.state::<crate::Shared>();
                let settings = shared.settings.lock().unwrap_or_else(|e| e.into_inner());
                crate::voice_wake::preferred_language(settings.voice_input_language.code(), &settings.language)
            };
            if let (Some(windir), Ok(script)) = (
                std::env::var_os("WINDIR"),
                app.path()
                    .resolve("voice-tools/wake.ps1", BaseDirectory::Resource),
            ) {
                let exe = std::path::PathBuf::from(windir)
                    .join("System32/WindowsPowerShell/v1.0/powershell.exe");
                let args = [
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                ]
                .into_iter()
                .map(String::from)
                .chain([script.to_string_lossy().into_owned(), "-CheckOnly".into(), "-Language".into(), language.into()])
                .collect::<Vec<_>>();
                if let Ok(result) = crate::project_work::process::capture(&exe, &args, None, 12, 32)
                {
                    if result.success {
                        activation = match result.bytes.as_slice() {
                            b"phrase" => "phrase",
                            b"wake" => "wake",
                            _ => "unavailable",
                        };
                    }
                }
            }
            serde_json::json!({"microphone":microphone, "resources":resources,
                "memory":memory, "activation":activation, "precision":precision::selected(),"model":if small {"small"} else if voice_model(available)==BASE_MODEL {"base"}else{"tiny"}})
        })
        .await
        .map_err(|_| "speech_unavailable".to_string())
    }
}

#[cfg(windows)]
pub(crate) fn input_active() -> bool {
    native::active()
}

#[tauri::command]
pub async fn voice_input_start(
    app: tauri::AppHandle,
    request_id: String,
    wake_id: Option<String>,
    hands_free: Option<bool>,
) -> Result<(), String> {
    if uuid::Uuid::parse_str(&request_id).is_err() {
        return Err("invalid_speech_request".into());
    }
    #[cfg(windows)]
    {
        crate::voice_wake::release_microphone().await?;
        let clip = wake_id
            .map(|id| crate::voice_wake::take_phrase(&app, &id))
            .transpose()?;
        native::start(app, request_id, clip, hands_free.unwrap_or(false))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, wake_id, hands_free);
        Err("speech_unavailable".into())
    }
}
#[tauri::command]
pub fn voice_input_finish(request_id: String) -> Result<(), String> {
    if uuid::Uuid::parse_str(&request_id).is_err() {
        return Err("invalid_speech_request".into());
    }
    #[cfg(windows)]
    native::finish(&request_id);
    Ok(())
}
#[tauri::command]
pub fn voice_input_cancel(request_id: String) -> Result<(), String> {
    if uuid::Uuid::parse_str(&request_id).is_err() {
        return Err("invalid_speech_request".into());
    }
    #[cfg(windows)]
    native::cancel(Some(&request_id));
    Ok(())
}
pub fn cancel_all() {
    #[cfg(windows)]
    native::cancel(None);
}
pub fn initialize() {
    #[cfg(windows)]
    native::cleanup();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn delayed_audio_poll_keeps_submission_order_across_buffer_wrap() {
        let mut order = CaptureOrder::default();
        let mut ready = [true, true, false];
        assert_eq!(order.take(|i| ready[i]), Some(0));
        ready[0] = false;
        assert_eq!(order.take(|i| ready[i]), Some(1));
        // Buffer 2 was queued first; a delayed poll also finds newer 0 and 1 ready.
        ready = [true, true, true];
        assert_eq!(order.take(|i| ready[i]), Some(2));
        ready[2] = false;
        assert_eq!(order.take(|i| ready[i]), Some(0));
        ready[0] = false;
        assert_eq!(order.take(|i| ready[i]), Some(1));
        ready = [true, false, false];
        assert_eq!(order.take(|i| ready[i]), None);
    }
    #[test]
    fn pcm_is_bounded_and_encoded_as_mono_16khz_wav() {
        let data = wav(&[0, 32767, -32768]).unwrap();
        assert_eq!(&data[..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(data[24..28].try_into().unwrap()), 16000);
        assert_eq!(&data[44..], &[0, 0, 255, 127, 0, 128]);
        assert!(wav(&[]).is_err());
        assert!(wav(&vec![0; MAX_SAMPLES + 1]).is_err());
    }
    #[test]
    fn final_text_requires_supported_language_and_confident_lexical_tokens() {
        let valid = br#"{"result":{"language":"es"},"transcription":[{"text":" Abre Chrome","tokens":[{"id":100,"p":0.9},{"id":101,"p":0.8}]}]}"#;
        assert_eq!(transcript(valid).unwrap(), "Abre Chrome");
        for value in [
            serde_json::json!({"result":{"language":"fr"},"transcription":[{"text":"ouvre", "tokens":[{"id":100,"p":0.9}]}]}),
            serde_json::json!({"result":{"language":"es"},"transcription":[{"text":"aprobar", "tokens":[{"id":100,"p":0.1}]}]}),
            serde_json::json!({"result":{"language":"es"},"transcription":[{"text":"inventado", "tokens":[]}]}),
            serde_json::json!({"result":{"language":"en"},"transcription":[]}),
        ] {
            assert!(transcript(&serde_json::to_vec(&value).unwrap()).is_err());
        }
        assert!(transcript(&vec![b' '; 256 * 1024 + 1]).is_err());
    }
    #[test]
    fn recognition_reserves_memory_for_the_operating_system() {
        assert!(!memory_ready(MEMORY_FLOOR + MODEL_BUDGET - 1));
        assert!(memory_ready(MEMORY_FLOOR + MODEL_BUDGET));
    }
    #[test]
    fn silence_and_brief_noise_never_become_a_spoken_request() {
        let mut gate = SignalGate::default();
        // A live room has a nonzero noise floor. Digital startup zeros
        // have their own regression above, and are not a calibration.
        for _ in 0..10 {
            gate.push(&[10; 1600]);
        }
        assert!(!gate.has_speech());
        gate.push(&[2000; 1600]);
        assert!(!gate.has_speech());
        gate.push(&[2000; 1600]);
        gate.push(&[2000; 1600]);
        assert!(gate.has_speech());
        for _ in 0..11 {
            assert!(!gate.push(&[0; 1600]));
        }
        assert!(gate.push(&[0; 1600]));
    }
}
