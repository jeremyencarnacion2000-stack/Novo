// Fixed 16 kHz PCM. A complementary filter bank lets us attenuate steady
// fan noise in one band without muting consonants in the other bands.
use super::MAX_SAMPLES;

const FRAME: usize = 320;
const BANDS: usize = 6;
type Bands = [f64; BANDS];

fn split(pcm: &[i16]) -> Vec<Bands> {
    let mut low = [0.; BANDS];
    // One-pole sections at 70, 180, 420, 950, 2000 and 4000 Hz.
    let coefficients = [70., 180., 420., 950., 2000., 4000.]
        .map(|hz| 1. - (-std::f64::consts::TAU * hz / 16000.).exp());
    pcm.iter()
        .map(|&s| {
            let x = f64::from(s);
            for (v, k) in low.iter_mut().zip(coefficients) {
                *v += (x - *v) * k;
            }
            // Sum of the bands equals the input less the 70 Hz low-pass.
            std::array::from_fn(|i| low.get(i + 1).copied().unwrap_or(x) - low[i])
        })
        .collect()
}

fn power(frame: &[Bands]) -> Bands {
    std::array::from_fn(|b| frame.iter().map(|v| v[b] * v[b]).sum::<f64>() / frame.len() as f64)
}

pub(super) fn enhance(samples: &[i16]) -> Option<Vec<i16>> {
    if !(4800..=MAX_SAMPLES).contains(&samples.len()) {
        return None;
    }
    let bands = split(samples);
    let frames: Vec<_> = bands.chunks(FRAME).map(power).collect();
    let mut levels: Vec<_> = frames.iter().map(|p| p.iter().sum::<f64>()).collect();
    levels.sort_by(f64::total_cmp);
    let floor = levels[levels.len() / 8];
    // Ignore silence, steady tones and isolated clicks. Do not rely on
    // this stage to detect speech: both passes still require Silero.
    if levels[levels.len() - 4] < (floor * 2.25).max(35. * 35.) {
        return None;
    }
    let noise: Bands = std::array::from_fn(|b| {
        let mut sorted: Vec<_> = frames.iter().map(|p| p[b]).collect();
        sorted.sort_by(f64::total_cmp);
        sorted[sorted.len() / 8]
    });
    let mut gain = [1.; BANDS];
    let mut cleaned = Vec::with_capacity(samples.len());
    let mut peak = 0_f64;
    for (i, chunk) in bands.chunks(FRAME).enumerate() {
        let target: Bands = std::array::from_fn(|b| {
            // Look ahead 20 ms to open the filter before the next onset.
            let signal = frames[i][b].max(frames[(i + 1).min(frames.len() - 1)][b]);
            (1. - 1.15 * noise[b] / signal.max(1.)).clamp(0.22, 1.)
        });
        for sample in chunk {
            let mut value = 0.;
            for b in 0..BANDS {
                gain[b] += (target[b] - gain[b]) * if target[b] > gain[b] { 0.025 } else { 0.002 };
                value += gain[b] * sample[b];
            }
            peak = peak.max(value.abs());
            cleaned.push(value);
        }
    }
    let factor = (26000. / peak.max(1.)).min(12.);
    Some(
        cleaned
            .into_iter()
            .map(|v| (v * factor).round() as i16)
            .collect(),
    )
}

// Keep context for Silero even when SAPI supplies a tightly trimmed phrase.
// Skip padding for an already full recording, never truncate the last word.
pub(super) fn pad(samples: &[i16]) -> Vec<i16> {
    let margin = (MAX_SAMPLES.saturating_sub(samples.len()) / 2).min(3200);
    let mut out = vec![0; samples.len() + margin * 2];
    out[margin..margin + samples.len()].copy_from_slice(samples);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::voice_input::rms;

    #[test]
    fn reduces_stationary_hum_and_preserves_onsets_and_tail() {
        let mut signal = Vec::new();
        for i in 0..48000 {
            let t = i as f64 * std::f64::consts::TAU / 16000.;
            let fan = 830. * (90. * t).sin() + 120. * (270. * t).sin();
            let speech = if (9600..33600).contains(&i) {
                1550. * (720. * t).sin() + 700. * (3100. * t).sin()
            } else {
                0.
            };
            signal.push((fan + speech) as i16);
        }
        let ratio = |x: &[i16]| rms(&x[9600..12800]) / rms(&x[3200..8000]);
        let out = enhance(&signal).unwrap();
        assert!(ratio(&out) > 2. * ratio(&signal));
        assert_eq!(out.len(), signal.len());
        assert!(out.iter().all(|s| s.unsigned_abs() <= 26000));
        assert!(enhance(&signal[..9300]).is_none());
        let padded = pad(&out);
        assert_eq!(padded[3200..3200 + out.len()], out);
        assert_eq!(pad(&vec![23; MAX_SAMPLES]), vec![23; MAX_SAMPLES]);
    }
}
