import React, { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Cpu,
  History,
  Lock,
  Power,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';

const SERVER_URL =
  import.meta.env.VITE_SERVER_URL || 'https://smart-gas-leak-system.onrender.com';

const STORAGE_KEY = 'gasguard_console_state_v1';
const WARN_THRESHOLD = 300;
const DANGER_THRESHOLD = 600;
const MAX_CHART_PPM = 800;
const MAX_HISTORY_POINTS = 60;
const MAX_AUDIT_LOGS = 50;

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function getEventKey(event, fallbackIdx = 0) {
  if (!event) return `ev-${fallbackIdx}`;
  if (event.id !== undefined && event.id !== null) return `id-${event.id}`;
  const state = event.valve_state || event.valveState || '';
  const trigger = event.trigger_source || event.trigger || '';
  const ts = event.created_at || event.timestamp || '';
  const val = event.ppm ?? event.sensor_ppm ?? '';
  return `${state}|${trigger}|${ts}|${val}`;
}

function mergeEvents(incoming, existing) {
  const map = new Map();
  [...(Array.isArray(incoming) ? incoming : []), ...(Array.isArray(existing) ? existing : [])].forEach(
    (item, idx) => {
      if (!item) return;
      const key = getEventKey(item, idx);
      if (!map.has(key)) {
        map.set(key, item);
      }
    }
  );
  return Array.from(map.values()).slice(0, MAX_AUDIT_LOGS);
}

export default function App() {
  const saved = useMemo(() => loadSavedState(), []);

  const [connected, setConnected] = useState(false);
  const [ppm, setPpm] = useState(
    typeof saved?.ppm === 'number' ? saved.ppm : 0
  );
  const [valveState, setValveState] = useState(saved?.valveState || 'CLOSED');
  const [deviceId, setDeviceId] = useState(saved?.deviceId || 'ESP32_KITCHEN_01');
  const [lastUpdated, setLastUpdated] = useState(
    saved?.lastUpdated ? new Date(saved.lastUpdated) : null
  );
  const [history, setHistory] = useState(
    Array.isArray(saved?.history) ? saved.history.slice(-MAX_HISTORY_POINTS) : []
  );
  const [auditLogs, setAuditLogs] = useState(
    Array.isArray(saved?.auditLogs) ? saved.auditLogs.slice(0, MAX_AUDIT_LOGS) : []
  );
  const [pendingCommand, setPendingCommand] = useState(false);

  // Alarm & notification state
  const [alarmMuted, setAlarmMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [alarmAcknowledged, setAlarmAcknowledged] = useState(false);
  const [browserNotifPermission, setBrowserNotifPermission] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const audioCtxRef = useRef(null);
  const alarmIntervalRef = useRef(null);
  const prevSeverityRef = useRef('SAFE');

  // Persist telemetry, chart points, and audit log across refreshes & tab closes
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ppm,
          valveState,
          deviceId,
          lastUpdated: lastUpdated ? lastUpdated.toISOString() : null,
          history: history.slice(-MAX_HISTORY_POINTS),
          auditLogs: auditLogs.slice(0, MAX_AUDIT_LOGS),
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [ppm, valveState, deviceId, lastUpdated, history, auditLogs]);

  const severity = useMemo(() => {
    if (ppm >= DANGER_THRESHOLD) return 'DANGER';
    if (ppm >= WARN_THRESHOLD) return 'WARNING';
    return 'SAFE';
  }, [ppm]);

  const unlockAudio = async () => {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContextClass();
      }
      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
      setAudioUnlocked(true);

      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        const perm = await Notification.requestPermission();
        setBrowserNotifPermission(perm);
      }
    } catch {
      // Ignore audio unlock errors if blocked
    }
  };

  useEffect(() => {
    const onFirstInteract = () => {
      unlockAudio();
    };
    window.addEventListener('pointerdown', onFirstInteract, { once: true });
    window.addEventListener('keydown', onFirstInteract, { once: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstInteract);
      window.removeEventListener('keydown', onFirstInteract);
    };
  }, []);

  const playAlarmPulse = (mode) => {
    if (alarmMuted) return;
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;

    if (mode === 'DANGER') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.linearRampToValueAtTime(1180, now + 0.22);
      osc.frequency.linearRampToValueAtTime(740, now + 0.45);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.24, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.5);
    } else if (mode === 'WARNING') {
      [0, 0.18].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(660, now + offset);

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.16, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.15);
      });
    }
  };

  const triggerDesktopNotification = (nextSeverity, currentPpm) => {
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
  };

  useEffect(() => {
    const prev = prevSeverityRef.current;

    if (severity !== prev) {
      if (severity === 'SAFE') {
        setAlarmAcknowledged(false);
      } else if (
        (severity === 'WARNING' && prev === 'SAFE') ||
        severity === 'DANGER'
      ) {
        setAlarmAcknowledged(false);
        triggerDesktopNotification(severity, ppm);
      }
      prevSeverityRef.current = severity;
    }

    if (alarmIntervalRef.current) {
      clearInterval(alarmIntervalRef.current);
      alarmIntervalRef.current = null;
    }

    const shouldSoundAlarm =
      (severity === 'DANGER' || severity === 'WARNING') &&
      !alarmMuted &&
      !alarmAcknowledged;

    if (shouldSoundAlarm) {
      playAlarmPulse(severity);
      const intervalMs = severity === 'DANGER' ? 900 : 2400;
      alarmIntervalRef.current = setInterval(() => {
        playAlarmPulse(severity);
      }, intervalMs);
    }

    return () => {
      if (alarmIntervalRef.current) {
        clearInterval(alarmIntervalRef.current);
        alarmIntervalRef.current = null;
      }
    };
  }, [severity, alarmMuted, alarmAcknowledged, ppm, deviceId]);

  useEffect(() => {
    let isMounted = true;

    const fetchInitialState = async () => {
      try {
        const [statusRes, logsRes] = await Promise.all([
          fetch(`${SERVER_URL}/api/status`).catch(() => null),
          fetch(`${SERVER_URL}/api/events`).catch(() => null),
        ]);

        if (!isMounted) return;

        if (statusRes && statusRes.ok) {
          const data = await statusRes.json();
          if (typeof data.ppm === 'number') setPpm(data.ppm);
          if (data.valveState) setValveState(data.valveState);
          if (data.deviceId) setDeviceId(data.deviceId);
          setLastUpdated(new Date());
        }

        if (logsRes && logsRes.ok) {
          const events = await logsRes.json();
          if (Array.isArray(events)) {
            setAuditLogs((prev) => mergeEvents(events, prev));
          }
        }
      } catch {
        // Persisted localStorage state stays visible if backend is waking up
      }
    };

    fetchInitialState();

    const socket = io(SERVER_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1500,
    });

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    socket.on('telemetry_update', (payload) => {
      if (!payload) return;
      const nextPpm = Number(payload.ppm ?? 0);
      const now = new Date();

      setPpm(nextPpm);
      if (payload.valveState) setValveState(payload.valveState);
      if (payload.deviceId) setDeviceId(payload.deviceId);
      setLastUpdated(now);

      setHistory((prev) => {
        const next = [
          ...prev,
          {
            ppm: nextPpm,
            time: now.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          },
        ];
        return next.slice(-MAX_HISTORY_POINTS);
      });
    });

    socket.on('valve_update', (payload) => {
      if (!payload) return;
      if (payload.valveState) setValveState(payload.valveState);
      if (payload.event) {
        setAuditLogs((prev) => mergeEvents([payload.event], prev));
      }
      setPendingCommand(false);
    });

    socket.on('valve_event', (event) => {
      if (!event) return;
      if (event.valve_state || event.valveState) {
        setValveState(event.valve_state || event.valveState);
      }
      setAuditLogs((prev) => mergeEvents([event], prev));
      setPendingCommand(false);
    });

    return () => {
      isMounted = false;
      socket.disconnect();
    };
  }, []);

  const handleValveAction = async (targetState) => {
    if (severity === 'DANGER' && targetState === 'OPEN') return;
    setPendingCommand(true);

    try {
      const res = await fetch(`${SERVER_URL}/api/valve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valveState: targetState,
          trigger: 'MANUAL_WEB',
          ppm,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.valveState) setValveState(data.valveState);
        if (data.event) {
          setAuditLogs((prev) => mergeEvents([data.event], prev));
        }
      }
    } finally {
      setTimeout(() => setPendingCommand(false), 350);
    }
  };

  const theme = {
    SAFE: {
      accentText: 'text-emerald-400',
      badgeBg: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
      cardBorder: 'border-emerald-500/25',
      barColor: 'bg-emerald-400',
      stroke: '#34d399',
      fillStart: 'rgba(52, 211, 153, 0.24)',
      fillEnd: 'rgba(52, 211, 153, 0.0)',
      label: 'NORMAL AIR QUALITY',
      Icon: ShieldCheck,
    },
    WARNING: {
      accentText: 'text-amber-400',
      badgeBg: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
      cardBorder: 'border-amber-500/45',
      barColor: 'bg-amber-400',
      stroke: '#fbbf24',
      fillStart: 'rgba(251, 191, 36, 0.26)',
      fillEnd: 'rgba(251, 191, 36, 0.0)',
      label: 'WARNING — ELEVATED GAS CONCENTRATION',
      Icon: AlertTriangle,
    },
    DANGER: {
      accentText: 'text-rose-400',
      badgeBg: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
      cardBorder: 'border-rose-500/55',
      barColor: 'bg-rose-500',
      stroke: '#fb7185',
      fillStart: 'rgba(251, 113, 133, 0.28)',
      fillEnd: 'rgba(251, 113, 133, 0.0)',
      label: 'ALARM — GAS LEAK DETECTED',
      Icon: ShieldAlert,
    },
  }[severity];

  const StatusIcon = theme.Icon;
  const isValveOpen = valveState === 'OPEN';
  const progressPct = Math.min(100, Math.max(2, (ppm / MAX_CHART_PPM) * 100));

  const chartGeometry = useMemo(() => {
    const width = 640;
    const height = 210;
    const padX = 12;
    const padY = 16;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const pointsData = history.length > 0 ? history : [{ ppm }];
    const count = pointsData.length;

    const coords = pointsData.map((pt, idx) => {
      const clamped = Math.min(MAX_CHART_PPM, Math.max(0, pt.ppm));
      const x =
        count === 1 ? padX + innerW : padX + (idx / (count - 1)) * innerW;
      const y = padY + innerH - (clamped / MAX_CHART_PPM) * innerH;
      return { x, y };
    });

    const linePath = coords
      .map(
        (c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`
      )
      .join(' ');

    const first = coords[0];
    const last = coords[coords.length - 1];
    const areaPath =
      coords.length > 1
        ? `${linePath} L ${last.x.toFixed(1)} ${(padY + innerH).toFixed(
            1
          )} L ${first.x.toFixed(1)} ${(padY + innerH).toFixed(1)} Z`
        : '';

    const warnY = padY + innerH - (WARN_THRESHOLD / MAX_CHART_PPM) * innerH;
    const dangerY = padY + innerH - (DANGER_THRESHOLD / MAX_CHART_PPM) * innerH;

    return { width, height, linePath, areaPath, last, warnY, dangerY };
  }, [history, ppm]);

  return (
    <div
      onClick={unlockAudio}
      className="min-h-screen bg-[#070b14] text-slate-100 antialiased selection:bg-emerald-500/30"
    >
      {/* Active Warning / Leak Alarm Banner */}
      {(severity === 'WARNING' || severity === 'DANGER') && (
        <div
          role="alert"
          className={`sticky top-0 z-40 border-b px-6 py-3 backdrop-blur-md ${
            severity === 'DANGER'
              ? 'animate-pulse border-rose-500/60 bg-rose-950/90 text-rose-100'
              : 'border-amber-500/50 bg-amber-950/85 text-amber-100'
          }`}
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {severity === 'DANGER' ? (
                <ShieldAlert className="h-5 w-5 shrink-0 text-rose-400" />
              ) : (
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
              )}
              <div className="text-xs sm:text-sm">
                <span className="font-bold tracking-wide">
                  {severity === 'DANGER'
                    ? `LEAK ALARM ACTIVE (${ppm} PPM):`
                    : `GAS WARNING ALERT (${ppm} PPM):`}
                </span>{' '}
                {severity === 'DANGER'
                  ? 'Hazardous gas threshold exceeded. Solenoid valve shutoff engaged.'
                  : 'Gas levels approaching hazard threshold. Inspect kitchen ventilation and appliances.'}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!audioUnlocked && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    unlockAudio();
                  }}
                  className="rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-white hover:bg-white/20"
                >
                  Enable Sound
                </button>
              )}
              {!alarmAcknowledged && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAlarmAcknowledged(true);
                  }}
                  className="rounded-lg border border-white/20 bg-black/30 px-3 py-1 text-xs font-semibold text-white hover:bg-black/50"
                >
                  Silence Alarm
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top Ambient Glow */}
      <div
        className={`pointer-events-none fixed inset-x-0 top-0 h-44 bg-gradient-to-b ${
          severity === 'DANGER'
            ? 'from-rose-950/35'
            : severity === 'WARNING'
            ? 'from-amber-950/25'
            : 'from-emerald-950/25'
        } to-transparent`}
      />

      {/* Top Navigation / Telemetry Header */}
      <header className="relative border-b border-slate-800/80 bg-[#0a101d]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/30 bg-[#0b1324] shadow-inner">
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6 text-emerald-400"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
              </svg>
            </div>

            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg font-semibold tracking-tight text-white sm:text-xl">
                  GasGuard Safety Console
                </h1>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wider ${theme.badgeBg}`}
                >
                  {severity}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 font-mono text-slate-300">
                  <Cpu className="h-3.5 w-3.5 text-slate-400" />
                  {deviceId}
                </span>
                <span className="text-slate-600">•</span>
                <span>MQ-2 Gas Sensor &amp; Solenoid Interlock</span>
              </div>
            </div>
          </div>

          {/* Right Status & Alarm Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                await unlockAudio();
                setAlarmMuted((prev) => !prev);
              }}
              title={alarmMuted ? 'Unmute alarm siren' : 'Mute alarm siren'}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                alarmMuted
                  ? 'border-slate-700 bg-slate-800/80 text-slate-400 hover:text-slate-200'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15'
              }`}
            >
              {alarmMuted ? (
                <>
                  <VolumeX className="h-3.5 w-3.5" />
                  <span>Alarm Muted</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-amber-400" />
                  <span>Alarm Armed</span>
                </>
              )}
            </button>

            {browserNotifPermission !== 'granted' &&
              browserNotifPermission !== 'unsupported' && (
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (typeof Notification !== 'undefined') {
                      const perm = await Notification.requestPermission();
                      setBrowserNotifPermission(perm);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
                >
                  <Bell className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Alerts</span>
                </button>
              )}

            <div
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium ${
                connected
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              {connected ? (
                <>
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                  </span>
                  <Wifi className="h-3.5 w-3.5" />
                  <span>Telemetry Stream Online</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5" />
                  <span>Reconnecting...</span>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Dashboard Grid */}
      <main className="relative mx-auto max-w-7xl px-6 py-7">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column */}
          <div className="flex flex-col gap-6 lg:col-span-5">
            {/* Gas Concentration Card */}
            <section
              className={`rounded-2xl border ${theme.cardBorder} bg-[#0d1424]/95 p-6 shadow-xl shadow-black/30`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                  LPG / Methane Concentration (MQ-2)
                </span>
                <StatusIcon className={`h-5 w-5 ${theme.accentText}`} />
              </div>

              <div className="mt-4 flex items-baseline gap-2.5">
                <span
                  className={`font-mono text-6xl font-bold tracking-tight tabular-nums ${theme.accentText}`}
                >
                  {ppm}
                </span>
                <span className="text-sm font-semibold tracking-wider text-slate-400">
                  PPM
                </span>
              </div>

              <p
                className={`mt-2 text-xs font-semibold tracking-wider ${theme.accentText}`}
              >
                {theme.label}
              </p>

              {/* Threshold Scale Bar */}
              <div className="mt-7">
                <div className="mb-2 flex justify-between font-mono text-[11px] text-slate-400">
                  <span>0 PPM</span>
                  <span className="text-amber-400/90">Warn: {WARN_THRESHOLD}</span>
                  <span className="text-rose-400/90">
                    Danger: {DANGER_THRESHOLD}
                  </span>
                </div>
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-800/90">
                  <div
                    className="absolute inset-y-0 z-10 w-0.5 bg-amber-400/60"
                    style={{
                      left: `${(WARN_THRESHOLD / MAX_CHART_PPM) * 100}%`,
                    }}
                  />
                  <div
                    className="absolute inset-y-0 z-10 w-0.5 bg-rose-400/60"
                    style={{
                      left: `${(DANGER_THRESHOLD / MAX_CHART_PPM) * 100}%`,
                    }}
                  />
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${theme.barColor}`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            </section>

            {/* Solenoid Gas Valve Actuator Card */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#0d1424]/95 p-6 shadow-xl shadow-black/30">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Solenoid Gas Valve Actuator
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Normally-Closed (NC) Fail-Safe Relay Interlock
                  </p>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide ${
                    isValveOpen
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {isValveOpen ? (
                    <>
                      <Unlock className="h-3.5 w-3.5" />
                      LINE OPEN
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5" />
                      LINE SHUT OFF
                    </>
                  )}
                </span>
              </div>

              <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={
                    pendingCommand || isValveOpen || severity === 'DANGER'
                  }
                  onClick={() => handleValveAction('OPEN')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/15 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 disabled:shadow-none"
                >
                  <Power className="h-4 w-4" />
                  Energize (Open Line)
                </button>

                <button
                  type="button"
                  disabled={pendingCommand || !isValveOpen}
                  onClick={() => handleValveAction('CLOSED')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-rose-600/20 transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 disabled:shadow-none"
                >
                  <Lock className="h-4 w-4" />
                  Emergency Shutoff
                </button>
              </div>

              {severity === 'DANGER' && (
                <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>
                    Safety interlock active: line cannot be energized while gas
                    exceeds {DANGER_THRESHOLD} PPM.
                  </span>
                </div>
              )}
            </section>
          </div>

          {/* Right Column */}
          <div className="flex flex-col gap-6 lg:col-span-7">
            {/* Real-Time Sensor Telemetry Chart */}
            <section className="rounded-2xl border border-slate-800/90 bg-[#0d1424]/95 p-6 shadow-xl shadow-black/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-emerald-400" />
                    <h2 className="text-base font-semibold text-white">
                      Real-Time MQ-2 Telemetry
                    </h2>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Live rolling concentration window (Parts Per Million)
                  </p>
                </div>

                <span className="rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 font-mono text-xs text-slate-300">
                  {lastUpdated
                    ? `Updated ${lastUpdated.toLocaleTimeString()}`
                    : 'Awaiting packet...'}
                </span>
              </div>

              <div className="mt-5 rounded-xl border border-slate-800/80 bg-[#080d18] p-4">
                <div className="relative">
                  <svg
                    viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                    className="h-52 w-full overflow-visible"
                  >
                    <defs>
                      <linearGradient
                        id="ppmAreaGrad"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop offset="0%" stopColor={theme.fillStart} />
                        <stop offset="100%" stopColor={theme.fillEnd} />
                      </linearGradient>
                    </defs>

                    {[0.25, 0.5, 0.75, 1].map((ratio) => {
                      const y = 16 + (chartGeometry.height - 32) * ratio;
                      return (
                        <line
                          key={ratio}
                          x1="12"
                          x2={chartGeometry.width - 12}
                          y1={y}
                          y2={y}
                          stroke="#1e293b"
                          strokeWidth="1"
                        />
                      );
                    })}

                    <line
                      x1="12"
                      x2={chartGeometry.width - 12}
                      y1={chartGeometry.dangerY}
                      y2={chartGeometry.dangerY}
                      stroke="#fb7185"
                      strokeOpacity="0.45"
                      strokeWidth="1.2"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={chartGeometry.width - 16}
                      y={chartGeometry.dangerY - 5}
                      textAnchor="end"
                      className="fill-rose-400/75 font-mono text-[10px]"
                    >
                      DANGER ({DANGER_THRESHOLD} PPM)
                    </text>

                    <line
                      x1="12"
                      x2={chartGeometry.width - 12}
                      y1={chartGeometry.warnY}
                      y2={chartGeometry.warnY}
                      stroke="#fbbf24"
                      strokeOpacity="0.45"
                      strokeWidth="1.2"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={chartGeometry.width - 16}
                      y={chartGeometry.warnY - 5}
                      textAnchor="end"
                      className="fill-amber-400/75 font-mono text-[10px]"
                    >
                      WARN ({WARN_THRESHOLD} PPM)
                    </text>

                    {chartGeometry.areaPath && (
                      <path
                        d={chartGeometry.areaPath}
                        fill="url(#ppmAreaGrad)"
                      />
                    )}

                    {chartGeometry.linePath && (
                      <path
                        d={chartGeometry.linePath}
                        fill="none"
                        stroke={theme.stroke}
                        strokeWidth="2.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}

                    {chartGeometry.last && (
                      <>
                        <circle
                          cx={chartGeometry.last.x}
                          cy={chartGeometry.last.y}
                          r="7"
                          fill={theme.stroke}
                          fillOpacity="0.22"
                        />
                        <circle
                          cx={chartGeometry.last.x}
                          cy={chartGeometry.last.y}
                          r="3.8"
                          fill={theme.stroke}
                        />
                      </>
                    )}
                  </svg>
                </div>
              </div>
            </section>

            {/* Preventive Shutoff & Valve Audit Log */}
            <section className="flex-1 rounded-2xl border border-slate-800/90 bg-[#0d1424]/95 p-6 shadow-xl shadow-black/30">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-slate-400" />
                  <h2 className="text-base font-semibold text-white">
                    Preventive Shutoff &amp; Valve Audit Log
                  </h2>
                </div>
                <span className="text-xs font-medium text-slate-400">
                  {auditLogs.length}{' '}
                  {auditLogs.length === 1 ? 'event' : 'events'} saved
                </span>
              </div>

              <div className="mt-4 max-h-60 space-y-2.5 overflow-y-auto pr-1">
                {auditLogs.length === 0 ? (
                  <div className="flex items-center gap-3 rounded-xl border border-slate-800/80 bg-[#080d18] px-4 py-4 text-xs text-slate-400">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>
                      System armed and monitoring. 
                    </span>
                  </div>
                ) : (
                  auditLogs.map((item, idx) => {
                    const state =
                      item.valve_state || item.valveState || 'CLOSED';
                    const isOpenEvent = state === 'OPEN';
                    const trigger =
                      item.trigger_source || item.trigger || 'SYSTEM';
                    const recordedPpm = item.ppm ?? item.sensor_ppm ?? ppm;
                    const message =
                      item.description ||
                      item.message ||
                      (isOpenEvent
                        ? 'Normally-closed solenoid energized; gas line active.'
                        : 'Solenoid de-energized; gas supply isolated.');
                    const timestamp = item.created_at || item.timestamp;

                    return (
                      <div
                        key={getEventKey(item, idx)}
                        className="flex items-center justify-between gap-4 rounded-xl border border-slate-800/80 bg-[#080d18] px-4 py-3"
                      >
                        <div className="flex items-center gap-3.5">
                          <span
                            className={`rounded-md border px-2 py-1 font-mono text-[11px] font-bold tracking-wider ${
                              isOpenEvent
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                            }`}
                          >
                            {state}
                          </span>
                          <div>
                            <p className="text-xs font-medium text-slate-100">
                              {message}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                              Trigger: {trigger} • Reading: {recordedPpm} PPM
                            </p>
                          </div>
                        </div>

                        <span className="shrink-0 font-mono text-xs text-slate-400">
                          {timestamp
                            ? new Date(timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })
                            : 'Just now'}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}