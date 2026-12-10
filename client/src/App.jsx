import React, { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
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
import './App.css';
import TelemetryChart from './components/TelemetryChart';
import {
  playAlarmPulse,
  triggerDesktopNotification,
  unlockAlarmAudio,
} from './utils/alarmSound';
import {
  createDangerLogEntry,
  getEventKey,
  loadSavedState,
  MAX_AUDIT_LOGS,
  MAX_HISTORY_POINTS,
  mergeEvents,
  saveConsoleState,
} from './utils/storage';

const SERVER_URL =
  import.meta.env.VITE_SERVER_URL || 'https://smart-gas-leak-system.onrender.com';

const WARN_THRESHOLD = 300;
const DANGER_THRESHOLD = 600;
const MAX_CHART_PPM = 800;
const ESP32_OFFLINE_MS = 8000;

export default function App() {
  const saved = useMemo(() => loadSavedState(), []);

  const [connected, setConnected] = useState(false);
  const [esp32ReportedOnline, setEsp32ReportedOnline] = useState(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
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
  const [commandError, setCommandError] = useState('');

  const [alarmMuted, setAlarmMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [alarmAcknowledged, setAlarmAcknowledged] = useState(false);
  const [browserNotifPermission, setBrowserNotifPermission] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const alarmIntervalRef = useRef(null);
  const prevSeverityRef = useRef('SAFE');

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const lastSeenMs = lastUpdated ? new Date(lastUpdated).getTime() : 0;
  const isStale = !lastSeenMs || nowTick - lastSeenMs > ESP32_OFFLINE_MS;
  const esp32Online =
    connected &&
    (typeof esp32ReportedOnline === 'boolean'
      ? esp32ReportedOnline && !isStale
      : !isStale);

  useEffect(() => {
    saveConsoleState({
      ppm,
      valveState,
      deviceId,
      lastUpdated: lastUpdated ? lastUpdated.toISOString() : null,
      history,
      auditLogs,
    });
  }, [ppm, valveState, deviceId, lastUpdated, history, auditLogs]);

  const severity = useMemo(() => {
    if (ppm >= DANGER_THRESHOLD) return 'DANGER';
    if (ppm >= WARN_THRESHOLD) return 'WARNING';
    return 'SAFE';
  }, [ppm]);

  const unlockAudio = async () => {
    const ok = await unlockAlarmAudio();
    if (ok) setAudioUnlocked(true);

    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default'
    ) {
      const perm = await Notification.requestPermission();
      setBrowserNotifPermission(perm);
    }
  };

  useEffect(() => {
    const onInteract = () => unlockAudio();
    window.addEventListener('pointerdown', onInteract, { once: true });
    window.addEventListener('keydown', onInteract, { once: true });
    return () => {
      window.removeEventListener('pointerdown', onInteract);
      window.removeEventListener('keydown', onInteract);
    };
  }, []);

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
        triggerDesktopNotification(severity, ppm, deviceId);

        if (severity === 'DANGER' && prev !== 'DANGER') {
          setAuditLogs((existing) =>
            mergeEvents([createDangerLogEntry(deviceId, ppm)], existing)
          );
        }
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
      playAlarmPulse(severity, alarmMuted);
      const intervalMs = severity === 'DANGER' ? 900 : 2400;
      alarmIntervalRef.current = setInterval(() => {
        playAlarmPulse(severity, alarmMuted);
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
          fetch(`${SERVER_URL}/api/logs`).catch(() => null),
        ]);

        if (!isMounted) return;

        if (statusRes && statusRes.ok) {
          const data = await statusRes.json();
          if (typeof data.ppm === 'number') setPpm(data.ppm);
          if (data.valveState) setValveState(data.valveState);
          if (data.deviceId) setDeviceId(data.deviceId);
          if (typeof data.esp32Online === 'boolean') {
            setEsp32ReportedOnline(data.esp32Online);
          } else if (typeof data.espConnected === 'boolean') {
            setEsp32ReportedOnline(data.espConnected);
          }
          if (data.lastSeen || data.lastUpdated) {
            setLastUpdated(new Date(data.lastSeen || data.lastUpdated));
          }
        }

        if (logsRes && logsRes.ok) {
          const logsPayload = await logsRes.json();
          const events = Array.isArray(logsPayload)
            ? logsPayload
            : logsPayload?.events;
          if (Array.isArray(events)) {
            setAuditLogs((prev) => mergeEvents(events, prev));
          }
        }
      } catch {
        // Keep persisted localStorage state while backend wakes up
      }
    };

    fetchInitialState();

    const socket = io(SERVER_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1500,
    });

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => {
      setConnected(false);
      setEsp32ReportedOnline(false);
    });

    socket.on('device_status', (status) => {
      if (!status) return;
      if (typeof status.online === 'boolean') {
        setEsp32ReportedOnline(status.online);
      }
      if (status.lastSeen) {
        setLastUpdated(new Date(status.lastSeen));
      }
    });

    socket.on('telemetry_update', (payload) => {
      if (!payload) return;
      const nextPpm = Number(payload.ppm ?? 0);
      const now = new Date();

      setEsp32ReportedOnline(true);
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
      setCommandError('');
    });

    socket.on('valve_event', (event) => {
      if (!event) return;
      if (event.valve_state || event.valveState || event.action) {
        setValveState(event.valve_state || event.valveState || event.action);
      }
      setAuditLogs((prev) => mergeEvents([event], prev));
      setPendingCommand(false);
      setCommandError('');
    });

    return () => {
      isMounted = false;
      socket.disconnect();
    };
  }, []);

  const isValveOpen = valveState === 'OPEN';

  const toggleValve = async () => {
    const nextState = isValveOpen ? 'CLOSED' : 'OPEN';
    if (severity === 'DANGER' && nextState === 'OPEN') return;

    const previousState = valveState;
    setCommandError('');
    setPendingCommand(true);
    setValveState(nextState);

    try {
      const res = await fetch(`${SERVER_URL}/api/valve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: nextState,
          valveState: nextState,
          trigger: 'MANUAL_WEB_TOGGLE',
          notes:
            nextState === 'CLOSED'
              ? 'Emergency shutoff triggered from dashboard'
              : 'Line re-energized from dashboard',
          ppm,
          deviceId,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setValveState(previousState);
        setCommandError(
          data.error || `Valve command failed (HTTP ${res.status}).`
        );
        return;
      }

      const confirmedState =
        data.valveState || data.state?.valveState || nextState;
      setValveState(confirmedState);

      if (data.event) {
        setAuditLogs((prev) => mergeEvents([data.event], prev));
      }
    } catch {
      setValveState(previousState);
      setCommandError('Unable to reach server to toggle valve.');
    } finally {
      setTimeout(() => setPendingCommand(false), 300);
    }
  };

  const theme = {
    SAFE: {
      accentText: 'text-emerald-400',
      badgeBg: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
      cardClass: 'panel-card--safe',
      glowClass: '',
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
      cardClass: 'panel-card--warning',
      glowClass: 'console-glow--warning',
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
      cardClass: 'panel-card--danger',
      glowClass: 'console-glow--danger',
      barColor: 'bg-rose-500',
      stroke: '#fb7185',
      fillStart: 'rgba(251, 113, 133, 0.28)',
      fillEnd: 'rgba(251, 113, 133, 0.0)',
      label: 'ALARM — GAS LEAK DETECTED',
      Icon: ShieldAlert,
    },
  }[severity];

  const StatusIcon = theme.Icon;
  const progressPct = Math.min(100, Math.max(2, (ppm / MAX_CHART_PPM) * 100));

  return (
    <div
      onClick={unlockAudio}
      className="console-shell antialiased selection:bg-emerald-500/30"
    >
      {(severity === 'WARNING' || severity === 'DANGER') && (
        <div
          role="alert"
          className={`alarm-banner ${
            severity === 'DANGER'
              ? 'alarm-banner--danger'
              : 'alarm-banner--warning'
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

      <div className={`console-glow ${theme.glowClass}`} />

      <header className="console-header">
        <div className="console-header-inner">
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
                esp32Online
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              {esp32Online ? (
                <>
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                  </span>
                  <Wifi className="h-3.5 w-3.5" />
                  <span>ESP32 Online</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5" />
                  <span>ESP32 Offline</span>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="console-container">
        <div className="console-grid">
          <div className="console-col-stack console-col-left">
            <section className={`panel-card ${theme.cardClass}`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                  LPG / Methane Concentration (MQ-2)
                </span>
                <StatusIcon className={`h-5 w-5 ${theme.accentText}`} />
              </div>

              <div className="mt-4 flex items-baseline gap-2.5">
                <span className={`ppm-value ${theme.accentText}`}>{ppm}</span>
                <span className="text-sm font-semibold tracking-wider text-slate-400">
                  PPM
                </span>
              </div>

              <p
                className={`mt-2 text-xs font-semibold tracking-wider ${theme.accentText}`}
              >
                {theme.label}
              </p>

              <div className="mt-7">
                <div className="mb-2 flex justify-between font-mono text-[11px] text-slate-400">
                  <span>0 PPM</span>
                  <span className="text-amber-400/90">
                    Warn: {WARN_THRESHOLD}
                  </span>
                  <span className="text-rose-400/90">
                    Danger: {DANGER_THRESHOLD}
                  </span>
                </div>
                <div className="threshold-track">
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
                    className={`threshold-fill ${theme.barColor}`}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            </section>

            <section className="panel-card">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Solenoid Gas Valve Actuator
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {esp32Online
                      ? `Connected to ${deviceId} • Normally-Closed (NC) Relay`
                      : `${deviceId} is offline — commands stay queued on server`}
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

              <div className="mt-6">
                <button
                  type="button"
                  disabled={
                    pendingCommand || (severity === 'DANGER' && !isValveOpen)
                  }
                  onClick={toggleValve}
                  className={`valve-btn ${
                    isValveOpen ? 'valve-btn--shutoff' : 'valve-btn--open'
                  }`}
                >
                  {isValveOpen ? (
                    <>
                      <Lock className="h-4 w-4" />
                      <span>Emergency Shutoff (Close Valve)</span>
                    </>
                  ) : (
                    <>
                      <Power className="h-4 w-4" />
                      <span>Re-Energize Line (Open Valve)</span>
                    </>
                  )}
                </button>
              </div>

              {commandError && (
                <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {commandError}
                </div>
              )}

              {severity === 'DANGER' && (
                <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>
                    Safety interlock active: cannot re-open valve while gas is at
                    or above {DANGER_THRESHOLD} PPM.
                  </span>
                </div>
              )}
            </section>
          </div>

          <div className="console-col-stack console-col-right">
            <TelemetryChart
              history={history}
              ppm={ppm}
              lastUpdated={lastUpdated}
              theme={theme}
              warnThreshold={WARN_THRESHOLD}
              dangerThreshold={DANGER_THRESHOLD}
              maxChartPpm={MAX_CHART_PPM}
            />

            <section className="panel-card flex-1">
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

              <div className="audit-scroll">
                {auditLogs.length === 0 ? (
                  <div className="flex items-center gap-3 rounded-xl border border-slate-800/80 bg-[#080d18] px-4 py-4 text-xs text-slate-400">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>System armed and monitoring.</span>
                  </div>
                ) : (
                  auditLogs.map((item, idx) => {
                    const state =
                      item.valve_state ||
                      item.valveState ||
                      item.action ||
                      'CLOSED';
                    const isOpenEvent = state === 'OPEN';
                    const isDangerEvent =
                      state === 'DANGER' || state === 'ALARM';
                    const trigger =
                      item.trigger_source || item.trigger || 'SYSTEM';
                    const recordedPpm = item.ppm ?? item.sensor_ppm ?? ppm;
                    const message =
                      item.description ||
                      item.message ||
                      item.notes ||
                      (isOpenEvent
                        ? 'Normally-closed solenoid energized; gas line active.'
                        : 'Solenoid de-energized; gas supply isolated.');
                    const timestamp = item.created_at || item.timestamp;

                    return (
                      <div
                        key={getEventKey(item, idx)}
                        className={`audit-item ${
                          isDangerEvent ? 'audit-item--danger' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3.5">
                          <span
                            className={`rounded-md border px-2 py-1 font-mono text-[11px] font-bold tracking-wider ${
                              isDangerEvent
                                ? 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                                : isOpenEvent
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
                            ? new Date(timestamp).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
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