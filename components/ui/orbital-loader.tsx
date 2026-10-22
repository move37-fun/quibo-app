"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

type Dot = { x: number; y: number; z: number; radius: number; alpha: number };

/** Draw dotted orbits and moving particles in a slowly rotating 3D space. */
function drawOrbits(
  context: CanvasRenderingContext2D,
  size: number,
  time: number,
  color: string,
) {
  const dots: Dot[] = [];
  const compact = size < 48;
  const orbits = compact ? 4 : 12;
  const samples = compact ? 16 : 40;
  const rotation = time * 0.16;
  const scale = size / 80;
  context.clearRect(0, 0, size, size);

  for (let orbit = 0; orbit < orbits; orbit++) {
    const tilt = orbit * 2.39996;
    const inclination = 0.35 + (orbit / orbits) * 2.3;
    const radius = size * (0.24 + (orbit % 5) * 0.037);
    // Fixed orientations make instances stable across React renders and reloads.
    const project = (angle: number) => {
      const x = radius * Math.cos(angle);
      const y = radius * Math.sin(angle) * Math.cos(inclination);
      const z = radius * Math.sin(angle) * Math.sin(inclination);
      const tiltedX = x * Math.cos(tilt) - y * Math.sin(tilt);
      const tiltedY = x * Math.sin(tilt) + y * Math.cos(tilt);
      return {
        x: size / 2 + tiltedX * Math.cos(rotation) + z * Math.sin(rotation),
        y: size / 2 + tiltedY,
        z: -tiltedX * Math.sin(rotation) + z * Math.cos(rotation),
      };
    };
    for (let sample = 0; sample < samples; sample++) {
      const point = project((sample / samples) * Math.PI * 2);
      dots.push({ ...point, radius: 0.65 * scale, alpha: 0.16 });
    }
    for (let particle = 0; particle < 3; particle++) {
      const direction = orbit % 2 === 0 ? 1 : -1;
      const point = project(
        time * direction * (0.8 + (orbit % 4) * 0.23) +
          (particle / 3) * Math.PI * 2 +
          orbit,
      );
      const depth = (point.z / radius + 1) / 2;
      dots.push({
        ...point,
        radius: (1.05 + depth * 0.85) * scale,
        alpha: 0.45 + depth * 0.5,
      });
    }
  }

  // Paint far particles first so overlapping orbits retain their depth.
  dots.sort((left, right) => left.z - right.z);
  context.fillStyle = color;
  for (const dot of dots) {
    context.globalAlpha = dot.alpha;
    context.beginPath();
    context.arc(dot.x, dot.y, Math.max(0.3, dot.radius), 0, Math.PI * 2);
    context.fill();
  }
  context.globalAlpha = 1;
}

/** Decorative activity indicator. Pair with visible status text; inherits text color. */
export function OrbitalLoader({
  size = 80,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * density;
    canvas.height = size * density;
    context.setTransform(density, 0, 0, density, 0, 0);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const start = performance.now();
    const draw = () => {
      drawOrbits(
        context,
        size,
        motion.matches ? 0.6 : (performance.now() - start) / 1000,
        getComputedStyle(canvas).color,
      );
      if (!motion.matches && !document.hidden)
        frame = requestAnimationFrame(draw);
    };
    // React to preference changes and stop spending frames in hidden tabs.
    const restart = () => {
      cancelAnimationFrame(frame);
      draw();
    };
    restart();
    motion.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      tabIndex={-1}
      aria-hidden="true"
      data-slot="orbital-loader"
      className={cn("shrink-0", className)}
      style={{ width: size, height: size }}
    />
  );
}
