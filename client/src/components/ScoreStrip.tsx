import React, { useEffect, useRef, useState } from 'react';
import { Clock, LogOut } from 'lucide-react';
import type { SafeTeamSnapshot } from '../types';
import { soundManager } from '../utils/sound';

interface ScoreStripProps {
  snapshot: SafeTeamSnapshot;
  serverOffsetMs: number;
  reduceMotion: boolean;
  onLeaveTeam: () => void;
}

export function formatCountdown(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ScoreStrip: React.FC<ScoreStripProps> = ({
  snapshot,
  serverOffsetMs,
  reduceMotion,
  onLeaveTeam
}) => {
  const { team, phases, event } = snapshot;
  const activePhase = phases.find((p) => p.status === 'active');

  const [displayScore, setDisplayScore] = useState(team.score);
  const prevScoreRef = useRef(team.score);
  const [scoreFlash, setScoreFlash] = useState(false);

  useEffect(() => {
    if (reduceMotion) {
      setDisplayScore(team.score);
      prevScoreRef.current = team.score;
      return;
    }
    const start = prevScoreRef.current;
    const end = team.score;
    if (start === end) return;
    setScoreFlash(true);
    const flashTimer = setTimeout(() => setScoreFlash(false), 600);
    const startTime = performance.now();
    const dur = 360;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - startTime) / dur);
      setDisplayScore(Math.round(start + (end - start) * p));
      if (p < 1) raf = requestAnimationFrame(tick);
      else prevScoreRef.current = end;
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(flashTimer);
    };
  }, [team.score, reduceMotion]);

  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const lastTickSecRef = useRef<number>(-1);

  useEffect(() => {
    if (!activePhase) {
      setRemainingMs(null);
      return;
    }
    if (event.status === 'paused' && activePhase.remainingMs !== null) {
      setRemainingMs(activePhase.remainingMs);
      return;
    }
    if (!activePhase.endsAt) {
      setRemainingMs(null);
      return;
    }
    const update = () => {
      const nowServer = Date.now() + serverOffsetMs;
      const rem = Math.max(0, activePhase.endsAt! - nowServer);
      setRemainingMs(rem);
      const sec = Math.ceil(rem / 1000);
      if (sec > 0 && sec <= 10 && sec !== lastTickSecRef.current) {
        lastTickSecRef.current = sec;
        soundManager.play('tick');
      }
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [activePhase, event.status, serverOffsetMs]);

  const isUrgent = remainingMs !== null && remainingMs > 0 && remainingMs < 60_000;

  return (
    <header className="sticky top-0 z-30 border-b border-signal-secondary/25 bg-void/95 backdrop-blur-md">
      <div className="glow-flow-bar h-[2px] w-full opacity-75" aria-hidden="true" />
      <div className="w-[94%] max-w-[1680px] mx-auto px-2 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        {/* Left section: Team name and branding only */}
        <div className="flex items-center min-w-0">
          <div className="px-3.5 py-1.5 border border-signal-secondary/45 bg-surface/95 glow-cyan min-w-0">
            <span className="block text-[10px] font-mono uppercase tracking-[0.22em] text-signal-secondary leading-none mb-1">
              Operation Blackout
            </span>
            <span className="block font-display text-sm sm:text-base font-bold tracking-wider uppercase text-ink-primary truncate max-w-[180px] sm:max-w-[320px]">
              {team.name}
            </span>
          </div>
        </div>

        {/* Right section: Points, Countdown Timer, Disconnect */}
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3.5">
          {/* Points */}
          <div
            className={`flex items-center gap-2 px-3.5 py-2 border transition-all duration-300 ${
              scoreFlash
                ? 'border-signal-primary bg-signal-primary/25 glow-green scale-[1.03]'
                : 'border-signal-primary/45 bg-signal-primary/10 glow-green'
            }`}
            aria-live="polite"
          >
            <span className="text-ink-secondary uppercase tracking-wider text-xs font-medium">Points</span>
            <span className="font-display font-bold text-signal-primary text-base sm:text-lg tabular-nums">
              {displayScore}
            </span>
          </div>

          {/* Countdown Timer */}
          <div
            className={`flex items-center gap-2 px-3.5 py-2 border text-sm sm:text-base tabular-nums transition-colors duration-300 ${
              isUrgent
                ? 'border-signal-danger bg-signal-danger/20 text-[#fecdd3] glow-danger'
                : event.status === 'paused'
                ? 'border-signal-warn/60 bg-signal-warn/15 text-[#fde68a] glow-amber'
                : 'border-signal-secondary/50 bg-elevated/95 text-ink-primary glow-cyan'
            }`}
            aria-label="Active layer timer"
          >
            <Clock
              className={`w-4 h-4 shrink-0 ${
                isUrgent ? 'text-signal-danger' : event.status === 'paused' ? 'text-signal-warn' : 'text-signal-secondary'
              }`}
              strokeWidth={1.75}
            />
            <span className="font-display font-bold tracking-wider text-ink-primary">
              {event.status === 'paused'
                ? `PAUSED ${remainingMs !== null ? formatCountdown(remainingMs) : ''}`
                : remainingMs !== null
                ? formatCountdown(remainingMs)
                : '--:--'}
            </span>
          </div>

          {/* Disconnect */}
          <button
            type="button"
            onClick={onLeaveTeam}
            className="inline-flex items-center gap-2 px-3.5 py-2 border border-ink-muted/35 bg-surface text-ink-secondary hover:border-signal-danger/70 hover:text-signal-danger hover:bg-signal-danger/10 text-xs sm:text-sm font-medium transition-colors"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.75} />
            <span>Disconnect</span>
          </button>
        </div>
      </div>
    </header>
  );
};
