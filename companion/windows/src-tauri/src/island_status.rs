// Windows media metadata stays in the island process. No audio capture or upload.
use crate::novo_account::SafeError;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    battery: Option<u8>,
    charging: bool,
    media: Option<Media>,
}

#[derive(Serialize)]
struct Media {
    source: String,
    title: String,
    artist: String,
    playing: bool,
    position: i64,
    duration: i64,
    previous: bool,
    next: bool,
    toggle: bool,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    Previous,
    Next,
    Play,
    Pause,
}

#[cfg(windows)]
mod native {
    use super::*;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Playback,
    };
    use windows::Win32::System::{
        Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
        WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    };

    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() }
        }
    }
    fn session<T>(run: impl FnOnce(&Session) -> windows::core::Result<T>) -> Option<T> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED).ok()? };
        let _guard = Apartment;
        let manager = Manager::RequestAsync().ok()?.get().ok()?;
        run(&manager.GetCurrentSession().ok()?).ok()
    }
    pub fn read() -> Status {
        let mut status = Status::default();
        let mut power = SYSTEM_POWER_STATUS::default();
        if unsafe { GetSystemPowerStatus(&mut power) }.is_ok()
            && power.BatteryLifePercent <= 100
            && power.BatteryFlag & 128 == 0
        {
            status.battery = Some(power.BatteryLifePercent);
            status.charging = power.BatteryFlag & 8 != 0;
        }
        status.media = session(|s| {
            let props = s.TryGetMediaPropertiesAsync()?.get()?;
            let playback = s.GetPlaybackInfo()?;
            let playing = playback.PlaybackStatus()? == Playback::Playing;
            let controls = playback.Controls()?;
            let (position, duration) = s
                .GetTimelineProperties()
                .and_then(|line| {
                    let start = line.StartTime()?.Duration;
                    Ok((
                        (line.Position()?.Duration - start) / 10000000,
                        (line.EndTime()?.Duration - start) / 10000000,
                    ))
                })
                .unwrap_or_default();
            Ok(Media {
                source: s.SourceAppUserModelId()?.to_string(),
                title: props.Title()?.to_string().chars().take(160).collect(),
                artist: props
                    .Artist()
                    .unwrap_or_default()
                    .to_string()
                    .chars()
                    .take(120)
                    .collect(),
                playing,
                position: position.max(0),
                duration: duration.max(0),
                previous: controls.IsPreviousEnabled()?,
                next: controls.IsNextEnabled()?,
                toggle: if playing {
                    controls.IsPauseEnabled()?
                } else {
                    controls.IsPlayEnabled()?
                },
            })
        });
        status
    }
    pub fn control(source: String, action: Transport) -> bool {
        session(|s| {
            if s.SourceAppUserModelId()?.to_string() != source {
                return Ok(false);
            }
            match action {
                Transport::Previous => s.TrySkipPreviousAsync()?.get(),
                Transport::Next => s.TrySkipNextAsync()?.get(),
                Transport::Pause => s.TryPauseAsync()?.get(),
                Transport::Play => s.TryPlayAsync()?.get(),
            }
        })
        .unwrap_or(false)
    }
}
#[cfg(not(windows))]
mod native {
    use super::*;
    pub fn read() -> Status {
        Status::default()
    }
    pub fn control(_: String, _: Transport) -> bool {
        false
    }
}

#[tauri::command]
pub async fn island_status(window: tauri::WebviewWindow) -> Result<Status, SafeError> {
    if window.label() != "island" {
        return Err(SafeError::new("permission_required"));
    }
    tauri::async_runtime::spawn_blocking(native::read)
        .await
        .map_err(|_| SafeError::new("unavailable"))
}
#[tauri::command]
pub async fn media_control(
    window: tauri::WebviewWindow,
    source: String,
    action: Transport,
) -> Result<bool, SafeError> {
    if window.label() != "island" || source.is_empty() || source.len() > 512 {
        return Err(SafeError::new("permission_required"));
    }
    tauri::async_runtime::spawn_blocking(move || native::control(source, action))
        .await
        .map_err(|_| SafeError::new("unavailable"))
}
