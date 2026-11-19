import { toPersianDigits } from '../utils/formatters';
import type { HealthLabel } from '../types/lab';

interface ScoreRingProps {
  score: number;
  label?: HealthLabel;
  size?: 'sm' | 'md' | 'lg';
}

function getStrokeColor(label?: HealthLabel): string {
  switch (label) {
    case 'عالی':
      return '#059669';
    case 'خوب':
      return '#0f766e';
    case 'متوسط':
      return '#d97706';
    case 'ضعیف':
      return '#ea580c';
    case 'بحرانی':
      return '#dc2626';
    default:
      return '#0f766e';
  }
}

export function ScoreRing({ score, label, size = 'sm' }: ScoreRingProps) {
  const clamped = Math.max(0, Math.min(10, score));
  const dims =
    size === 'lg'
      ? { box: 'h-28 w-28', svg: 112, r: 46, stroke: 8, text: 'text-3xl', sub: 'text-xs' }
      : size === 'md'
        ? { box: 'h-20 w-20', svg: 80, r: 33, stroke: 6, text: 'text-xl', sub: 'text-[11px]' }
        : { box: 'h-12 w-12', svg: 48, r: 19, stroke: 4, text: 'text-sm', sub: 'text-[9px]' };

  const center = dims.svg / 2;
  const circumference = 2 * Math.PI * dims.r;
  const offset = circumference - (clamped / 10) * circumference;
  const color = getStrokeColor(label);

  return (
    <div className={`relative flex shrink-0 items-center justify-center ${dims.box}`}>
      <svg
        className="h-full w-full -rotate-90"
        viewBox={`0 0 ${dims.svg} ${dims.svg}`}
        aria-hidden="true"
      >
        <circle
          cx={center}
          cy={center}
          r={dims.r}
          fill="none"
          stroke="rgba(15, 23, 42, 0.08)"
          strokeWidth={dims.stroke}
        />
        <circle
          cx={center}
          cy={center}
          r={dims.r}
          fill="none"
          stroke={color}
          strokeWidth={dims.stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-500 ease-out"
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className={`font-mono font-extrabold text-slate-900 tabular-nums ${dims.text}`}>
          {toPersianDigits(score)}
        </span>
        {size !== 'sm' && (
          <span className={`mt-0.5 font-mono text-slate-500 tabular-nums ${dims.sub}`}>
            از ۱۰
          </span>
        )}
      </div>
    </div>
  );
}
