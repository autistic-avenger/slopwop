"use client";

import createGlobe from "cobe";
import { useEffect, useRef } from "react";

export interface GlobeMarker {
  location: [number, number];
  size: number;
  label: string;
  hits: number;
  visitors: number;
}

interface VisitorGlobeProps {
  markers: GlobeMarker[];
}

export default function VisitorGlobe({ markers }: VisitorGlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerInteracting = useRef<number | null>(null);
  const pointerInteractionMovement = useRef(0);
  const phiRef = useRef(0.6);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let width = canvas.offsetWidth || 320;
    const onResize = () => {
      if (canvasRef.current) {
        width = canvasRef.current.offsetWidth || 320;
      }
    };
    window.addEventListener("resize", onResize);

    const globeMarkers = markers.map((m) => ({
      location: m.location,
      size: m.size,
    }));

    let globe: ReturnType<typeof createGlobe> | null = null;
    try {
      globe = createGlobe(canvas, {
        devicePixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        width: width * 2,
        height: width * 2,
        phi: phiRef.current,
        theta: 0.25,
        dark: 1,
        diffuse: 1.4,
        mapSamples: 16000,
        mapBrightness: 6,
        baseColor: [0.16, 0.22, 0.24],
        markerColor: [1, 0.87, 0.36],
        glowColor: [0.75, 0.97, 0.87],
        markers: globeMarkers,
      });
    } catch {
      window.removeEventListener("resize", onResize);
      return;
    }

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    let frameId = 0;
    const tick = () => {
      if (pointerInteracting.current === null && !prefersReducedMotion) {
        phiRef.current += 0.0045;
      }
      globe?.update({
        phi: phiRef.current + pointerInteractionMovement.current,
        width: width * 2,
        height: width * 2,
      });
      frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(frameId);
      globe?.destroy();
      window.removeEventListener("resize", onResize);
    };
  }, [markers]);

  return (
    <div className="relative flex flex-col items-center justify-center overflow-hidden rounded-none border-2 border-black bg-[#0c1214] p-4 shadow-[5px_5px_0px_0px_#000]">
      <div className="mb-2 flex w-full items-center justify-between text-xs font-bold tracking-wide text-[#bff8de] uppercase">
        <span>Live Visitor Globe</span>
        <span className="border border-[#bff8de]/40 bg-black/50 px-2 py-0.5 text-[11px] text-[#ffdf5d]">
          {markers.length} {markers.length === 1 ? "pin" : "pins"}
        </span>
      </div>

      <div className="relative aspect-square w-full max-w-xs cursor-grab active:cursor-grabbing">
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            pointerInteracting.current =
              e.clientX - pointerInteractionMovement.current * 200;
          }}
          onPointerUp={() => {
            pointerInteracting.current = null;
          }}
          onPointerOut={() => {
            pointerInteracting.current = null;
          }}
          onPointerMove={(e) => {
            if (pointerInteracting.current !== null) {
              const delta = e.clientX - pointerInteracting.current;
              pointerInteractionMovement.current = delta / 200;
            }
          }}
          className="size-full touch-none"
        />
      </div>

      <p className="mt-2 text-center text-[11px] font-medium text-white/60">
        {markers.length > 0
          ? "Drag to spin · Yellow pins scale by hit count"
          : "Drag to spin · Geo pins populate automatically from Vercel IP headers in production"}
      </p>
    </div>
  );
}
