// Keep verified models open through both decoder passes. No process-wide cache.
// An unsuccessful capture must stop and join its own verifier.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Instant,
};

const INVALID: &str = "speech_resources_invalid";
const MISSING: &str = "speech_resources_missing";

#[derive(Deserialize)]
struct Manifest {
    files: Vec<Resource>,
}
#[derive(Deserialize)]
struct Resource {
    name: String,
    size: u64,
    sha256: String,
}

fn manifest() -> Result<Manifest, String> {
    let spec: Manifest = serde_json::from_str(include_str!("../../../voice-resources.lock.json"))
        .map_err(|_| INVALID)?;
    if spec.files.is_empty() {
        return Err(INVALID.into());
    }
    Ok(spec)
}

fn verify(path: &Path, spec: &Resource, cancelled: impl Fn() -> bool) -> Result<fs::File, String> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_SHARE_READ. Reject concurrent writers or replacement.
        options.share_mode(1);
    }
    let mut input = options.open(path).map_err(|_| MISSING)?;
    let info = input.metadata().map_err(|_| INVALID)?;
    if !info.is_file()
        || info.len() != spec.size
        || !fs::symlink_metadata(path).map_err(|_| INVALID)?.is_file()
    {
        return Err(INVALID.into());
    }
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        if cancelled() {
            return Err("cancelled".into());
        }
        let n = input.read(&mut buffer).map_err(|_| INVALID)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    if format!("{:x}", hash.finalize()) != spec.sha256 {
        return Err(INVALID.into());
    }
    Ok(input)
}

pub(super) struct Models {
    root: PathBuf,
    files: Vec<(String, fs::File)>,
}

impl Models {
    fn read(root: PathBuf, spec: &Manifest, cancelled: impl Fn() -> bool) -> Result<Self, String> {
        let mut files = Vec::new();
        for item in spec.files.iter().filter(|f| f.name.ends_with(".bin")) {
            let file = verify(&root.join(&item.name), item, &cancelled)?;
            files.push((item.name.clone(), file));
        }
        Ok(Self { root, files })
    }

    // Always repeat the directory check after capture and hash the executable,
    // DLLs and other resources immediately before use.
    fn finish(
        self,
        root: &Path,
        spec: &Manifest,
        cancelled: impl Fn() -> bool,
    ) -> Result<Self, String> {
        if self.root != root || !fs::symlink_metadata(root).map_err(|_| MISSING)?.is_dir() {
            return Err(INVALID.into());
        }
        for entry in fs::read_dir(root).map_err(|_| MISSING)? {
            let entry = entry.map_err(|_| INVALID)?;
            if !entry.file_type().map_err(|_| INVALID)?.is_file()
                || !spec
                    .files
                    .iter()
                    .any(|p| p.name == entry.file_name().to_string_lossy())
            {
                return Err(INVALID.into());
            }
        }
        for item in &spec.files {
            if cancelled() {
                return Err("cancelled".into());
            }
            let path = root.join(&item.name);
            if self.files.iter().any(|(name, _)| *name == item.name) {
                if fs::metadata(path).map_err(|_| MISSING)?.len() != item.size {
                    return Err(INVALID.into());
                }
            } else {
                verify(&path, item, &cancelled)?;
            }
        }
        Ok(self)
    }
}

type Background = thread::JoinHandle<(Result<Models, String>, u64)>;

#[derive(Default)]
pub(super) struct Preflight {
    stop: Arc<AtomicBool>,
    job: Option<Background>,
}

