import type { Workout } from '../workout/types';
import { totalDurationS, zoneOf } from '../workout/timeline';
import type { RideSample } from '../ride/player';

export const ZONE_COLORS = ['', '#7d8b99', '#3f8fd8', '#3ecf8e', '#f5b942', '#ff8a3d', '#ff5d5d'];

/** Workout profile coloured by zone, with an optional position marker and actual power trace. */
export function WorkoutChart({ workout, ftpW, elapsedS, samples, height = 140, intensity = 1 }: {
  workout: Workout;
  ftpW: number;
  elapsedS?: number;
  samples?: RideSample[];
  height?: number;
  intensity?: number;
}) {
  const W = 1000;
  const H = height;
  const total = Math.max(1, totalDurationS(workout));
  const watts = (v: number, unit: string) => (unit === 'ftp' ? v * ftpW : v) * intensity;
  let peak = 0;
  for (const s of workout.segments) if (s.start !== undefined) peak = Math.max(peak, watts(s.start, s.unit), watts(s.end ?? s.start, s.unit));
  for (const p of samples ?? []) peak = Math.max(peak, p.powerW ?? 0);
  const max = Math.max(100, peak * 1.15);
  const x = (t: number) => (t / total) * W;
  const y = (w: number) => H - (w / max) * H;

  let t = 0;
  const shapes = workout.segments.map((s, i) => {
    const x0 = x(t);
    const x1 = x(t + s.durationS);
    t += s.durationS;
    if (s.kind === 'free' || s.start === undefined) {
      return <rect key={i} x={x0} y={H * 0.75} width={Math.max(0.5, x1 - x0)} height={H * 0.25} class="free" />;
    }
    const a = watts(s.start, s.unit);
    const b = watts(s.end ?? s.start, s.unit);
    const mid = ((a + b) / 2) / (ftpW * intensity || 1);
    const zone = s.unit === 'ftp' ? zoneOf(((s.start + (s.end ?? s.start)) / 2)) : zoneOf(mid);
    return <polygon key={i} points={`${x0},${H} ${x0},${y(a)} ${x1},${y(b)} ${x1},${H}`} fill={ZONE_COLORS[zone]} />;
  });

  let trace = '';
  for (const p of samples ?? []) if (p.powerW !== undefined) trace += `${trace ? 'L' : 'M'}${x(p.tS).toFixed(1)},${y(p.powerW).toFixed(1)}`;

  return (
    <svg class="wchart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height: `${H}px` }} role="img"
      aria-label={`Workout profile, ${Math.round(total / 60)} minutes`}>
      {shapes}
      {trace && <path d={trace} class="trace" />}
      {elapsedS !== undefined && <line x1={x(elapsedS)} x2={x(elapsedS)} y1={0} y2={H} class="now" />}
    </svg>
  );
}
