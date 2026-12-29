// Only the audio belonging to the recognition result crosses the worker pipe.
// Accept bounded mono PCM from SAPI, never paths or recognizer-provided text.
pub(crate) const MAX_WAVE: usize = 48_000 * 2 * 20 + 4096;

pub(crate) fn pcm(wave: &[u8]) -> Option<Vec<i16>> {
    if wave.len() > MAX_WAVE || wave.get(..4)? != b"RIFF" || wave.get(8..12)? != b"WAVE" {
        return None;
    }
    let word = |b: &[u8]| Some(u16::from_le_bytes(b.get(..2)?.try_into().ok()?));
    let size = |b: &[u8]| Some(u32::from_le_bytes(b.get(..4)?.try_into().ok()?) as usize);
    if size(&wave[4..])?.checked_add(8)? != wave.len() {
        return None;
    }
    let mut chunks = &wave[12..];
    let mut rate = None;
    let mut samples = None;
    while !chunks.is_empty() {
        let len = size(chunks.get(4..)?)?;
        let end = 8usize.checked_add(len)?;
        let part = chunks.get(8..end)?;
        match &chunks[..4] {
            b"fmt " => {
                if rate.is_some()
                    || part.len() < 16
                    || word(part)? != 1
                    || word(&part[2..])? != 1
                    || word(&part[14..])? != 16
                    || word(&part[12..])? != 2
                {
                    return None;
                }
                rate = Some(size(&part[4..])?);
            }
            b"data" => {
                if samples.is_some() || len % 2 != 0 {
                    return None;
                }
                samples = Some(part);
            }
            _ => {}
        }
        chunks = chunks.get(end.checked_add(len % 2)?..)?;
    }
    let rate = rate?;
    let samples = samples?;
    if !(8000..=48000).contains(&rate) || samples.len() < rate || samples.len() > rate * 40 {
        return None;
    }
    let raw: Vec<_> = samples
        .chunks_exact(2)
        .map(|x| i16::from_le_bytes([x[0], x[1]]))
        .collect();
    if rate == 16000 {
        return Some(raw);
    }
    let count = raw.len() * 16000 / rate;
    let mut result = Vec::with_capacity(count);
    for i in 0..count {
        let phase = i * rate;
        let index = phase / 16000;
        let weight = (phase % 16000) as i32;
        let a = i32::from(raw[index]);
        let b = i32::from(raw[(index + 1).min(raw.len() - 1)]);
        result.push(((a * (16000 - weight) + b * weight) / 16000) as i16);
    }
    Some(result)
}

// Require both the wake grammar and an independently decoded whole word.
// A missing or ambiguous prefix must never turn a sentence into a command.
pub(super) fn command(text: String) -> Result<String, String> {
    let text = text.trim_start_matches([' ', '¿', '¡']);
    let rest = text
        .get(4..)
        .filter(|_| text[..4].eq_ignore_ascii_case("novo"))
        .filter(|r| r.starts_with([' ', ',', ':', '.', '!', '?', '¿', '¡']))
        .ok_or("speech_uncertain")?;
    let body = rest.trim_start_matches([' ', ',', ':', '.', '!', '?']);
    if !body.chars().any(char::is_alphanumeric) {
        return Err("speech_uncertain".into());
    }
    Ok(body.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wake_phrase_requires_complete_prefix_and_a_request() {
        for invalid in [
            "Novo",
            "Novedad",
            "Novoa abre Editor",
            "No, abre Editor",
            "Hola Novo abre",
            "ñ",
            "Novo...",
        ] {
            assert!(command(invalid.into()).is_err());
        }
        assert_eq!(
            command("Novo, ¿puedes abrir Editor?".into()).unwrap(),
            "¿puedes abrir Editor?"
        );
        assert_eq!(
            command("NOVO no abras nada".into()).unwrap(),
            "no abras nada"
        );
    }
    #[test]
    fn wake_pcm_accepts_bounded_audio_and_rejects_incomplete_results() {
        let mut bytes = super::super::wav(&[150; 16000]).unwrap();
        assert_eq!(pcm(&bytes).unwrap(), vec![150; 16000]);
        bytes[24..28].copy_from_slice(&32000u32.to_le_bytes());
        assert_eq!(pcm(&bytes).unwrap().len(), 8000);
        bytes[22] = 2;
        assert!(pcm(&bytes).is_none());
        for n in 0..bytes.len() {
            assert!(pcm(&bytes[..n]).is_none());
        }
    }
}