impl Preflight {
    pub(super) fn start(&mut self, root: PathBuf, cancelled: Arc<AtomicBool>) {
        if self.job.is_some() {
            return;
        }
        let stop = self.stop.clone();
        self.job = thread::Builder::new()
            .name("novo-voice-verify".into())
            .spawn(move || {
                let now = Instant::now();
                let result = manifest().and_then(|m| {
                    Models::read(root, &m, || {
                        stop.load(Ordering::Relaxed) || cancelled.load(Ordering::SeqCst)
                    })
                });
                (result, now.elapsed().as_millis() as u64)
            })
            .ok();
    }
    pub(super) fn complete(
        &mut self,
        root: &Path,
        cancelled: impl Fn() -> bool,
        elapsed: &mut Option<u64>,
    ) -> Result<Models, String> {
        let spec = manifest()?;
        let models = if let Some(job) = self.job.take() {
            let (result, ms) = job.join().map_err(|_| INVALID)?;
            *elapsed = Some(ms);
            result?
        } else {
            // Combined wake clips, manual dictation, diagnostics and spawn failure.
            Models::read(root.to_path_buf(), &spec, &cancelled)?
        };
        models.finish(root, &spec, cancelled)
    }
}

impl Drop for Preflight {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(job) = self.job.take() {
            let _ = job.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn example() -> (Fixture, Manifest) {
        let dir =
            Fixture(std::env::temp_dir().join(format!("voice-verify-{}", uuid::Uuid::new_v4())));
        fs::create_dir(&dir.0).unwrap();
        let files = ["model.bin", "decoder.exe"]
            .into_iter()
            .map(|name| {
                let bytes = b"test data";
                fs::write(dir.0.join(name), bytes).unwrap();
                Resource {
                    name: name.into(),
                    size: bytes.len() as u64,
                    sha256: format!("{:x}", Sha256::digest(bytes)),
                }
            })
            .collect();
        (dir, Manifest { files })
    }
    #[test]
    fn pins_model_and_checks_other_files_at_use() {
        let (dir, m) = example();
        let read = || Models::read(dir.0.clone(), &m, || false).unwrap();
        let models = read();
        assert_eq!(models.files.len(), 1);
        assert!(models.finish(&dir.0, &m, || false).is_ok());
        let models = read();
        fs::write(dir.0.join("unexpected.dll"), b"x").unwrap();
        assert!(models.finish(&dir.0, &m, || false).is_err());
        fs::remove_file(dir.0.join("unexpected.dll")).unwrap();
        let models = read();
        fs::write(dir.0.join("decoder.exe"), b"bad bytes").unwrap();
        assert!(models.finish(&dir.0, &m, || false).is_err());
    }
    #[test]
    fn rejects_cancellation_tampering_and_invalid_root() {
        let (dir, m) = example();
        assert!(Models::read(dir.0.clone(), &m, || true).is_err());
        let models = Models::read(dir.0.clone(), &m, || false).unwrap();
        assert!(models.finish(&dir.0.join("changed"), &m, || false).is_err());
        fs::write(dir.0.join("model.bin"), b"bad bytes").unwrap();
        assert!(Models::read(dir.0.clone(), &m, || false).is_err());
        fs::remove_file(dir.0.join("model.bin")).unwrap();
        assert!(Models::read(dir.0.clone(), &m, || false).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn model_cannot_change_until_the_turn_finishes() {
        let (dir, m) = example();
        let path = dir.0.join("model.bin");
        let models = Models::read(dir.0.clone(), &m, || false).unwrap();
        assert!(fs::write(&path, b"bad bytes").is_err());
        assert!(fs::remove_file(&path).is_err());
        let models = models.finish(&dir.0, &m, || false).unwrap();
        assert!(fs::write(&path, b"bad bytes").is_err());
        drop(models);
        fs::write(&path, b"bad bytes").unwrap();
    }
    #[test]
    fn background_failure_does_not_bypass_checks() {
        let (dir, _) = example();
        let mut v = Preflight::default();
        let mut ms = None;
        v.start(dir.0.clone(), Arc::new(AtomicBool::new(false)));
        assert!(v.complete(&dir.0, || false, &mut ms).is_err());
        assert!(ms.is_some());
        assert!(v.job.is_none());
    }
}
