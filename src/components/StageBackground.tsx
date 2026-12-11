import React, { useEffect, useRef } from 'react';
import type { StageEngine } from '../utils/stageEngine.ts';

interface StageBackgroundProps {
  engine: StageEngine;
}

export const StageBackground: React.FC<StageBackgroundProps> = ({ engine }) => {
  const webglRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const webgl = webglRef.current;
    const fallback = fallbackRef.current;
    const video = videoRef.current;
    if (!webgl || !fallback || !video) return;
    return engine.mount(webgl, fallback, video);
  }, [engine]);

  return (
    <>
      <canvas ref={webglRef} id="webgl-canvas" aria-hidden="true" />
      <canvas ref={fallbackRef} id="fallback-canvas" aria-hidden="true" />
      <video ref={videoRef} id="custom-video" muted playsInline preload="auto" aria-hidden="true" />
      <div className="vignette" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />
    </>
  );
};
