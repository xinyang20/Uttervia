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
        let frame_bytes = (rate as usize / 50).max(1) * 2;
        self.pending.extend_from_slice(pcm);
        let complete = self.pending.len() / frame_bytes * frame_bytes;
        for frame in self.pending[..complete].chunks_exact(frame_bytes) {
            let samples: Vec<f64> = frame
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]) as f64 / 32768.0)
                .collect();
            let mean = samples.iter().sum::<f64>() / samples.len() as f64;
            let energy =
                samples.iter().map(|s| (s - mean).powi(2)).sum::<f64>() / samples.len() as f64;
            if energy.sqrt() >= 0.003162 {
                self.active_frames += 1;
            }
        }
        self.pending.drain(..complete);
    }
    pub fn detected(&self) -> bool {
        self.active_frames >= 6
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
