const MIN_RMS: f64 = 0.003162;
const MIN_FRAMES: usize = 6;

fn frame_bytes(rate: u32) -> usize {
    (rate as usize / 50).max(1) * 2
}

fn frame_rms(frame: &[u8]) -> f64 {
    let count = (frame.len() / 2) as f64;
    let mut sum = 0.0;
    let mut squares = 0.0;
    for bytes in frame.chunks_exact(2) {
        let sample = i16::from_le_bytes([bytes[0], bytes[1]]) as f64;
        sum += sample;
        squares += sample * sample;
    }
    (squares / count - (sum / count).powi(2)).max(0.0).sqrt() / 32768.0
}

/// A local decoder sees one independent window at a time. Sustained, nearly
/// constant background noise can make it invent text even without a prompt.
pub(super) fn segment_has_activity(pcm: &[u8], rate: u32) -> bool {
    let mut levels: Vec<_> = pcm
        .chunks_exact(frame_bytes(rate))
        .map(frame_rms)
        // Include the quieter part of a noise floor straddling the silence gate.
        .filter(|&rms| rms >= MIN_RMS / 2.0)
        .collect();
    if levels.iter().filter(|&&rms| rms >= MIN_RMS).count() < MIN_FRAMES {
        return false;
    }
    // Keep the normal 120 ms gate for short utterances. With half a second
    // of audible frames, require at least 60 ms about 5 dB above the lower
    // fifth of the levels. Ignore digital silence when estimating that floor.
    if levels.len() < 25 {
        return true;
    }
    let fifth = levels.len() / 5;
    let floor = *levels.select_nth_unstable_by(fifth, f64::total_cmp).1;
    levels
        .iter()
        .filter(|&&rms| rms >= floor * 1.8)
        .take(3)
        .count()
        == 3
}

/// Conservative PCM16 silence gate, not a semantic voice detector. Require at
/// least 120 ms above -50 dBFS, ignoring DC offset and isolated microphone clicks.
/// Providers still decide whether audible audio contains speech.
#[derive(Default)]
pub struct AudioActivity {
    pending: Vec<u8>,
    active_frames: usize,
}
impl AudioActivity {
    pub fn push(&mut self, pcm: &[u8], rate: u32) {
        let frame_bytes = frame_bytes(rate);
        self.pending.extend_from_slice(pcm);
        let complete = self.pending.len() / frame_bytes * frame_bytes;
        for frame in self.pending[..complete].chunks_exact(frame_bytes) {
            if frame_rms(frame) >= MIN_RMS {
                self.active_frames += 1;
            }
        }
        self.pending.drain(..complete);
    }
    pub fn detected(&self) -> bool {
        self.active_frames >= MIN_FRAMES
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_windows_reject_steady_noise_but_keep_short_and_quiet_speech() {
        let frame = |level: i16| {
            (0..320).flat_map(move |i| (if i % 2 == 0 { level } else { -level }).to_le_bytes())
        };
        let mut pcm: Vec<u8> = (0..100).flat_map(|i| frame(115 + i % 16)).collect();
        assert!(!segment_has_activity(&pcm, 16000));
        let faint_noise: Vec<u8> = (0..60).flat_map(|i| frame(91 + i % 17)).collect();
        assert!(!segment_has_activity(&faint_noise, 16000));
        pcm.extend(frame(3000));
        assert!(!segment_has_activity(&pcm, 16000));
        pcm.extend((0..6).flat_map(|_| frame(255)));
        assert!(segment_has_activity(&pcm, 16000));
        assert!(segment_has_activity(&pcm[..6 * 640], 16000));
        assert!(!segment_has_activity(&pcm[..5 * 640], 16000));
    }

    #[test]
    fn rejects_silence_dc_low_noise_and_clicks_but_accepts_audible_audio() {
        for amplitude in [0i16, 20] {
            let pcm: Vec<u8> = (0..16000)
                .flat_map(|i| (if i % 2 == 0 { amplitude } else { -amplitude }).to_le_bytes())
                .collect();
            let mut gate = AudioActivity::default();
            for chunk in pcm.chunks(333) {
                gate.push(chunk, 16000);
            }
            assert!(!gate.detected());
        }
        let mut gate = AudioActivity::default();
        gate.push(&[255; 32000], 16000);
        assert!(!gate.detected());
        let audible: Vec<u8> = (0..3200)
            .flat_map(|i| (if i % 2 == 0 { 500i16 } else { -500i16 }).to_le_bytes())
            .collect();
        gate.push(&audible[..640], 16000);
        assert!(!gate.detected());
        gate.push(&audible[640..], 16000);
        assert!(gate.detected());
        assert!(!AudioActivity::default().detected());
    }
}
