import React, { useEffect, useRef } from 'react';
import { THEME_PRESETS } from '../data/constants.ts';
import type { ThemeId } from '../types/portal.ts';
import type { StageEngine } from '../utils/stageEngine.ts';

interface CinemaHudProps {
  engine: StageEngine;
  activeTheme: ThemeId;
  onSelectTheme: (theme: ThemeId) => void;
}

export const CinemaHud: React.FC<CinemaHudProps> = ({ engine, activeTheme, onSelectTheme }) => {
  const frameCounterRef = useRef<HTMLSpanElement | null>(null);
  const scrubberTrackRef = useRef<HTMLDivElement | null>(null);
  const scrubberFillRef = useRef<HTMLDivElement | null>(null);
  const scrollBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrollBtnTextRef = useRef<HTMLSpanElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    engine.registerHudRefs({
      frameCounter: frameCounterRef.current,
      scrubberTrack: scrubberTrackRef.current,
      scrubberFill: scrubberFillRef.current,
      scrollBtn: scrollBtnRef.current,
      scrollBtnText: scrollBtnTextRef.current
    });
    return () => {
      engine.registerHudRefs({});
    };
  }, [engine]);

  const scrubFromClientX = (clientX: number, smooth: boolean) => {
    const track = scrubberTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    engine.scrollToRatio(ratio, smooth);
  };

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (draggingRef.current) {
        scrubFromClientX(e.clientX, false);
      }
    };
    const onPointerUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [engine]);

  const handleScrubKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    if (maxScroll <= 0) return;
    const curRatio = Math.min(Math.max(window.scrollY / maxScroll, 0), 1);
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(curRatio + 0.08, 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(curRatio - 0.08, 0);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 1;
    if (next !== null) {
      e.preventDefault();
      engine.scrollToRatio(next, true);
    }
  };

  return (
    <div className="cinema-hud" role="region" aria-label="Stage Controls">
      <div className="hud-left">
        <span ref={frameCounterRef} className="frame-counter tabular" />
        <div
          ref={scrubberTrackRef}
          className="scrubber-track"
          role="slider"
          tabIndex={0}
          aria-label="Scroll progress scrubber"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
          title="Drag or click to scroll page"
          onPointerDown={(e) => {
            e.preventDefault();
            draggingRef.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            scrubFromClientX(e.clientX, false);
          }}
          onKeyDown={handleScrubKeyDown}
        >
          <div ref={scrubberFillRef} className="scrubber-fill" />
        </div>
      </div>

      <div className="theme-switcher" title="Switch Accent Palette">
        {THEME_PRESETS.map((preset) => {
          const isActive = activeTheme === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              className={`swatch ${isActive ? 'active' : ''}`}
              style={{ background: preset.accent }}
              aria-label={preset.label}
              aria-pressed={isActive}
              title={preset.label}
              onClick={() => onSelectTheme(preset.id)}
            />
          );
        })}
      </div>

      <div className="hud-right">
        <button
          ref={scrollBtnRef}
          type="button"
          className="hud-btn"
          aria-label="Jump to top or bottom"
          onClick={() => engine.toggleTopBottom()}
        >
          <span ref={scrollBtnTextRef}>Bottom</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 5v14M19 12l-7 7-7-7" />
          </svg>
        </button>
      </div>
    </div>
  );
};
