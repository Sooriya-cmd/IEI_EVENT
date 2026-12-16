import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { Shield, Trophy, Activity, Wifi, WifiOff, PauseCircle, Sparkles } from 'lucide-react';
import type { SafeBoardSnapshot } from '../types';

interface BoardPageProps {
  reduceMotion: boolean;
  onToggleReduceMotion: () => void;
}

export const BoardPage: React.FC<BoardPageProps> = ({ reduceMotion, onToggleReduceMotion }) => {
  const [board, setBoard] = useState<SafeBoardSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number>(Date.now());
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [pageDurationSec, setPageDurationSec] = useState(12);

  useEffect(() => {
    fetch('/api/public/info')
      .then((r) => r.json())
      .then((info) => {
        if (info.boardPageSize) setPageSize(info.boardPageSize);
        if (info.boardPageDurationSec) setPageDurationSec(info.boardPageDurationSec);
      })
      .catch(() => {});

    fetch('/api/board')
      .then((r) => r.json())
      .then((snap: SafeBoardSnapshot) => {
        setBoard(snap);
        setLastUpdated(Date.now());
      })
      .catch(() => {});

    const socket = io({ auth: { role: 'board' } });
    socket.on('connect', () => {
      setConnected(true);
      fetch('/api/board')
        .then((r) => r.json())
        .then((snap: SafeBoardSnapshot) => {
          setBoard((prev) => (!prev || snap.revision >= prev.revision ? snap : prev));
          setLastUpdated(Date.now());
        })
        .catch(() => {});
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('board:update', (snap: SafeBoardSnapshot) => {
      setBoard((prev) => (!prev || snap.revision >= prev.revision ? snap : prev));
      setLastUpdated(Date.now());
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  const totalTeams = board?.teams.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalTeams / pageSize));
  const shouldAutoPaginate =
    totalPages > 1 && board?.event.status !== 'finished' && !board?.event.boardFrozen;

  useEffect(() => {
    if (page >= totalPages) setPage(0);
  }, [page, totalPages]);

  useEffect(() => {
    if (!shouldAutoPaginate) return;
    const id = setInterval(() => {
      setPage((p) => (p + 1) % totalPages);
    }, pageDurationSec * 1000);
    return () => clearInterval(id);
  }, [shouldAutoPaginate, totalPages, pageDurationSec]);

  const visibleTeams = board ? board.teams.slice(page * pageSize, (page + 1) * pageSize) : [];

  return (
    <div className="relative z-10 h-screen overflow-hidden flex flex-col p-4 lg:p-8 bg-void/90">
      {/* Top Projector Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-signal-secondary/30 pb-4 mb-4 shrink-0">
        <div>
          <div className="text-xs lg:text-sm tracking-[0.25em] uppercase text-signal-secondary">
            LIVE OPERATIONS LEADERBOARD
          </div>
          <h1 className="font-display text-2xl lg:text-4xl font-bold uppercase tracking-wider text-ink-primary">
            {board?.event.name ?? 'OPERATION BLACKOUT'}
          </h1>
        </div>

        <div className="flex items-center gap-4">
          {board?.event.boardFrozen ? (
            <span className="px-3 py-1.5 border border-signal-danger bg-signal-danger/15 text-signal-danger font-display text-sm lg:text-base uppercase tracking-wider">
              BOARD FROZEN
            </span>
          ) : board?.event.status === 'paused' ? (
            <span className="px-3 py-1.5 border border-signal-warn bg-signal-warn/15 text-signal-warn font-display text-sm lg:text-base uppercase tracking-wider inline-flex items-center gap-2">
              <PauseCircle className="w-5 h-5" /> EVENT PAUSED
            </span>
          ) : board?.event.status === 'finished' ? (
            <span className="px-3 py-1.5 border border-signal-primary bg-signal-primary/15 text-signal-primary font-display text-sm lg:text-base uppercase tracking-wider inline-flex items-center gap-2">
              <Trophy className="w-5 h-5" /> FINAL RESULTS
            </span>
          ) : board?.event.status === 'live' ? (
            <span className="px-3 py-1.5 border border-signal-primary/60 bg-signal-primary/10 text-signal-primary font-display text-sm lg:text-base uppercase tracking-wider">
              LIVE
            </span>
          ) : (
            <span className="px-3 py-1.5 border border-signal-secondary/50 text-signal-secondary font-display text-sm lg:text-base uppercase tracking-wider">
              STANDBY
            </span>
          )}

          <div className="text-right text-xs lg:text-sm text-ink-secondary">
            <div className="flex items-center justify-end gap-1.5">
              {connected ? (
                <Wifi className="w-4 h-4 text-signal-primary" />
              ) : (
                <WifiOff className="w-4 h-4 text-signal-danger animate-pulse" />
              )}
              <span>{connected ? 'SYNCED' : 'RECONNECTING...'}</span>
            </div>
            <div className="text-ink-muted text-xs">
              Updated {new Date(lastUpdated).toLocaleTimeString()}
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleReduceMotion}
            className={`p-2 border rounded-sm ${
              reduceMotion ? 'border-signal-primary text-signal-primary' : 'border-signal-secondary/30 text-ink-secondary'
            }`}
            title="Toggle Low-Motion Projector Mode"
            aria-label="Toggle Low-Motion Projector Mode"
          >
            <Sparkles className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content: Leaderboard + Activity Ticker */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Standings Table */}
        <section className="lg:col-span-8 tactical-panel p-4 lg:p-6 flex flex-col min-h-0">
          <div className="flex items-center justify-between mb-3 shrink-0">
            <h2 className="font-display text-sm lg:text-lg uppercase tracking-widest text-signal-secondary">
              Standings ({totalTeams} Teams)
            </h2>
            {totalPages > 1 && (
              <span className="text-xs lg:text-sm text-ink-muted">
                Page {page + 1} / {totalPages}
              </span>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {visibleTeams.length === 0 ? (
              <div className="h-full flex items-center justify-center text-ink-muted text-lg">
                Awaiting teams to join...
              </div>
            ) : (
              <div className="space-y-2.5">
                {visibleTeams.map((t) => {
                  const pct = board && board.totalPhases > 0 ? Math.round((t.phasesCompleted / board.totalPhases) * 100) : 0;
                  return (
                    <div
                      key={t.id}
                      className={`grid grid-cols-12 items-center gap-3 px-4 py-2.5 lg:py-3 border bg-surface/90 rounded-sm ${
                        t.rank === 1
                          ? 'border-signal-primary/70 bg-signal-primary/5'
                          : t.rank <= 3
                          ? 'border-signal-secondary/45'
                          : 'border-signal-secondary/15'
                      }`}
                    >
                      <div className="col-span-2 sm:col-span-1 font-display text-lg lg:text-2xl font-bold text-signal-secondary tabular-nums">
                        #{t.rank}
                      </div>
                      <div className="col-span-5 sm:col-span-5 min-w-0 flex items-center gap-2">
                        <span className="font-display text-base lg:text-xl font-semibold text-ink-primary truncate">
                          {t.name}
                        </span>
                        {t.shields > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-xs text-signal-secondary" title="Shield active">
                            <Shield className="w-4 h-4" /> {t.shields}
                          </span>
                        )}
                        {t.placement && (
                          <span className="px-2 py-0.5 text-xs bg-signal-primary text-void font-display font-bold rounded-sm">
                            RESTORED #{t.placement}
                          </span>
                        )}
                      </div>
                      <div className="col-span-3 sm:col-span-4">
                        <div className="flex items-center justify-between text-xs text-ink-secondary mb-1">
                          <span>
                            Layers {t.phasesCompleted}/{board?.totalPhases ?? 5}
                          </span>
                          <span>{pct}%</span>
                        </div>
                        <div className="h-2 bg-void border border-ink-muted/25 overflow-hidden">
                          <div
                            className="h-full bg-signal-primary transition-[width] duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="col-span-2 text-right font-display text-xl lg:text-3xl font-bold text-signal-primary tabular-nums">
                        {t.score}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Recent Events Ticker */}
        <aside className="lg:col-span-4 tactical-panel p-4 lg:p-6 flex flex-col min-h-0">
          <div className="flex items-center gap-2 mb-3 shrink-0">
            <Activity className="w-5 h-5 text-signal-primary" />
            <h2 className="font-display text-sm lg:text-lg uppercase tracking-widest text-signal-secondary">
              Telemetry Feed
            </h2>
          </div>
          <div className="flex-1 min-h-0 overflow-hidden space-y-2.5">
            {board?.recentEvents.map((ev) => (
              <div
                key={ev.id}
                className="p-3 border border-ink-muted/20 bg-void/70 text-xs lg:text-sm text-ink-primary"
              >
                <div className="text-xs text-ink-muted mb-1">
                  {new Date(ev.createdAt).toLocaleTimeString()} · {ev.eventType}
                </div>
                <div>{ev.message}</div>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
};
