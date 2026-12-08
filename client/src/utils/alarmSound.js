let audioCtx = null;

export async function unlockAlarmAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return false;

    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    return true;
  } catch {
    return false;
  }
}

export function playAlarmPulse(mode, muted = false) {
  if (muted) return;
  if (!audioCtx || audioCtx.state !== 'running') return;

  const now = audioCtx.currentTime;

  if (mode === 'DANGER') {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.linearRampToValueAtTime(1180, now + 0.22);
    osc.frequency.linearRampToValueAtTime(740, now + 0.45);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.24, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.5);
  } else if (mode === 'WARNING') {
    [0, 0.18].forEach((offset) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now + offset);

      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.16, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    });
  }
}

export function triggerDesktopNotification(nextSeverity, currentPpm, deviceId) {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;

  const isLeak = nextSeverity === 'DANGER';
  new Notification(
    isLeak
      ? `GAS LEAK ALARM (${currentPpm} PPM)`
      : `Gas Warning (${currentPpm} PPM)`,
    {
      body: isLeak
        ? `Critical gas level on ${deviceId}. Emergency shutoff active.`
        : `Elevated gas concentration detected on ${deviceId}.`,
      requireInteraction: isLeak,
    }
  );
}