import React, { memo, useMemo } from 'react';

export interface Point {
  x: number;
  y: number;
}

export function smoothPath(points: Point[], tension = 0.5): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M${points[0].x},${points[0].y}`;

  let path = `M${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;

    const cp1 = {
      x: p1.x + ((p2.x - p0.x) / 6) * tension * 2,
      y: p1.y + ((p2.y - p0.y) / 6) * tension * 2,
    };
    const cp2 = {
      x: p2.x - ((p3.x - p1.x) / 6) * tension * 2,
      y: p2.y - ((p3.y - p1.y) / 6) * tension * 2,
    };

    path += ` C${cp1.x.toFixed(2)},${cp1.y.toFixed(2)} ${cp2.x.toFixed(2)},${cp2.y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
  }

  return path;
}

export interface ContoursProps {
  w: number;
  h: number;
  seed?: number;
  peaks?: number;
  rings?: number;
}

export const Contours = memo(function Contours({ w, h, seed = 7, peaks = 5, rings = 7 }: ContoursProps) {
  const paths = useMemo(() => {
    let state = seed >>> 0;
    const rand = () => {
      state = (1664525 * state + 0x3c6ef35f) >>> 0;
      return state / 0x100000000;
    };

    const result: React.ReactElement[] = [];

    for (let p = 0; p < peaks; p += 1) {
      const cx = rand() * w;
      const cy = rand() * h;
      const maxRadius = (0.08 + 0.14 * rand()) * Math.max(w, h);
      const lobes = Array.from({ length: 9 }, () => 0.75 + 0.5 * rand());

      for (let r = 1; r <= rings; r += 1) {
        const radius = (r / rings) * maxRadius * 1.9;
        const pts = lobes.map((lobe, idx) => {
          const angle = (idx / lobes.length) * Math.PI * 2;
          const scale = 1 + (lobe - 1) * (0.6 + r / rings);
          return {
            x: cx + Math.cos(angle) * radius * scale * 1.25,
            y: cy + Math.sin(angle) * radius * scale,
          };
        });

        const closed = [...pts, pts[0]];
        result.push(
          <path
            key={`${p}-${r}`}
            className="map-contour"
            d={smoothPath(closed)}
          />
        );
      }
    }

    return result;
  }, [w, h, seed, peaks, rings]);

  return <g aria-hidden="true">{paths}</g>;
});

export interface GraticuleProps {
  w: number;
  h: number;
  step?: number;
}

export const Graticule = memo(function Graticule({ w, h, step = 80 }: GraticuleProps) {
  const lines = useMemo(() => {
    const result: React.ReactElement[] = [];

    for (let x = step; x < w; x += step) {
      result.push(<line key={`x-${x}`} className="map-grat" x1={x} y1={0} x2={x} y2={h} />);
    }
    for (let y = step; y < h; y += step) {
      result.push(<line key={`y-${y}`} className="map-grat" x1={0} y1={y} x2={w} y2={y} />);
    }

    return result;
  }, [w, h, step]);

  return <g aria-hidden="true">{lines}</g>;
});

export interface CompassProps {
  x: number;
  y: number;
  s?: number;
  color?: string;
}

export const Compass = memo(function Compass({ x, y, s = 1, color = 'currentColor' }: CompassProps) {
  return (
    <g
      transform={`translate(${x} ${y}) scale(${s})`}
      fill="none"
      stroke={color}
      strokeWidth={1.2}
      opacity={0.55}
      aria-hidden="true"
    >
      <circle r={26} />
      <circle r={20} strokeDasharray="1 4" />
      <path d="M0,-34 L5,0 L0,34 L-5,0 Z" fill={color} fillOpacity={0.15} />
      <path d="M-34,0 L0,4 L34,0 L0,-4 Z" />
      <text
        y={-38}
        textAnchor="middle"
        fontSize={11}
        fill={color}
        stroke="none"
        fontWeight={700}
      >
        N
      </text>
    </g>
  );
});

export interface LogoMarkProps {
  size?: number;
}

export function LogoMark({ size = 30 }: LogoMarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="19" fill="var(--ink)" />
      <path
        d="M8 25c4-9 8-9 12 0s8 9 12 0"
        fill="none"
        stroke="var(--sun)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M8 16c4-7 8-7 12 0s8 7 12 0"
        fill="none"
        stroke="var(--paper)"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.8"
      />
    </svg>
  );
}
