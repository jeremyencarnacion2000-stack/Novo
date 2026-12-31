#[cfg(windows)]
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

#[cfg(any(windows, test))]
pub(crate) fn preferred_language(selected: &str, ui: &str) -> &'static str {
    match selected {
        "es" => "es",
        "en" => "en",
        _ if ui.split('-').next() == Some("es") => "es",
        _ => "en",
    }
}

#[cfg(test)]
#[test]
fn wake_language_respects_explicit_choice_and_ui() {
    assert_eq!(preferred_language("auto", "es-DO"), "es");
    assert_eq!(preferred_language("auto", "en-US"), "en");
    assert_eq!(preferred_language("es", "en-US"), "es");
    assert_eq!(preferred_language("en", "es-DO"), "en");
}

#[cfg(windows)]
static ACTIVE: Mutex<Option<(String, Arc<AtomicBool>)>> = Mutex::new(None);

#[cfg(windows)]
struct Phrase {
    id: String,
    captured: std::time::Instant,
    pcm: Vec<i16>,
}
#[cfg(windows)]
static PHRASE: Mutex<Option<Phrase>> = Mutex::new(None);
#[cfg(windows)]
const FRESH: std::time::Duration = std::time::Duration::from_secs(5);

#[cfg(windows)]
pub fn take_phrase(app: &tauri::AppHandle, id: &str) -> Result<Vec<i16>, String> {
    use tauri::Manager;
    let shared = app.state::<crate::Shared>();
    let settings = shared.settings.lock().unwrap_or_else(|e| e.into_inner());
    if (settings.chat_provider == "codex" && !settings.voice_codex_enabled)
        || !settings.voice_wake_enabled
        || !settings.voice_conversation_enabled
        || settings.voice_input_mode != crate::settings::VoiceInputMode::Local
        || !crate::voice::session_unlocked()
    {
        return Err("speech_disabled".into());
    }
    let mut slot = PHRASE.lock().unwrap_or_else(|e| e.into_inner());
    slot.take_if(|p| p.id == id && p.captured.elapsed() < FRESH)
        .map(|p| p.pcm)
        .ok_or_else(|| "speech_uncertain".to_string())
}

#[cfg(windows)]
pub async fn release_microphone() -> Result<(), String> {
    for _ in 0..30 {
        {
            let active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
            let Some((_, cancel)) = active.as_ref() else {
                return Ok(());
            };
            cancel.store(true, Ordering::SeqCst);
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    Err("microphone_unavailable".into())
}

#[tauri::command]
pub async fn voice_wake_wait(
    app: tauri::AppHandle,
    shared: tauri::State<'_, crate::Shared>,
    request_id: String,
    stop_only: Option<bool>,
) -> Result<serde_json::Value, String> {
    #[cfg(not(windows))]
    {
        let _ = (app, shared, request_id, stop_only);
        Err("wake_unavailable".into())
    }
    #[cfg(windows)]
    {
        use tauri::{path::BaseDirectory, Manager};
        let language = {
            let settings = shared.settings.lock().unwrap_or_else(|e| e.into_inner());
            preferred_language(settings.voice_input_language.code(), &settings.language)
        };
        let allowed = || {
            let settings = shared.settings.lock().unwrap_or_else(|e| e.into_inner());
            preferred_language(settings.voice_input_language.code(), &settings.language) == language
                && settings.voice_wake_enabled
                && (settings.chat_provider != "codex" || settings.voice_codex_enabled)
                && settings.voice_input_mode == crate::settings::VoiceInputMode::Local
        };
        if uuid::Uuid::parse_str(&request_id).is_err()
            || !allowed()
            || !crate::voice::session_unlocked()
        {
            return Err("wake_unavailable".into());
        }
        if crate::voice_input::input_active() {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            return Ok(false.into());
        }
        let stop_only = stop_only.unwrap_or(false);
        let combined = !stop_only
            && shared
                .settings
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .voice_conversation_enabled;
        let script = app
            .path()
            .resolve("voice-tools/wake.ps1", BaseDirectory::Resource)
            .map_err(|_| "wake_unavailable")?;
        let exe = std::path::PathBuf::from(std::env::var_os("WINDIR").ok_or("wake_unavailable")?)
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
            if active.is_some() {
                return Err("wake_busy".into());
            }
            *active = Some((request_id.clone(), cancel.clone()));
        }
        let child_cancel = cancel.clone();
        let mut run = tauri::async_runtime::spawn_blocking(move || {
            let args = [
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ]
            .into_iter()
            .map(String::from)
            .chain([
                script.to_string_lossy().into_owned(),
                "-Language".into(),
                language.into(),
            ])
            .chain(stop_only.then(|| "-StopOnly".to_string()))
            .chain(combined.then(|| "-WithPhrase".to_string()))
            .collect::<Vec<_>>();
            crate::project_work::process::run_guarded(
                &exe,
                &args,
                None,
                None,
                45,
                if combined {
                    crate::voice_input::phrase::MAX_WAVE
                } else {
                    32
                },
                child_cancel,
            )
        });
        let mut tick = tokio::time::interval(std::time::Duration::from_millis(250));
        let result = loop {
            tokio::select! {
                result = &mut run => break result,
                _ = tick.tick() => {
                    if !allowed() || !crate::voice::session_unlocked() || crate::voice_input::input_active() {
                        cancel.store(true, Ordering::SeqCst);
                    }
                }
            }
        };
        *ACTIVE.lock().unwrap_or_else(|e| e.into_inner()) = None;
        if cancel.load(Ordering::SeqCst) {
            return Ok(false.into());
        }
        let result = result
            .map_err(|_| "wake_unavailable")?
            .map_err(|_| "wake_unavailable")?;
        if !result.success {
            return Err("wake_unavailable".into());
        }
        if !allowed() || !crate::voice::session_unlocked() || crate::voice_input::input_active() {
            return Ok(false.into());
        }
        if combined && result.bytes.starts_with(b"RIFF") {
            if let Some(pcm) = crate::voice_input::phrase::pcm(&result.bytes) {
                *PHRASE.lock().unwrap_or_else(|e| e.into_inner()) = Some(Phrase {
                    id: request_id.clone(),
                    captured: std::time::Instant::now(),
                    pcm,
                });
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(FRESH).await;
                    PHRASE
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .take_if(|p| p.id == request_id);
                });
                return Ok("phrase".into());
            }
            // This device returned an unsupported WAV. Start a fresh, announced turn.
            return Ok(true.into());
        }
        Ok((result.bytes == b"novo").into())
    }
}

#[tauri::command]
pub fn voice_wake_cancel(request_id: String) {
    #[cfg(windows)]
    PHRASE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take_if(|p| p.id == request_id);
    #[cfg(windows)]
    if let Some((_, cancel)) = ACTIVE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .filter(|(id, _)| id == &request_id)
    {
        cancel.store(true, Ordering::SeqCst);
    }
    #[cfg(not(windows))]
    let _ = request_id;
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn windows_can_parse_wake_worker_and_load_available_grammar_without_opening_microphone() {
        let worker =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/voice/wake.ps1");
        let result = std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(worker)
            .arg("-CheckOnly")
            .output()
            .unwrap();
        // A server runner may have no recognition language installed.
        if result.status.code() == Some(2) {
            return;
        }
        assert!(
            result.status.success(),
            "wake worker failed in Windows PowerShell: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        assert!(matches!(result.stdout.as_slice(), b"phrase" | b"wake"));
    }
}
