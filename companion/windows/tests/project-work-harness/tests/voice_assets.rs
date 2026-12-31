// Standalone test of the production verifier. No Tauri, microphone, desktop
// permissions or user data. Missing packaged assets are fatal in this test.
#[path = "../../../src-tauri/src/voice_input/assets.rs"]
mod assets;

use std::{
    path::Path,
    sync::{atomic::AtomicBool, Arc},
    time::{Duration, Instant},
};

#[test]
#[ignore = "requires the verified Windows speech bundle"]
fn bundled_models_overlap_capture() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../resources/voice")
        .canonicalize()
        .unwrap();
    let mut serial = Vec::new();
    let mut remaining = Vec::new();
    for trial in 0..5 {
        let mut background = None;
        let start = Instant::now();
        let checked = assets::Preflight::default()
            .complete(&root, || false, &mut background)
            .unwrap();
        serial.push(start.elapsed().as_millis());
        assert!(background.is_none());
        drop(checked);
        let mut worker = assets::Preflight::default();
        worker.start(root.clone(), Arc::new(AtomicBool::new(false)));
        std::thread::sleep(Duration::from_millis(1200));
        let start = Instant::now();
        let pinned = worker.complete(&root, || false, &mut background).unwrap();
        remaining.push(start.elapsed().as_millis());
        println!("VOICE_CHECK trial={trial} model_ms={}", background.unwrap());
        for file in [
            "ggml-base-q5_1.bin",
            "ggml-tiny-q5_1.bin",
            "ggml-silero-v6.2.0.bin",
        ] {
            assert!(std::fs::File::open(root.join(file)).is_ok());
        }
        drop(pinned);
    }
    serial.sort_unstable();
    remaining.sort_unstable();
    println!(
        "VOICE_CHECK os={} serial_median_ms={} remaining_median_ms={}",
        std::env::consts::OS,
        serial[2],
        remaining[2]
    );
}
