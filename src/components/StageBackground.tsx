import React, { useEffect, useRef } from 'react';
import type { StageEngine } from '../utils/stageEngine.ts';

interface StageBackgroundProps {
  engine: StageEngine;
}

export const StageBackground: React.FC<StageBackgroundProps> = ({ engine }) => {
  const webglRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const webgl = webglRef.current;
    const fallback = fallbackRef.current;
    if (!webgl || !fallback) return;
    return engine.mount(webgl, fallback);
  }, [engine]);

  return (
    <>
      <canvas ref={webglRef} id="webgl-canvas" aria-hidden="true" />
      <canvas ref={fallbackRef} id="fallback-canvas" aria-hidden="true" />
      <div className="vignette" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />
    </>
  );
};
