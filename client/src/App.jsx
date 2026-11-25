import React, { useState, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import {
  ShieldCheck,
  AlertTriangle,
  Flame,
  Power,
  Activity,
  Cpu,
  Sliders,
  History,
  Lock,
  Unlock,
  BellRing,
  Wifi,
  WifiOff
} from 'lucide-react';

const SERVER_URL = 'http://localhost:4000';

export default function App() {
  const [simMode, setSimMode] = useState(true);
  const [socketConnected, setSocketConnected] = useState(false);

  const [telemetry, setTelemetry] = useState({
    deviceId: 'ESP32_KITCHEN_01',
    ppm: 92,
    status: 'SAFE',
    valveState: 'OPEN',
    warningThreshold: 300,
    dangerThreshold: 600,
    autoShutoff: true,
    lastUpdated: new Date().toISOString()
  });

  const [history, setHistory] = useState(() =>
    Array.from({ length: 20 }, (_, i) => ({
      time: new Date(Date.now() - (19 - i) * 2000).toLocaleTimeString([], {
        hour12: false,
        minute: '2-digit',
        second: '2-digit'
      }),
      ppm: 80 + Math.floor(Math.random() * 25)
    }))
  );

  const [eventLog, setEventLog] = useState([
    {
      id: 1,
      time: new Date().toLocaleTimeString(),
      action: 'OPEN',
      source: 'SYSTEM_BOOT',
      ppm: 85,
      note: 'Normally-closed solenoid energized; gas line active.'
    }
  ]);

  const [errorBanner, setErrorBanner] = useState('');
  const socketRef = useRef(null);

  // Evaluate status helper for local simulator
  const getStatus = (ppm, warn, danger) => {
    if (ppm >= danger) return 'DANGER';
    if (ppm >= warn) return 'WARNING';
    return 'SAFE';
  };

  // Connect to Node.js Socket.IO backend when not in Simulator Mode
  useEffect(() => {
    if (simMode) {
      if (socketRef.current) socketRef.current.disconnect();
      setSocketConnected(false);
      return;
    }

    const socket = io(SERVER_URL);
    socketRef.current = socket;

    socket.on('connect', () => setSocketConnected(true));
    socket.on('disconnect', () => setSocketConnected(false));

    socket.on('telemetry_update', (data) => {
      setTelemetry(data);
      appendHistory(data.ppm);
    });

    return () => socket.disconnect();
  }, [simMode]);

  // Simulator background drift
  useEffect(() => {
    if (!simMode) return;
    const interval = setInterval(() => {
      setTelemetry((prev) => {
        const drift = Math.floor(Math.random() * 11) - 5;
        const nextPpm = Math.max(40, prev.ppm + drift);
        const nextStatus = getStatus(nextPpm, prev.warningThreshold, prev.dangerThreshold);
        let nextValve = prev.valveState;

        if (nextStatus === 'DANGER' && prev.autoShutoff && prev.valveState === 'OPEN') {
          nextValve = 'CLOSED';
          addEvent('CLOSED', 'AUTO_FAILSAFE', nextPpm, 'Critical leak threshold exceeded! Valve cut off.');
        }

        appendHistory(nextPpm);
        return {
          ...prev,
          ppm: nextPpm,
          status: nextStatus,
          valveState: nextValve,
          lastUpdated: new Date().toISOString()
        };
      });
    }, 2000);

    return () => clearInterval(interval);
  }, [simMode]);

  const appendHistory = (ppm) => {
    const label = new Date().toLocaleTimeString([], {
      hour12: false,
      minute: '2-digit',
      second: '2-digit'
    });
    setHistory((prev) => [...prev.slice(-23), { time: label, ppm }]);
  };

  const addEvent = (action, source, ppm, note) => {
    setEventLog((prev) => [
      {
        id: Date.now(),
        time: new Date().toLocaleTimeString(),
        action,
        source,
        ppm,
        note
      },
      ...prev.slice(0, 14)
    ]);
  };

  // Manual Valve Control
  const handleValveToggle = async (targetAction) => {
    setErrorBanner('');

    if (targetAction === 'OPEN' && telemetry.status === 'DANGER') {
      setErrorBanner('SAFETY INTERLOCK: Cannot re-open gas valve while PPM is in the DANGER zone.');
      return;
    }

    if (simMode) {
      setTelemetry((prev) => ({
        ...prev,
        valveState: targetAction,
        lastUpdated: new Date().toISOString()
      }));
      addEvent(
        targetAction,
        'MANUAL_WEB',
        telemetry.ppm,
        targetAction === 'CLOSED' ? 'Emergency shutoff triggered by operator.' : 'Gas line restored by operator.'
      );
      return;
    }

    try {
      const res = await fetch(`${SERVER_URL}/api/valve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: targetAction })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorBanner(data.error || 'Valve command rejected.');
      } else {
        addEvent(targetAction, 'MANUAL_WEB', telemetry.ppm, 'Command sent to ESP32 relay driver.');
      }
    } catch {
      setErrorBanner('Backend server unreachable. Switch to Simulator Mode or start Node server.');
    }
  };

  // Simulator Preset Trigger
  const simulateLeakLevel = (targetPpm) => {
    setErrorBanner('');
    setTelemetry((prev) => {
      const nextStatus = getStatus(targetPpm, prev.warningThreshold, prev.dangerThreshold);
      let nextValve = prev.valveState;
      if (nextStatus === 'DANGER' && prev.autoShutoff && prev.valveState === 'OPEN') {
        nextValve = 'CLOSED';
        addEvent('CLOSED', 'AUTO_FAILSAFE', targetPpm, 'Autonomous fail-safe de-energized solenoid valve.');
      }
      appendHistory(targetPpm);
      return {
        ...prev,
        ppm: targetPpm,
        status: nextStatus,
        valveState: nextValve,
        lastUpdated: new Date().toISOString()
      };
    });
  };

  // Visual theme tokens per status
  const statusConfig = {
    SAFE: {
      gradient: 'from-emerald-500/20 via-teal-500/10 to-slate-900',
      border: 'border-emerald-500/40',
      badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
      text: 'text-emerald-400',
      stroke: '#10b981',
      icon: ShieldCheck,
      label: 'NORMAL AIR QUALITY'
    },
    WARNING: {
      gradient: 'from-amber-500/25 via-orange-500/10 to-slate-900',
      border: 'border-amber-500/50',
      badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
      text: 'text-amber-400',
      stroke: '#f59e0b',
      icon: AlertTriangle,
      label: 'ELEVATED GAS DETECTED'
    },
    DANGER: {
      gradient: 'from-rose-600/30 via-red-600/15 to-slate-900',
      border: 'border-rose-500/60',
      badge: 'bg-rose-500/20 text-rose-300 border-rose-500/50 animate-pulse',
      text: 'text-rose-400',
      stroke: '#f43f5e',
      icon: Flame,
      label: 'CRITICAL LEAK — VALVE SHUTOFF'
    }
  }[telemetry.status];

  const StatusIcon = statusConfig.icon;
  const maxChartPpm = Math.max(800, ...history.map((h) => h.ppm));

  // Build SVG polyline points
  const svgPoints = history
    .map((point, idx) => {
      const x = (idx / Math.max(1, history.length - 1)) * 600;
      const y = 150 - (point.ppm / maxChartPpm) * 135;
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      {/* Top Gradient Header Banner */}
      <header className={`bg-gradient-to-r ${statusConfig.gradient} border-b border-slate-800/80 px-6 py-4`}>
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className={`p-2.5 rounded-xl bg-slate-900/90 border ${statusConfig.border} shadow-lg`}>
              <Flame className={`w-6 h-6 ${statusConfig.text}`} />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-lg font-bold tracking-tight text-white">
                  Smart Gas Leak & Preventive Safety Console
                </h1>
                <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${statusConfig.badge}`}>
                  {telemetry.status}
                </span>
              </div>
              <p className="text-xs text-slate-400 flex items-center gap-2 mt-0.5">
                <Cpu className="w-3.5 h-3.5 text-slate-400" />
                Node: <span className="text-slate-200 font-mono">{telemetry.deviceId}</span> (ESP32 + MQ2/MQ5)
              </p>
            </div>
          </div>

          {/* Connection & Simulator Mode Toggle */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-xs">
              {simMode ? (
                <>
                  <Activity className="w-3.5 h-3.5 text-sky-400" />
                  <span className="text-sky-300 font-medium">Hardware Simulator Active</span>
                </>
              ) : socketConnected ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300 font-medium">Live Socket.IO Connected</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-rose-400" />
                  <span className="text-rose-300 font-medium">Backend Disconnected</span>
                </>
              )}
            </div>

            <button
              onClick={() => setSimMode(!simMode)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 transition-all"
            >
              {simMode ? 'Switch to Live ESP32 Backend' : 'Switch to Simulator'}
            </button>
          </div>
        </div>
      </header>

      {/* Safety Interlock / Alert Banner */}
      {errorBanner && (
        <div className="bg-rose-950/90 border-b border-rose-500/50 px-6 py-2.5 text-xs text-rose-200 flex items-center justify-between">
          <div className="max-w-7xl mx-auto w-full flex items-center justify-between">
            <span className="flex items-center gap-2 font-medium">
              <BellRing className="w-4 h-4 text-rose-400" />
              {errorBanner}
            </span>
            <button onClick={() => setErrorBanner('')} className="text-rose-300 hover:text-white underline">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Dashboard Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Live PPM Gauge + Solenoid Valve Control */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          {/* Gas Concentration Card */}
          <div className={`rounded-2xl bg-slate-900/80 border ${statusConfig.border} p-6 shadow-xl`}>
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                LPG / Methane Concentration
              </span>
              <StatusIcon className={`w-5 h-5 ${statusConfig.text}`} />
            </div>

            <div className="flex items-baseline gap-3 my-2">
              <span className={`text-6xl font-extrabold tracking-tight font-mono ${statusConfig.text}`}>
                {telemetry.ppm}
              </span>
              <span className="text-lg font-semibold text-slate-400">PPM</span>
            </div>

            <p className={`text-xs font-semibold tracking-wide mt-1 ${statusConfig.text}`}>
              {statusConfig.label}
            </p>

            {/* Threshold Progress Bar */}
            <div className="mt-6">
              <div className="flex justify-between text-[11px] text-slate-400 mb-1.5 font-mono">
                <span>0 PPM</span>
                <span>Warn: {telemetry.warningThreshold}</span>
                <span>Danger: {telemetry.dangerThreshold}</span>
              </div>
              <div className="w-full h-3 bg-slate-800 rounded-full overflow-hidden p-0.5">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    telemetry.status === 'DANGER'
                      ? 'bg-rose-500'
                      : telemetry.status === 'WARNING'
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                  }`}
                  style={{ width: `${Math.min(100, (telemetry.ppm / 800) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Solenoid Valve Actuator Card */}
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-bold text-white">Solenoid Gas Valve Actuator</h2>
                <p className="text-xs text-slate-400">Normally-Closed (NC) Fail-Safe Relay Control</p>
              </div>
              <div
                className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1.5 border ${
                  telemetry.valveState === 'OPEN'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                }`}
              >
                {telemetry.valveState === 'OPEN' ? (
                  <>
                    <Unlock className="w-3.5 h-3.5" /> LINE OPEN
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" /> LINE SHUT OFF
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-5">
              <button
                onClick={() => handleValveToggle('OPEN')}
                disabled={telemetry.valveState === 'OPEN'}
                className={`py-3 px-4 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition-all border ${
                  telemetry.valveState === 'OPEN'
                    ? 'bg-slate-800/50 text-slate-500 border-slate-800 cursor-not-allowed'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400/30 shadow-lg shadow-emerald-950/50'
                }`}
              >
                <Power className="w-4 h-4" />
                Energize (Open Line)
              </button>

              <button
                onClick={() => handleValveToggle('CLOSED')}
                disabled={telemetry.valveState === 'CLOSED'}
                className={`py-3 px-4 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 transition-all border ${
                  telemetry.valveState === 'CLOSED'
                    ? 'bg-slate-800/50 text-slate-500 border-slate-800 cursor-not-allowed'
                    : 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400/30 shadow-lg shadow-rose-950/50'
                }`}
              >
                <Lock className="w-4 h-4" />
                Emergency Shutoff
              </button>
            </div>

            {/* Simulator Test Controls */}
            {simMode && (
              <div className="mt-6 pt-5 border-t border-slate-800">
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-semibold text-sky-400 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5" /> Simulator Test Injection
                  </span>
                  <span className="text-[11px] text-slate-500">Test threshold responses</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    onClick={() => simulateLeakLevel(95)}
                    className="py-2 px-2.5 rounded-lg bg-slate-800 hover:bg-emerald-950/60 border border-slate-700 hover:border-emerald-500/40 text-xs font-medium text-emerald-300 transition-all"
                  >
                    Safe (95 PPM)
                  </button>
                  <button
                    onClick={() => simulateLeakLevel(380)}
                    className="py-2 px-2.5 rounded-lg bg-slate-800 hover:bg-amber-950/60 border border-slate-700 hover:border-amber-500/40 text-xs font-medium text-amber-300 transition-all"
                  >
                    Warning (380)
                  </button>
                  <button
                    onClick={() => simulateLeakLevel(720)}
                    className="py-2 px-2.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/40 text-xs font-medium text-rose-300 transition-all"
                  >
                    Leak Spike (720)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Real-Time Telemetry Graph + Safety Event Audit Log */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          {/* Live Telemetry Chart */}
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-sm font-bold text-white">Real-Time MQ2 / MQ5 Sensor Telemetry</h2>
                <p className="text-xs text-slate-400">Live 2-second rolling window (Parts Per Million)</p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Updated: {new Date(telemetry.lastUpdated).toLocaleTimeString()}
              </span>
            </div>

            <div className="relative w-full h-44 bg-slate-950/70 rounded-xl border border-slate-800/80 p-3">
              <svg viewBox="0 0 600 150" className="w-full h-full overflow-visible">
                {/* Danger Threshold Line */}
                <line
                  x1="0"
                  y1={150 - (telemetry.dangerThreshold / maxChartPpm) * 135}
                  x2="600"
                  y2={150 - (telemetry.dangerThreshold / maxChartPpm) * 135}
                  stroke="#f43f5e"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                  opacity="0.6"
                />
                {/* Warning Threshold Line */}
                <line
                  x1="0"
                  y1={150 - (telemetry.warningThreshold / maxChartPpm) * 135}
                  x2="600"
                  y2={150 - (telemetry.warningThreshold / maxChartPpm) * 135}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                  opacity="0.5"
                />
                {/* Live Telemetry Line */}
                <polyline
                  fill="none"
                  stroke={statusConfig.stroke}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={svgPoints}
                />
              </svg>
            </div>
          </div>

          {/* Valve & Safety Event Log */}
          <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-6 shadow-xl flex-1">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <History className="w-4 h-4 text-slate-400" />
                Preventive Shutoff & Valve Audit Log
              </h2>
              <span className="text-xs text-slate-500">MySQL `valve_events` feed</span>
            </div>

            <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
              {eventLog.map((ev) => (
                <div
                  key={ev.id}
                  className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/90 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`px-2 py-0.5 rounded font-mono font-bold text-[11px] ${
                        ev.action === 'CLOSED'
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      }`}
                    >
                      {ev.action}
                    </span>
                    <div>
                      <p className="text-slate-200 font-medium">{ev.note}</p>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        Trigger: {ev.source} • Sensor: {ev.ppm} PPM
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">{ev.time}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}