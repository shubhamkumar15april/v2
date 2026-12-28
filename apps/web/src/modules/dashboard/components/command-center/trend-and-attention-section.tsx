import { useMemo, type ReactNode } from "react";
import { Card, CardTitle } from "@/shared/ui/card";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { TREND_RANGES, TREND_RANGE_DAYS, plural, shortDay, type CommandCenterProps, type TrendRange } from "./model";

const W = 640;
const H = 200;
const PAD_X = 8;
// Room above the highest point for its label.
const PAD_TOP = 52;
const PAD_BOTTOM = 8;

interface ChartPoint {
  x: number;
  y: number;
  val: number;
  label: string;
}

/** A curve through every point that never rises above or dips below its neighbours (horizontal tangents halfway). */
function smoothPath(points: readonly ChartPoint[]): string {
  return points
    .map((p, i) => {
      const before = points[i - 1];
      if (!before) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      const mid = ((before.x + p.x) / 2).toFixed(1);
      return `C ${mid} ${before.y.toFixed(1)}, ${mid} ${p.y.toFixed(1)}, ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    })
    .join(" ");
}

/** The check-in trend, and beside it what needs attention. */
export function TrendAndAttentionSection(
  props: CommandCenterProps & {
    range: TrendRange;
    setRange: (range: TrendRange) => void;
    hoverIdx: number | null;
    setHoverIdx: (index: number | null) => void;
    attention: ReactNode;
  },
) {
  const { range, setRange, hoverIdx, setHoverIdx, attention } = props;
  /** Days inside the selected window, counted back from the latest recorded day (not the last N points). */
  const slicedSeries = useMemo(() => {
    const sorted = [...props.checkInSeries].sort((a, b) => a.day.localeCompare(b.day));
    const days = TREND_RANGE_DAYS[range];
    const last = sorted[sorted.length - 1];
    if (!last || days === null) return sorted;
    const from = new Date(`${last.day}T00:00:00Z`);
    from.setUTCDate(from.getUTCDate() - (days - 1));
    const fromDay = from.toISOString().slice(0, 10);
    return sorted.filter((point) => point.day >= fromDay);
  }, [props.checkInSeries, range]);

  const seriesTotal = slicedSeries.reduce((sum, point) => sum + point.count, 0);
  const points = useMemo<ChartPoint[]>(() => {
    const max = Math.max(1, ...slicedSeries.map((point) => point.count));
    const count = slicedSeries.length;
    return slicedSeries.map((point, i) => ({
      x: count === 1 ? W / 2 : PAD_X + (i / (count - 1)) * (W - PAD_X * 2),
      y: H - PAD_BOTTOM - (point.count / max) * (H - PAD_TOP - PAD_BOTTOM),
      val: point.count,
      label: shortDay(point.day),
    }));
  }, [slicedSeries]);

  const linePath = smoothPath(points);
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = first && last ? `${linePath} L ${last.x.toFixed(1)} ${H} L ${first.x.toFixed(1)} ${H} Z` : "";
  const active = (hoverIdx !== null ? points[hoverIdx] : undefined) ?? last;
  const activePct = active ? (active.x / W) * 100 : 0;
  const tickStep = Math.max(1, Math.ceil(points.length / 7));
  const ticks = points.filter((_, i) => i % tickStep === 0);

  if (props.showsAttendanceHistory === false) return <>{attention}</>;

  return (
    <div className="grid min-w-0 gap-6 @4xl:grid-cols-3">
      <Card className="flex flex-col @4xl:col-span-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Check-in trend</CardTitle>
            <p className="mt-0.5 text-xs text-[var(--color-text-secondary)] tabular-nums">
              {plural(seriesTotal, "check-in")} in selected window
            </p>
          </div>
          <SegmentedControl
            label="Check-in trend window"
            value={range}
            onChange={setRange}
            options={TREND_RANGES.map((r) => ({ value: r, label: r === "All" ? "All" : r.toLowerCase() }))}
          />
        </div>

        <div role="region" aria-label="Daily check-ins chart" className="mt-3 flex flex-1 flex-col">
          {active ? (
            <>
              <div className="relative min-h-44 flex-1" onMouseLeave={() => setHoverIdx(null)}>
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="absolute inset-0 h-full w-full overflow-visible"
                >
                  <defs>
                    <linearGradient id="forgeRevFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--color-chart)" stopOpacity="0.38" />
                      <stop offset="100%" stopColor="var(--color-chart)" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  {[0, 50, 100, 150, H].map((y) => (
                    <line
                      key={y}
                      x1="0"
                      y1={y}
                      x2={W}
                      y2={y}
                      stroke="var(--color-border)"
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  <path d={areaPath} fill="url(#forgeRevFill)" />
                  <path
                    d={linePath}
                    fill="none"
                    stroke="var(--color-chart)"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={active.x}
                    y1={active.y}
                    x2={active.x}
                    y2={H}
                    stroke="var(--color-border-strong)"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  {points.map((pt, idx) => (
                    <rect
                      key={pt.label}
                      x={pt.x - W / points.length / 2}
                      y={0}
                      width={W / points.length}
                      height={H}
                      fill="transparent"
                      onMouseEnter={() => setHoverIdx(idx)}
                      onClick={() => setHoverIdx(idx)}
                    />
                  ))}
                </svg>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--color-bg-surface)] bg-[var(--color-chart)] ring-1 ring-[var(--color-chart)]"
                  style={{ left: `${activePct}%`, top: `${(active.y / H) * 100}%` }}
                />
                <span
                  className="glass-popover pointer-events-none absolute rounded-lg border px-2.5 py-1 text-xs whitespace-nowrap text-[var(--color-text-secondary)] tabular-nums"
                  style={{
                    left: `${activePct}%`,
                    top: `${(active.y / H) * 100}%`,
                    transform: `translate(-${activePct}%, calc(-100% - 12px))`,
                  }}
                >
                  {active.label} ·{" "}
                  <strong className="font-semibold text-[var(--color-text-primary)]">
                    {plural(active.val, "check-in")}
                  </strong>
                </span>
              </div>
              <div
                aria-hidden="true"
                className="mt-2 flex justify-between text-xs text-[var(--color-text-secondary)] tabular-nums"
              >
                {ticks.map((tick) => (
                  <span key={tick.label}>{tick.label}</span>
                ))}
              </div>
              {points.length > 1 ? (
                <input
                  type="range"
                  aria-label="Inspect check-ins by date"
                  aria-valuetext={`${active.label}: ${plural(active.val, "check-in")}`}
                  min={0}
                  max={points.length - 1}
                  value={hoverIdx ?? points.length - 1}
                  onChange={(e) => setHoverIdx(Number(e.target.value))}
                  onBlur={() => setHoverIdx(null)}
                  className="sr-only"
                />
              ) : null}
            </>
          ) : (
            <p className="py-16 text-center text-sm text-[var(--color-text-secondary)]">
              No check-ins recorded in this window yet.
            </p>
          )}
        </div>
      </Card>

      {attention}
    </div>
  );
}
