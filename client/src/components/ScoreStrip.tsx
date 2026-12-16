import React, { useEffect, useRef, useState } from 'react';
import { Shield, Volume2, VolumeX, Sparkles, Clock, Award, Wifi, WifiOff } from 'lucide-react';
import type { SafeTeamSnapshot } from '../types';
import { soundManager } from '../utils/sound';

interface ScoreStripProps {
  snapshot: SafeTeamSnapshot;
  connected: boolean;
  serverOffsetMs: number;
  muted: boolean;
  onToggleMute: () => void;
  reduceMotion: boolean;
  onToggleReduceMotion: () => void;
}

export function formatCountdown(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ScoreStrip: React.FC<ScoreStripProps> = ({
  snapshot,
  connected,
  serverOffsetMs,
  muted,
  onToggleMute,
  reduceMotion,
  onToggleReduceMotion
}) => {
  const { team, phases, event } = snapshot;
  const activePhase = phases.find((p) => p.status === 'active');

  const [displayScore, setDisplayScore] = useState(team.score);
  const prevScoreRef = useRef(team.score);

  useEffect(() => {
    if (reduceMotion) {
      setDisplayScore(team.score);
      prevScoreRef.current = team.score;
      return;
    }
    const start = prevScoreRef.current;
    const end = team.score;
    if (start === end) return;
    const startTime = performance.now();
    const dur = 320;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - startTime) / dur);
      setDisplayScore(Math.round(start + (end - start) * p));
      if (p < 1) raf = requestAnimationFrame(tick);
      else prevScoreRef.current = end;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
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
    <header className="sticky top-0 z-30 border-b border-ink-muted/25 bg-void/95 backdrop-blur-sm">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            {connected ? (
              <Wifi className="w-4 h-4 text-signal-primary shrink-0" strokeWidth={1.5} aria-label="Connected" />
            ) : (
              <WifiOff className="w-4 h-4 text-signal-danger shrink-0 animate-pulse" strokeWidth={1.5} aria-label="Reconnecting" />
            )}
            <span className="font-display text-xs sm:text-sm tracking-wide uppercase text-ink-primary truncate max-w-[140px] sm:max-w-[220px]">
              {team.name}
            </span>
          </div>
          {team.shields > 0 && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 text-xs border border-ink-muted/30 bg-surface text-signal-secondary"
              title="Active Shield"
            >
              <Shield className="w-4 h-4" strokeWidth={1.5} />
              <span>{team.shields}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-4 sm:gap-6">
          <div className="flex items-center gap-1.5 text-xs sm:text-sm" aria-label={`Rank ${team.rank} of ${team.totalTeams}`}>
            <Award className="w-4 h-4 text-signal-secondary" strokeWidth={1.5} />
            <span className="text-ink-secondary">Rank</span>
            <span className="font-display font-semibold text-ink-primary tabular-nums">
              #{team.rank}
              <span className="text-ink-muted text-xs">/{team.totalTeams}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-xs sm:text-sm" aria-live="polite">
            <span className="text-ink-secondary">Pts</span>
            <span className="font-display font-semibold text-signal-primary text-base sm:text-lg tabular-nums">
              {displayScore}
            </span>
          </div>

          <div
            className={`flex items-center gap-1.5 px-2 py-1 border text-xs sm:text-sm tabular-nums ${
              isUrgent
                ? 'border-signal-danger bg-signal-danger/15 text-signal-danger animate-pulse'
                : event.status === 'paused'
                ? 'border-signal-warn/50 bg-signal-warn/10 text-signal-warn'
                : 'border-ink-muted/30 bg-surface text-ink-primary'
            }`}
            aria-label="Active layer timer"
          >
            <Clock className="w-4 h-4" strokeWidth={1.5} />
            <span className="font-display font-semibold">
              {event.status === 'paused'
                ? `Paused ${remainingMs !== null ? formatCountdown(remainingMs) : ''}`
                : remainingMs !== null
                ? formatCountdown(remainingMs)
                : '--:--'}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleMute}
              className="p-2 border border-ink-muted/25 hover:border-signal-secondary/50 text-ink-secondary hover:text-ink-primary transition-colors"
              aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
              title={muted ? 'Unmute SFX' : 'Mute SFX'}
            >
              {muted ? <VolumeX className="w-4 h-4 text-signal-danger" strokeWidth={1.5} /> : <Volume2 className="w-4 h-4" strokeWidth={1.5} />}
            </button>
            <button
              type="button"
              onClick={onToggleReduceMotion}
              className={`p-2 border transition-colors ${
                reduceMotion
                  ? 'border-signal-primary/60 text-signal-primary bg-signal-primary/10'
                  : 'border-ink-muted/25 text-ink-secondary hover:text-ink-primary'
              }`}
              aria-label={reduceMotion ? 'Enable animations' : 'Reduce motion'}
              title={reduceMotion ? 'Reduced motion ON' : 'Reduce motion'}
            >
              <Sparkles className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
