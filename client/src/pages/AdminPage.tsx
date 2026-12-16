import React, { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  Play,
  Pause,
  RotateCcw,
  Download,
  RefreshCw,
  ShieldAlert,
  QrCode,
  Search,
  Lock,
  LogOut,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';

interface AdminOverview {
  event: {
    name: string;
    status: 'not_started' | 'live' | 'paused' | 'finished';
    boardFrozen: boolean;
    revision: number;
    timezone: string;
    contentLoadedAt: string;
  };
  phases: Array<{ id: number; title: string; timeLimitSec: number; questionCount: number }>;
  teams: Array<{
    id: string;
    name: string;
    variant: 'A' | 'B';
    rank: number;
    score: number;
    phasesCompleted: number;
    currentPhaseId: number | null;
    remainingSec: number | null;
    questionsCompleted: number;
    questionsRemaining: number;
    cluesCollected: number;
    wildcardStatus: string;
    tabLocked: boolean;
    tabViolations: number;
    pendingViolation: { id: number; violationNumber: number; eventType: string; detectedAt: number } | null;
    investigation?: {
      status: string;
      bestScore: number;
      attemptsUsed: number;
      queriesUsed: number;
      completed: boolean;
      clueAwarded: boolean;
      evidenceOpenedCount: number;
    } | null;
    shields: number;
    sabotageStealLoss: number;
    wrongCount: number;
    hintsUsed: number;
  }>;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

interface AuditEntry {
  id: number;
  teamId: string;
  teamName: string | null;
  delta: number;
  scoreBefore: number;
  scoreAfter: number;
  reasonType: string;
  reasonDetail: string;
  actor: string;
  createdAt: number;
}

const ADMIN_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'OperationBlackout'
};

export const AdminPage: React.FC = () => {
  const [authed, setAuthed] = useState(false);
  const [password, setPassword] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; msg: string } | null>(null);

  const [qrData, setQrData] = useState<{ url: string; dataUrl: string } | null>(null);
  const [scoreModal, setScoreModal] = useState<{ teamId: string; teamName: string } | null>(null);
  const [scoreDelta, setScoreDelta] = useState('5');
  const [scoreReason, setScoreReason] = useState('');
  const [timeModal, setTimeModal] = useState<{ teamId: string; teamName: string; remainingSec: number | null } | null>(null);
  const [timeMode, setTimeMode] = useState<'add' | 'reduce' | 'set'>('add');
  const [timeMins, setTimeMins] = useState('2');
  const [timeSecs, setTimeSecs] = useState('0');
  const [timeReason, setTimeReason] = useState('');
  const [generatedAuth, setGeneratedAuth] = useState<{ playerName: string; code: string; expiresAt: number; violationNumber: number } | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ title: string; detail: string; onConfirm: () => Promise<void> } | null>(null);

  const loadData = useCallback(async () => {
    const res = await fetch(`/api/admin/overview?search=${encodeURIComponent(search)}&page=${page}&limit=20`);
    if (res.status === 401) {
      setAuthed(false);
      return;
    }
    if (res.ok) {
      setAuthed(true);
      setOverview(await res.json());
      const aRes = await fetch('/api/admin/audit?limit=40');
      if (aRes.ok) {
        const aData = await aRes.json();
        setAudit(aData.entries || []);
      }
    }
  }, [search, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!authed) return;
    const socket = io({ auth: { role: 'admin' } });
    socket.on('admin:update', () => {
      loadData();
    });
    return () => {
      socket.disconnect();
    };
  }, [authed, loadData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginErr(null);
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const data = await res.json();
    if (!res.ok) {
      setLoginErr(data.error || 'Invalid password.');
      return;
    }
    setPassword('');
    setAuthed(true);
    loadData();
  };

  const postAdmin = async (url: string, body?: unknown, successMsg?: string) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: ADMIN_HEADERS,
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusBanner({ ok: false, msg: data.error || 'Action failed.' });
      return false;
    }
    if (successMsg) setStatusBanner({ ok: true, msg: successMsg });
    await loadData();
    return true;
  };

  const handleLoadQr = async () => {
    const teamUrl = `${window.location.origin}/`;
    const res = await fetch(`/api/admin/qr?url=${encodeURIComponent(teamUrl)}`);
    if (res.ok) {
      setQrData(await res.json());
    }
  };

  if (!authed) {
    return (
      <main className="relative z-10 min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-md tactical-panel tactical-panel-active p-6 space-y-5">
          <div className="flex items-center gap-2 text-signal-secondary text-xs uppercase tracking-[0.2em]">
            <Lock className="w-4 h-4" />
            <span>Mission Control // Admin Auth</span>
          </div>
          <h1 className="font-display text-2xl font-bold uppercase text-ink-primary">Admin Console</h1>
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label htmlFor="admin-pw" className="block text-xs uppercase tracking-wider text-ink-secondary mb-1.5">
                Admin Password
              </label>
              <input
                id="admin-pw"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2.5 bg-void border border-signal-secondary/30 text-sm text-ink-primary rounded-sm"
              />
            </div>
            {loginErr && (
              <div role="alert" className="p-2.5 border border-signal-danger text-signal-danger text-xs">
                {loginErr}
              </div>
            )}
            <button
              type="submit"
              className="w-full py-2.5 bg-signal-primary text-void font-display font-bold text-xs uppercase tracking-widest rounded-sm"
            >
              Authenticate
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <div className="relative z-10 min-h-screen p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-signal-secondary/25 pb-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-signal-secondary">MISSION CONTROL</div>
          <h1 className="font-display text-2xl font-bold uppercase text-ink-primary">
            {overview?.event.name ?? 'Operation Blackout'} — Admin
          </h1>
          <div className="text-xs text-ink-muted mt-0.5">
            Status: <span className="text-signal-primary uppercase font-bold">{overview?.event.status}</span> | Timezone:{' '}
            {overview?.event.timezone} | Content loaded:{' '}
            {overview?.event.contentLoadedAt ? new Date(overview.event.contentLoadedAt).toLocaleTimeString() : '—'}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={window.location.port === '4174' ? 'http://localhost:5173/board' : 'http://localhost:3000/board'}
            target="_blank"
            rel="noreferrer"
            className="px-3 py-2 border border-signal-secondary/40 text-xs text-signal-secondary hover:bg-signal-secondary/10 rounded-sm"
          >
            Open Projector Board
          </a>
          <button
            type="button"
            onClick={handleLoadQr}
            className="px-3 py-2 border border-signal-secondary/40 text-xs text-ink-primary hover:border-signal-primary inline-flex items-center gap-1.5 rounded-sm"
          >
            <QrCode className="w-4 h-4 text-signal-primary" /> Team QR
          </button>
          <a
            href="/api/admin/export.csv"
            className="px-3 py-2 border border-signal-primary/50 text-xs text-signal-primary hover:bg-signal-primary/10 inline-flex items-center gap-1.5 rounded-sm"
          >
            <Download className="w-4 h-4" /> Export CSV
          </a>
          <button
            type="button"
            onClick={async () => {
              await fetch('/api/admin/logout', { method: 'POST', headers: ADMIN_HEADERS });
              setAuthed(false);
              setOverview(null);
            }}
            className="px-3 py-2 border border-signal-danger/40 text-xs text-signal-danger hover:bg-signal-danger/10 inline-flex items-center gap-1.5 rounded-sm"
          >
            <LogOut className="w-4 h-4" /> Logout
          </button>
        </div>
      </header>

      {statusBanner && (
        <div
          role="status"
          className={`p-3 border text-xs sm:text-sm flex items-center justify-between ${
            statusBanner.ok
              ? 'border-signal-primary/60 bg-signal-primary/10 text-signal-primary'
              : 'border-signal-danger/60 bg-signal-danger/10 text-signal-danger'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {statusBanner.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {statusBanner.msg}
          </span>
          <button type="button" onClick={() => setStatusBanner(null)} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Global Controls */}
      <section className="tactical-panel p-4 space-y-3" aria-label="Global Event Controls">
        <h2 className="font-display text-xs uppercase tracking-widest text-signal-secondary">
          Global Event Controls (Affects All Teams)
        </h2>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => postAdmin('/api/admin/event/start', undefined, 'Event started.')}
            className="px-3.5 py-2 bg-signal-primary text-void font-display font-bold text-xs uppercase inline-flex items-center gap-1.5 rounded-sm"
          >
            <Play className="w-4 h-4" /> Start Event
          </button>
          <button
            type="button"
            onClick={() => postAdmin('/api/admin/event/pause', undefined, 'Event paused. Timers held.')}
            className="px-3.5 py-2 border border-signal-warn text-signal-warn text-xs uppercase inline-flex items-center gap-1.5 rounded-sm"
          >
            <Pause className="w-4 h-4" /> Pause Event
          </button>
          <button
            type="button"
            onClick={() => postAdmin('/api/admin/event/resume', undefined, 'Event resumed.')}
            className="px-3.5 py-2 border border-signal-secondary text-signal-secondary text-xs uppercase inline-flex items-center gap-1.5 rounded-sm"
          >
            <Play className="w-4 h-4" /> Resume Event
          </button>
          <button
            type="button"
            onClick={() =>
              setConfirmAction({
                title: 'Finish Event?',
                detail: 'Marks the event as FINISHED, locks player submissions, and switches the projector board to Final Results.',
                onConfirm: async () => {
                  await postAdmin('/api/admin/event/finish', undefined, 'Event finished.');
                }
              })
            }
            className="px-3.5 py-2 border border-ink-secondary/40 text-ink-primary text-xs uppercase rounded-sm"
          >
            Finish Event
          </button>
          <button
            type="button"
            onClick={() =>
              setConfirmAction({
                title: overview?.event.boardFrozen ? 'Release Kill Switch?' : 'Engage Kill Switch?',
                detail: overview?.event.boardFrozen
                  ? 'Unfreezes the event so teams can submit answers again.'
                  : 'Immediately blocks all player answer, hint, wildcard, and master-code submissions while keeping the board visible.',
                onConfirm: async () => {
                  await postAdmin(
                    '/api/admin/board/freeze',
                    { frozen: !overview?.event.boardFrozen },
                    overview?.event.boardFrozen ? 'Kill switch released.' : 'Kill switch engaged.'
                  );
                }
              })
            }
            className={`px-3.5 py-2 border text-xs uppercase inline-flex items-center gap-1.5 rounded-sm ${
              overview?.event.boardFrozen
                ? 'bg-signal-danger text-void font-bold border-signal-danger'
                : 'border-signal-danger text-signal-danger'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            {overview?.event.boardFrozen ? 'Release Kill Switch' : 'Kill Switch (Freeze)'}
          </button>
          <button
            type="button"
            onClick={() => postAdmin('/api/admin/content/reload', undefined, 'Content reloaded from /content/*.json')}
            className="px-3.5 py-2 border border-signal-secondary/40 text-ink-primary text-xs uppercase inline-flex items-center gap-1.5 rounded-sm"
          >
            <RefreshCw className="w-4 h-4" /> Reload Content
          </button>
        </div>

        <div className="pt-2 border-t border-signal-secondary/15 flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-muted mr-1">Force-start Layer for ALL teams:</span>
          {overview?.phases.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() =>
                setConfirmAction({
                  title: `Start Layer ${p.id} (${p.title}) for ALL teams?`,
                  detail: 'This will set Layer ' + p.id + ' as active for every non-reset team immediately.',
                  onConfirm: async () => {
                    await postAdmin(`/api/admin/phases/${p.id}/start`, {}, `Layer ${p.id} started for all teams.`);
                  }
                })
              }
              className="px-2.5 py-1 text-xs border border-signal-secondary/30 hover:border-signal-primary text-ink-secondary hover:text-ink-primary rounded-sm"
            >
              L{p.id}: {p.title}
            </button>
          ))}
        </div>
      </section>

      {/* Players Table */}
      <section className="tactical-panel p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xs uppercase tracking-widest text-signal-secondary">
            Players ({overview?.pagination.total ?? 0})
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search"
              className="w-full pl-8 pr-3 py-2 bg-void border border-ink-muted/30 text-xs text-ink-primary"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-signal-secondary/25 text-ink-secondary uppercase">
                <th className="py-2 pr-3">Rank</th>
                <th className="py-2 pr-3">Player</th>
                <th className="py-2 pr-3">Var</th>
                <th className="py-2 pr-3">Score</th>
                <th className="py-2 pr-3">Layers / Timer</th>
                <th className="py-2 pr-3">Wrong / Hints</th>
                <th className="py-2 pr-3">Tab Status</th>
                <th className="py-2 text-right">Player Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-signal-secondary/10">
              {overview?.teams.map((t) => (
                <tr key={t.id} className="hover:bg-elevated/40">
                  <td className="py-2.5 pr-3 font-display text-signal-secondary">#{t.rank}</td>
                  <td className="py-2.5 pr-3 font-semibold text-ink-primary">{t.name}</td>
                  <td className="py-2.5 pr-3">
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          title: `Reassign ${t.name} to Variant ${t.variant === 'A' ? 'B' : 'A'}?`,
                          detail: 'Only allowed before the player attempts any question.',
                          onConfirm: async () => {
                            await postAdmin(
                              `/api/admin/teams/${t.id}/variant`,
                              { variant: t.variant === 'A' ? 'B' : 'A' },
                              `Reassigned ${t.name} variant.`
                            );
                          }
                        })
                      }
                      className="px-2 py-0.5 border border-signal-secondary/30 text-signal-secondary"
                    >
                      {t.variant}
                    </button>
                  </td>
                  <td className="py-2.5 pr-3 font-display font-bold text-signal-primary">{t.score}</td>
                  <td className="py-2.5 pr-3 text-ink-primary">
                    {t.phasesCompleted}/{overview.phases.length} (L{t.currentPhaseId ?? '—'}{' '}
                    {t.remainingSec !== null ? `· ${Math.floor(t.remainingSec / 60)}m${t.remainingSec % 60}s` : ''})
                  </td>
                  <td className="py-2.5 pr-3 text-ink-secondary">
                    {t.wrongCount}W / {t.hintsUsed}H
                  </td>
                  <td className="py-2.5 pr-3">
                    {t.tabLocked ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(`/api/admin/teams/${t.id}/tab-auth-code`, {
                            method: 'POST',
                            headers: ADMIN_HEADERS
                          });
                          const data = await res.json();
                          if (res.ok) {
                            setGeneratedAuth({
                              playerName: t.name,
                              code: data.code,
                              expiresAt: data.expiresAt,
                              violationNumber: data.violationNumber
                            });
                            await loadData();
                          } else {
                            setStatusBanner({ ok: false, msg: data.error || 'Could not generate code.' });
                          }
                        }}
                        className="px-2 py-1 bg-signal-danger/20 border border-signal-danger text-signal-danger font-bold uppercase"
                      >
                        LOCKED (#{t.tabViolations}) — GEN CODE
                      </button>
                    ) : (
                      <span className="text-ink-muted">
                        OK ({t.tabViolations} viol)
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setScoreModal({ teamId: t.id, teamName: t.name })}
                      className="px-2 py-1 border border-signal-primary/40 text-signal-primary hover:bg-signal-primary/10"
                    >
                      Adjust Score
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTimeModal({ teamId: t.id, teamName: t.name, remainingSec: t.remainingSec });
                        setTimeMode('add');
                        setTimeMins('2');
                        setTimeSecs('0');
                        setTimeReason('');
                      }}
                      className="px-2 py-1 border border-signal-secondary/50 text-signal-secondary hover:bg-signal-secondary/10"
                    >
                      ADJUST TIME
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {overview && overview.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-ink-muted/20 text-xs text-ink-secondary">
            <span>
              Page {overview.pagination.page} of {overview.pagination.totalPages} ({overview.pagination.total} total)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 border border-ink-muted/30 text-ink-primary disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page >= overview.pagination.totalPages}
                onClick={() => setPage((p) => Math.min(overview.pagination.totalPages, p + 1))}
                className="px-3 py-1 border border-ink-muted/30 text-ink-primary disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {/* PROGRESS Section (renamed from Score & Admin Audit Log) */}
      <section className="tactical-panel p-4 space-y-3" aria-label="Player Progress">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xs uppercase tracking-widest text-signal-primary">
            PROGRESS ({overview?.event.timezone})
          </h2>
          <span className="text-xs text-ink-muted">Individual Analyst Telemetry</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {overview?.teams.map((t) => {
            const pct = overview.phases.length > 0 ? Math.round((t.phasesCompleted / overview.phases.length) * 100) : 0;
            return (
              <div key={t.id} className="p-3 bg-void/80 border border-signal-secondary/20 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-display font-bold text-ink-primary">
                    #{t.rank} {t.name}
                  </span>
                  <span className="font-display text-signal-primary font-bold">{t.score} pts</span>
                </div>
                <div className="h-1.5 bg-surface border border-signal-secondary/25">
                  <div className="h-full bg-signal-primary" style={{ width: `${pct}%` }} />
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-ink-secondary">
                  <div>Active phase: Layer {t.currentPhaseId ?? 'Done'}</div>
                  <div>
                    Remaining: {t.remainingSec !== null ? `${Math.floor(t.remainingSec / 60)}m ${t.remainingSec % 60}s` : '—'}
                  </div>
                  <div>
                    Questions: {t.questionsCompleted} done / {t.questionsRemaining} left
                  </div>
                  <div>
                    Clues: {t.cluesCollected}/{overview.phases.length} · Hints: {t.hintsUsed}
                  </div>
                  <div>Wildcard: {t.wildcardStatus}</div>
                  <div className={t.tabLocked ? 'text-signal-danger font-medium' : 'text-ink-secondary'}>
                    Tab: {t.tabLocked ? `Locked (#${t.tabViolations})` : `Clear (${t.tabViolations})`}
                  </div>
                  {t.investigation && (
                    <div className="col-span-2 pt-1 border-t border-signal-secondary/15 flex items-center justify-between text-signal-secondary">
                      <span>
                        Phase 5 Inv: {t.investigation.status.toUpperCase()} ({t.investigation.bestScore}/100,{' '}
                        {t.investigation.attemptsUsed} sub, {t.investigation.evidenceOpenedCount}/8 ev)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({
                            title: `Reset Phase 5 Investigation for ${t.name}?`,
                            detail: 'Resets investigation attempts and queries so the player can re-run Phase 5.',
                            onConfirm: async () => {
                              await postAdmin(`/api/admin/teams/${t.id}/investigation/reset`, {}, `Reset investigation for ${t.name}.`);
                            }
                          })
                        }
                        className="text-[11px] underline text-signal-warn"
                      >
                        Reset Inv
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Preserved Audit Log */}
      <section className="tactical-panel p-4 space-y-3" aria-label="Audit Log">
        <h2 className="font-display text-xs uppercase tracking-widest text-signal-secondary">
          Audit Log ({overview?.event.timezone})
        </h2>
        <div className="max-h-56 overflow-y-auto space-y-1.5 text-xs">
          {audit.map((entry) => (
            <div key={entry.id} className="p-2 bg-void/70 border border-signal-secondary/15 flex flex-wrap justify-between gap-2">
              <div>
                <span className="text-ink-muted mr-2">{new Date(entry.createdAt).toLocaleTimeString()}</span>
                <span className="text-signal-secondary font-semibold mr-2">{entry.teamName ?? 'GLOBAL'}</span>
                <span className="text-ink-primary">{entry.reasonDetail}</span>
              </div>
              <div className="font-mono">
                <span className={entry.delta >= 0 ? 'text-signal-primary' : 'text-signal-danger'}>
                  {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                </span>{' '}
                <span className="text-ink-muted">
                  ({entry.scoreBefore} → {entry.scoreAfter}) [{entry.actor}]
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* QR Modal */}
      {qrData && (
        <div className="fixed inset-0 z-50 bg-void/85 flex items-center justify-center p-4">
          <div className="tactical-panel tactical-panel-active p-6 max-w-sm w-full text-center space-y-4">
            <h3 className="font-display text-base uppercase text-signal-primary">Team Join QR Code</h3>
            <img src={qrData.dataUrl} alt="Team Join QR Code" className="mx-auto border border-signal-primary/40" />
            <p className="text-xs text-ink-secondary break-all">{qrData.url}</p>
            <button
              type="button"
              onClick={() => setQrData(null)}
              className="px-4 py-2 bg-signal-primary text-void font-display font-bold text-xs uppercase rounded-sm"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Score Adjustment Modal */}
      {scoreModal && (
        <div className="fixed inset-0 z-50 bg-void/85 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await postAdmin(
                `/api/admin/teams/${scoreModal.teamId}/score`,
                { delta: Number(scoreDelta), reason: scoreReason },
                `Adjusted score for ${scoreModal.teamName}.`
              );
              if (ok) {
                setScoreModal(null);
                setScoreReason('');
              }
            }}
            className="tactical-panel tactical-panel-active p-6 max-w-md w-full space-y-4"
          >
            <h3 className="font-display text-base uppercase text-signal-primary">Adjust Score: {scoreModal.teamName}</h3>
            <div>
              <label className="block text-xs text-ink-secondary mb-1">Delta (e.g. 5 or -3)</label>
              <input
                type="number"
                required
                value={scoreDelta}
                onChange={(e) => setScoreDelta(e.target.value)}
                className="w-full px-3 py-2 bg-void border border-signal-secondary/30 text-sm text-ink-primary"
              />
            </div>
            <div>
              <label className="block text-xs text-ink-secondary mb-1">Required Reason</label>
              <input
                type="text"
                required
                minLength={2}
                value={scoreReason}
                onChange={(e) => setScoreReason(e.target.value)}
                placeholder="e.g. Tie-breaker bonus / rule penalty"
                className="w-full px-3 py-2 bg-void border border-signal-secondary/30 text-sm text-ink-primary"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setScoreModal(null)} className="px-3 py-2 text-xs text-ink-secondary">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-signal-primary text-void font-display font-bold text-xs uppercase">
                Apply
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Adjust Time Modal */}
      {timeModal && (
        <div className="fixed inset-0 z-50 bg-void/85 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const totalSec = Math.max(0, (Number(timeMins) || 0) * 60 + (Number(timeSecs) || 0));
              const ok = await postAdmin(
                `/api/admin/teams/${timeModal.teamId}/time`,
                { mode: timeMode, durationSec: totalSec, reason: timeReason },
                `Adjusted timer for ${timeModal.teamName}.`
              );
              if (ok) {
                setTimeModal(null);
              }
            }}
            className="tactical-panel tactical-panel-active p-6 max-w-md w-full space-y-4"
          >
            <h3 className="font-display text-base uppercase text-signal-secondary">ADJUST TIME: {timeModal.teamName}</h3>
            <div className="text-xs text-ink-secondary">
              Current Remaining:{' '}
              {timeModal.remainingSec !== null
                ? `${Math.floor(timeModal.remainingSec / 60)}m ${timeModal.remainingSec % 60}s`
                : 'No active timer'}
            </div>
            <div>
              <label className="block text-xs text-ink-secondary mb-1">Adjustment Type</label>
              <select
                value={timeMode}
                onChange={(e) => setTimeMode(e.target.value as 'add' | 'reduce' | 'set')}
                className="w-full px-3 py-2 bg-void border border-signal-secondary/30 text-sm text-ink-primary"
              >
                <option value="add">Add Time</option>
                <option value="reduce">Reduce Time</option>
                <option value="set">Set Remaining Time Manually</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-ink-secondary mb-1">Minutes</label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={timeMins}
                  onChange={(e) => setTimeMins(e.target.value)}
                  className="w-full px-3 py-2 bg-void border border-signal-secondary/30 text-sm text-ink-primary"
                />
              </div>
              <div>
                <label className="block text-xs text-ink-secondary mb-1">Seconds</label>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={timeSecs}
                  onChange={(e) => setTimeSecs(e.target.value)}
                  className="w-full px-3 py-2 bg-void border border-signal-secondary/30 text-sm text-ink-primary"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-ink-secondary mb-1">Required Reason</label>
              <input
                type="text"
                required
                minLength={2}
                value={timeReason}
                onChange={(e) => setTimeReason(e.target.value)}
                placeholder="e.g. Technical delay / authorized break"
                className="w-full px-3 py-2 bg-void border border-signal-secondary/30 text-sm text-ink-primary"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTimeModal(null)} className="px-3 py-2 text-xs text-ink-secondary">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 bg-signal-secondary text-void font-display font-bold text-xs uppercase">
                Apply Time
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Generated Tab Authorization Code Modal */}
      {generatedAuth && (
        <div className="fixed inset-0 z-50 bg-void/85 flex items-center justify-center p-4">
          <div className="tactical-panel tactical-panel-active p-6 max-w-sm w-full space-y-4 text-center">
            <h3 className="font-display text-base uppercase text-signal-primary">One-Time Authorization Code</h3>
            <p className="text-xs text-ink-secondary">
              For <span className="text-ink-primary font-bold">{generatedAuth.playerName}</span> (Violation #{generatedAuth.violationNumber})
            </p>
            <div className="p-4 bg-void border border-signal-primary font-display text-2xl font-bold tracking-[0.25em] text-signal-primary">
              {generatedAuth.code}
            </div>
            <p className="text-[11px] text-ink-muted">
              Expires at {new Date(generatedAuth.expiresAt).toLocaleTimeString()}. Single-use only.
            </p>
            <button
              type="button"
              onClick={() => setGeneratedAuth(null)}
              className="px-4 py-2 bg-signal-primary text-void font-display font-bold text-xs uppercase"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-void/85 flex items-center justify-center p-4">
          <div className="tactical-panel tactical-panel-active p-6 max-w-md w-full space-y-4">
            <h3 className="font-display text-base uppercase text-signal-warn">{confirmAction.title}</h3>
            <p className="text-xs sm:text-sm text-ink-secondary">{confirmAction.detail}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-3 py-2 text-xs text-ink-secondary border border-signal-secondary/30 rounded-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await confirmAction.onConfirm();
                  setConfirmAction(null);
                }}
                className="px-4 py-2 bg-signal-warn text-void font-display font-bold text-xs uppercase rounded-sm"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
