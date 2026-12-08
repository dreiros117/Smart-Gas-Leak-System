import React, { useMemo, useState } from 'react';
import { Activity } from 'lucide-react';

export default function TelemetryChart({
  history = [],
  ppm = 0,
  lastUpdated,
  theme,
  warnThreshold = 300,
  dangerThreshold = 600,
  maxChartPpm = 800,
}) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const chartData = useMemo(() => {
    const width = 640;
    const height = 210;
    const padX = 12;
    const padY = 16;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const pointsData =
      history.length > 0
        ? history
        : [
            {
              ppm,
              time: lastUpdated
                ? new Date(lastUpdated).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : 'Current',
            },
          ];

    const count = pointsData.length;

    const coords = pointsData.map((pt, idx) => {
      const clamped = Math.min(maxChartPpm, Math.max(0, Number(pt.ppm ?? 0)));
      const x =
        count === 1 ? padX + innerW : padX + (idx / (count - 1)) * innerW;
      const y = padY + innerH - (clamped / maxChartPpm) * innerH;
      return {
        x,
        y,
        ppm: Number(pt.ppm ?? 0),
        time: pt.time || '—',
      };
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

    const warnY = padY + innerH - (warnThreshold / maxChartPpm) * innerH;
    const dangerY = padY + innerH - (dangerThreshold / maxChartPpm) * innerH;

    return { width, height, coords, linePath, areaPath, last, warnY, dangerY };
  }, [history, ppm, lastUpdated, warnThreshold, dangerThreshold, maxChartPpm]);

  const activePoint =
    hoveredIdx !== null && chartData.coords[hoveredIdx]
      ? chartData.coords[hoveredIdx]
      : null;

  const handleMouseMove = (e) => {
    const count = chartData.coords.length;
    if (count === 0) return;

    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;

    const relX = ((e.clientX - rect.left) / rect.width) * chartData.width;
    let closestIdx = 0;
    let minDist = Math.abs(chartData.coords[0].x - relX);

    for (let i = 1; i < count; i += 1) {
      const dist = Math.abs(chartData.coords[i].x - relX);
      if (dist < minDist) {
        minDist = dist;
        closestIdx = i;
      }
    }

    setHoveredIdx(closestIdx);
  };

  const tooltipLeftPct = activePoint
    ? Math.min(84, Math.max(16, (activePoint.x / chartData.width) * 100))
    : 50;
  const tooltipTopPct = activePoint
    ? Math.max(12, (activePoint.y / chartData.height) * 100)
    : 20;

  return (
    <section className="panel-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Real-Time MQ-2 Telemetry
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Hover over the line to inspect exact PPM &amp; timestamp
          </p>
        </div>

        <span className="rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 font-mono text-xs text-slate-300">
          {lastUpdated
            ? `Updated ${new Date(lastUpdated).toLocaleTimeString()}`
            : 'Awaiting packet...'}
        </span>
      </div>

      <div className="mt-5 rounded-xl border border-slate-800/80 bg-[#080d18] p-4">
        <div
          className="relative"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {activePoint && (
            <div
              style={{
                left: `${tooltipLeftPct}%`,
                top: `${tooltipTopPct}%`,
              }}
              className="pointer-events-none absolute z-20 -mt-3 -translate-x-1/2 -translate-y-full rounded-lg border border-slate-700/90 bg-slate-950/95 px-3 py-1.5 shadow-xl backdrop-blur-sm"
            >
              <div className="flex items-center gap-2 font-mono text-xs font-bold text-white">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: theme.stroke }}
                />
                <span>{activePoint.ppm} PPM</span>
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                {activePoint.time}
              </div>
            </div>
          )}

          <svg
            viewBox={`0 0 ${chartData.width} ${chartData.height}`}
            className="h-52 w-full cursor-crosshair overflow-visible"
          >
            <defs>
              <linearGradient id="ppmAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={theme.fillStart} />
                <stop offset="100%" stopColor={theme.fillEnd} />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = 16 + (chartData.height - 32) * ratio;
              return (
                <line
                  key={ratio}
                  x1="12"
                  x2={chartData.width - 12}
                  y1={y}
                  y2={y}
                  stroke="#1e293b"
                  strokeWidth="1"
                />
              );
            })}

            <line
              x1="12"
              x2={chartData.width - 12}
              y1={chartData.dangerY}
              y2={chartData.dangerY}
              stroke="#fb7185"
              strokeOpacity="0.45"
              strokeWidth="1.2"
              strokeDasharray="4 4"
            />
            <text
              x={chartData.width - 16}
              y={chartData.dangerY - 5}
              textAnchor="end"
              className="fill-rose-400/75 font-mono text-[10px]"
            >
              DANGER ({dangerThreshold} PPM)
            </text>

            <line
              x1="12"
              x2={chartData.width - 12}
              y1={chartData.warnY}
              y2={chartData.warnY}
              stroke="#fbbf24"
              strokeOpacity="0.45"
              strokeWidth="1.2"
              strokeDasharray="4 4"
            />
            <text
              x={chartData.width - 16}
              y={chartData.warnY - 5}
              textAnchor="end"
              className="fill-amber-400/75 font-mono text-[10px]"
            >
              WARN ({warnThreshold} PPM)
            </text>

            {chartData.areaPath && (
              <path d={chartData.areaPath} fill="url(#ppmAreaGrad)" />
            )}

            {chartData.linePath && (
              <path
                d={chartData.linePath}
                fill="none"
                stroke={theme.stroke}
                strokeWidth="2.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {activePoint && (
              <>
                <line
                  x1={activePoint.x}
                  x2={activePoint.x}
                  y1="16"
                  y2={chartData.height - 16}
                  stroke="#94a3b8"
                  strokeOpacity="0.45"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r="8"
                  fill={theme.stroke}
                  fillOpacity="0.25"
                />
                <circle
                  cx={activePoint.x}
                  cy={activePoint.y}
                  r="4.5"
                  fill={theme.stroke}
                  stroke="#080d18"
                  strokeWidth="1.5"
                />
              </>
            )}

            {!activePoint && chartData.last && (
              <>
                <circle
                  cx={chartData.last.x}
                  cy={chartData.last.y}
                  r="7"
                  fill={theme.stroke}
                  fillOpacity="0.22"
                />
                <circle
                  cx={chartData.last.x}
                  cy={chartData.last.y}
                  r="3.8"
                  fill={theme.stroke}
                />
              </>
            )}
          </svg>
        </div>
      </div>
    </section>
  );
}