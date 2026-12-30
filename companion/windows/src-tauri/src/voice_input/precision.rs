// The optional model is data, never an executable. No device credentials,
// microphone data or account tokens are sent to the download host.
use super::native::available_memory;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

pub(super) const FILE: &str = "ggml-small-q5_1.bin";
const READY: u64 = 1664 * 1024 * 1024;
static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(serde::Deserialize)]
struct Asset {
    name: String,
    size: u64,
    sha256: String,
    url: String,
}
fn asset() -> Asset {
    serde_json::from_str(include_str!("../../../voice-precision.json")).expect("pinned Small model")
}
fn root() -> PathBuf {
    crate::platform::local_dir().join("voice-models")
}
fn verified(path: &Path, spec: &Asset) -> bool {
    let Ok(info) = path.symlink_metadata() else {
        return false;
    };
    if !info.is_file() || info.len() != spec.size {
        return false;
    }
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut hash = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => hash.update(&buf[..n]),
            Err(_) => return false,
        }
    }
    format!("{:x}", hash.finalize()) == spec.sha256
}

pub(super) fn selected() -> bool {
    root().join("small.enabled").is_file()
}
pub(super) fn ready() -> bool {
    available_memory() >= READY
}
pub(super) fn usable() -> Option<PathBuf> {
    if !selected() || !ready() {
        return None;
    }
    let path = root().join(FILE);
    (verified(&path, &asset()) && selected() && ready()).then_some(path)
}

struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub(super) async fn set(enabled: bool) -> Result<(), String> {
    let _guard = BUSY.try_lock().map_err(|_| "busy")?;
    let dir = root();
    let marker = dir.join("small.enabled");
    if !enabled {
        if marker.exists() {
            fs::remove_file(marker).map_err(|_| "storage")?;
        }
        return Ok(());
    }
    let spec = asset();
    if spec.name != FILE {
        return Err("integrity".into());
    }
    crate::platform::ensure_private_dir(&dir).map_err(|_| "storage")?;
    let path = dir.join(FILE);
    let cached = path.clone();
    if !tauri::async_runtime::spawn_blocking(move || verified(&cached, &asset()))
        .await
        .map_err(|_| "storage")?
    {
        let mut response = reqwest::Client::builder()
            .https_only(true)
            .timeout(Duration::from_secs(300))
            .connect_timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| "offline")?
            .get(&spec.url)
            .send()
            .await
            .map_err(|_| "offline")?
            .error_for_status()
            .map_err(|_| "offline")?;
        if response.content_length().is_some_and(|n| n != spec.size) {
            return Err("integrity".into());
        }
        let tmp = Temp(dir.join(format!("{}.part", uuid::Uuid::new_v4())));
        let mut out = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp.0)
            .map_err(|_| "storage")?;
        let mut hash = Sha256::new();
        let mut size = 0;
        while let Some(bytes) = response.chunk().await.map_err(|_| "offline")? {
            size += bytes.len() as u64;
            if size > spec.size {
                return Err("integrity".into());
            }
            hash.update(&bytes);
            out.write_all(&bytes).map_err(|_| "storage")?;
        }
        if size != spec.size || format!("{:x}", hash.finalize()) != spec.sha256 {
            return Err("integrity".into());
        }
        out.sync_all().map_err(|_| "storage")?;
        drop(out);
        fs::rename(&tmp.0, &path).map_err(|_| "storage")?;
    }
    fs::write(marker, b"1").map_err(|_| "storage".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cache_is_checked_before_use() {
        let mut spec = asset();
        assert_eq!(spec.name, FILE);
        assert!(spec
            .url
            .starts_with("https://huggingface.co/ggerganov/whisper.cpp/resolve/"));
        let tmp = Temp(std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        fs::write(&tmp.0, b"abc").unwrap();
        assert!(!verified(&tmp.0, &spec));
        spec.size = 3;
        spec.sha256 = format!("{:x}", Sha256::digest(b"abc"));
        assert!(verified(&tmp.0, &spec));
        fs::write(&tmp.0, b"abd").unwrap();
        assert!(!verified(&tmp.0, &spec));
    }
}
