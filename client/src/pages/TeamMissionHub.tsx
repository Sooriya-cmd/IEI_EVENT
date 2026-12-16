import React, { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Lock,
  Terminal,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  Zap,
  KeyRound,
  Mail,
  Shield,
  Send,
  LogOut,
  Users
} from 'lucide-react';
import { PromptRenderer } from '../components/CodeBlock';
import { InvestigationWorkspace } from '../components/InvestigationWorkspace';
import { ScoreStrip } from '../components/ScoreStrip';
import { TypedText } from '../components/TypedText';
import type { SafePhase, SafeQuestion, SafeTeamSnapshot } from '../types';
import { soundManager } from '../utils/sound';

interface TeamMissionHubProps {
  snapshot: SafeTeamSnapshot;
  token: string;
  connected: boolean;
  serverOffsetMs: number;
  muted: boolean;
  onToggleMute: () => void;
  reduceMotion: boolean;
  onToggleReduceMotion: () => void;
  onSnapshotUpdate: (snap: SafeTeamSnapshot) => void;
  onLeaveTeam: () => void;
}

export const TeamMissionHub: React.FC<TeamMissionHubProps> = ({
  snapshot,
  token,
  connected,
  serverOffsetMs,
  muted,
  onToggleMute,
  reduceMotion,
  onToggleReduceMotion,
  onSnapshotUpdate,
  onLeaveTeam
}) => {
  const [selectedPhaseId, setSelectedPhaseId] = useState<number>(
    snapshot.team.currentPhaseId ?? snapshot.phases[0]?.id ?? 1
  );
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [shakeQuestionId, setShakeQuestionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [hintConfirmId, setHintConfirmId] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const [wcAnswer, setWcAnswer] = useState('');
  const [wcBusy, setWcBusy] = useState(false);
  const [wcMsg, setWcMsg] = useState<string | null>(null);

  const [masterInput, setMasterInput] = useState('');
  const [masterMsg, setMasterMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [masterBusy, setMasterBusy] = useState(false);

  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [authCodeInput, setAuthCodeInput] = useState('');
  const [authCodeError, setAuthCodeError] = useState<string | null>(null);
  const [authCodeBusy, setAuthCodeBusy] = useState(false);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 250);
    return () => clearInterval(id);
  }, [serverOffsetMs]);

  // Tab-switch protection (browser-based monitoring)
  useEffect(() => {
    if (snapshot.event.status !== 'live' || snapshot.event.boardFrozen || snapshot.team.tabLocked) return;

    let lastSent = 0;
    const triggerViolation = async (eventType: string) => {
      const t = Date.now();
      if (t - lastSent < 1500) return;
      lastSent = t;
      try {
        const res = await fetch('/api/team/tab-violation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ eventType })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.snapshot) onSnapshotUpdate(data.snapshot);
        }
      } catch {
        // ignore network errors during blur
      }
    };

    const onVisChange = () => {
      if (document.hidden) triggerViolation('visibilitychange');
    };
    const onBlur = () => {
      triggerViolation('window_blur');
    };
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) triggerViolation('fullscreen_exit');
    };

    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [snapshot.event.status, snapshot.event.boardFrozen, snapshot.team.tabLocked, token, onSnapshotUpdate]);

  const handleTabUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authCodeInput.trim() || authCodeBusy) return;
    setAuthCodeBusy(true);
    setAuthCodeError(null);
    try {
      const res = await fetch('/api/team/tab-unlock', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ code: authCodeInput.trim() })
      });
      const data = await res.json();
      if (!res.ok) {
        soundManager.play('wrong');
        setAuthCodeError(data.error || 'Invalid authorization code.');
        return;
      }
      soundManager.play('correct');
      setAuthCodeInput('');
      onSnapshotUpdate(data.snapshot);
    } catch {
      setAuthCodeError('Network error verifying authorization code.');
    } finally {
      setAuthCodeBusy(false);
    }
  };

  // Auto-focus newly active phase when team advances
  useEffect(() => {
    if (snapshot.team.currentPhaseId) {
      setSelectedPhaseId(snapshot.team.currentPhaseId);
    }
  }, [snapshot.team.currentPhaseId]);

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };

  const selectedPhase: SafePhase | undefined = snapshot.phases.find((p) => p.id === selectedPhaseId) ?? snapshot.phases[0];

  const handleAnswerSubmit = async (phaseId: number, question: SafeQuestion, e: React.FormEvent) => {
    e.preventDefault();
    const val = (answers[question.id] ?? '').trim();
    if (!val || submittingId) return;
    setSubmittingId(question.id);
    setFeedback((prev) => ({ ...prev, [question.id]: { ok: true, msg: '' } }));

    try {
      const res = await fetch(`/api/team/phases/${phaseId}/answer`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ questionId: question.id, answer: val })
      });
      const data = await res.json();
      if (!res.ok) {
        soundManager.play('wrong');
        setShakeQuestionId(question.id);
        setTimeout(() => setShakeQuestionId(null), 350);
        setFeedback((prev) => ({ ...prev, [question.id]: { ok: false, msg: data.error || 'Submission rejected.' } }));
        return;
      }

      onSnapshotUpdate(data.snapshot);
      if (data.correct) {
        soundManager.play('correct');
        setFeedback((prev) => ({
          ...prev,
          [question.id]: {
            ok: true,
            msg: data.phaseCompleted
              ? `Layer breached (+${data.delta} pts). Clue unlocked: ${data.clueAwarded?.value}`
              : `Verified (+${data.delta} pts)`
          }
        }));
      } else {
        soundManager.play('wrong');
        setShakeQuestionId(question.id);
        setTimeout(() => setShakeQuestionId(null), 350);
        setFeedback((prev) => ({
          ...prev,
          [question.id]: {
            ok: false,
            msg: `Incorrect (${data.delta} pts). Cooldown: ${data.cooldownRemainingSec}s.`
          }
        }));
      }
    } catch {
      setFeedback((prev) => ({ ...prev, [question.id]: { ok: false, msg: 'Connection error. Retry.' } }));
    } finally {
      setSubmittingId(null);
    }
  };

  const handleRequestHint = async (phaseId: number, questionId: string) => {
    setHintConfirmId(null);
    setSubmittingId(questionId);
    try {
      const res = await fetch(`/api/team/phases/${phaseId}/hint`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ questionId })
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback((prev) => ({ ...prev, [questionId]: { ok: false, msg: data.error || 'Hint unavailable.' } }));
        return;
      }
      soundManager.play('hint');
      onSnapshotUpdate(data.snapshot);
      setFeedback((prev) => ({
        ...prev,
        [questionId]: { ok: true, msg: `Hint #${data.hintIndex + 1} decrypted (${data.delta} pts).` }
      }));
    } catch {
      setFeedback((prev) => ({ ...prev, [questionId]: { ok: false, msg: 'Connection error.' } }));
    } finally {
      setSubmittingId(null);
    }
  };

  const handleOpenWildcard = async () => {
    setWcBusy(true);
    setWcMsg(null);
    try {
      const res = await fetch('/api/team/wildcard/open', { method: 'POST', headers: authHeaders });
      const data = await res.json();
      if (!res.ok) {
        setWcMsg(data.error || 'Cannot open wildcard.');
        return;
      }
      soundManager.play('card');
      onSnapshotUpdate(data.snapshot);
    } finally {
      setWcBusy(false);
    }
  };

  const handleWildcardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wcAnswer.trim() || wcBusy) return;
    setWcBusy(true);
    setWcMsg(null);
    try {
      const res = await fetch('/api/team/wildcard/answer', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ answer: wcAnswer.trim() })
      });
      const data = await res.json();
      if (!res.ok) {
        setWcMsg(data.error || 'Wildcard rejected.');
        return;
      }
      onSnapshotUpdate(data.snapshot);
      if (data.correct) {
        soundManager.play('card');
        setWcMsg(data.effectSummary || `Card drawn: ${data.drawnCard?.label}!`);
      } else {
        soundManager.play('wrong');
        setWcMsg(`Incorrect wildcard answer (${data.delta} pts).`);
      }
    } finally {
      setWcBusy(false);
    }
  };

  const handleSabotageTarget = async (targetTeamId: string) => {
    setWcBusy(true);
    try {
      const res = await fetch('/api/team/wildcard/target', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ targetTeamId })
      });
      const data = await res.json();
      if (!res.ok) {
        setWcMsg(data.error || 'Target failed.');
        return;
      }
      soundManager.play('card');
      onSnapshotUpdate(data.snapshot);
      setWcMsg(data.effectSummary);
    } finally {
      setWcBusy(false);
    }
  };

  const handleMasterCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!masterInput.trim() || masterBusy) return;
    setMasterBusy(true);
    setMasterMsg(null);
    try {
      const res = await fetch('/api/team/master-code', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ code: masterInput.trim() })
      });
      const data = await res.json();
      if (!res.ok) {
        soundManager.play('wrong');
        setMasterMsg({ ok: false, text: data.error || 'Verification failed.' });
        return;
      }
      onSnapshotUpdate(data.snapshot);
      if (data.correct) {
        soundManager.play('victory');
        if (!reduceMotion) {
          confetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
        }
        setMasterMsg({
          ok: true,
          text: `GRID RESTORED! Rank #${data.placement} (+${data.bonus} bonus pts)`
        });
      } else {
        soundManager.play('wrong');
        setMasterMsg({ ok: false, text: 'Master code mismatch. Check your collected clues and format.' });
      }
    } finally {
      setMasterBusy(false);
    }
  };

  const { event, team, phases, wildcard, masterCode } = snapshot;
  const activePhaseForVignette = phases.find((p) => p.status === 'active');
  const isTimeCritical =
    event.status === 'live' &&
    activePhaseForVignette?.endsAt != null &&
    activePhaseForVignette.endsAt - (Date.now() + serverOffsetMs) < 60_000;

  return (
    <div className="relative z-10 min-h-screen flex flex-col">
      {isTimeCritical && !reduceMotion && (
        <div className="time-warning-vignette fixed inset-0 z-40" aria-hidden="true" />
      )}
      <ScoreStrip
        snapshot={snapshot}
        connected={connected}
        serverOffsetMs={serverOffsetMs}
        muted={muted}
        onToggleMute={onToggleMute}
        reduceMotion={reduceMotion}
        onToggleReduceMotion={onToggleReduceMotion}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-5 py-5 space-y-5">
        {/* Global Status Banner */}
        {event.boardFrozen && (
          <div role="alert" className="p-3.5 border border-signal-danger bg-signal-danger/15 text-signal-danger text-sm flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>KILL SWITCH ACTIVE — Operations frozen by Mission Control.</span>
          </div>
        )}
        {!event.boardFrozen && event.status === 'not_started' && (
          <div role="status" className="p-3.5 border border-signal-secondary/40 bg-signal-secondary/10 text-signal-secondary text-sm flex items-center gap-2.5">
            <Terminal className="w-5 h-5 shrink-0" />
            <span>STANDBY — Connected to Mission Control. Waiting for organizer to start the operation.</span>
          </div>
        )}
        {!event.boardFrozen && event.status === 'paused' && (
          <div role="status" className="p-3.5 border border-signal-warn/60 bg-signal-warn/10 text-signal-warn text-sm flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>OPERATION PAUSED — All timers are held until resumed by Mission Control.</span>
          </div>
        )}

        {/* Top Info Strip: Individual Mode & Sabotage Cap */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary border-b border-ink-muted/20 pb-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-signal-secondary" strokeWidth={1.5} />
            <span>Solo analyst session · Tab protection active</span>
          </div>
          <div className="flex items-center gap-4">
            <span>
              Sabotage/Steal cap: {team.sabotageStealLoss}/{team.maxSabotageStealLoss} pts
            </span>
            <button
              type="button"
              onClick={onLeaveTeam}
              className="inline-flex items-center gap-1.5 text-ink-muted hover:text-signal-danger transition-colors"
            >
              <LogOut className="w-4 h-4" strokeWidth={1.5} />
              <span>Disconnect</span>
            </button>
          </div>
        </div>

        {/* Main Asymmetric Grid: Firewall Layers (Left) + Active Console (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Firewall Layers Stack */}
          <aside className="lg:col-span-4 space-y-3" aria-label="Security Layers">
            <h2 className="text-xs font-medium text-ink-secondary">
              Firewall layers ({team.phasesCompleted}/{team.totalPhases})
            </h2>
            <div className="space-y-2">
              {phases.map((p) => {
                const isSelected = p.id === selectedPhaseId;
                const statusColors =
                  p.status === 'completed'
                    ? 'border-signal-primary/40 text-signal-primary'
                    : p.status === 'active'
                    ? 'border-signal-secondary/60 text-signal-secondary'
                    : p.status === 'expired'
                    ? 'border-signal-danger/40 text-signal-danger'
                    : 'border-ink-muted/20 text-ink-muted opacity-70';

                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={p.status === 'locked'}
                    onClick={() => setSelectedPhaseId(p.id)}
                    className={`w-full text-left p-3 border bg-surface transition-colors flex items-center justify-between gap-2 ${statusColors} ${
                      isSelected ? 'ring-1 ring-signal-primary bg-elevated' : ''
                    } disabled:cursor-not-allowed`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs text-ink-secondary">
                        Layer 0{p.id} · {p.status}
                      </div>
                      <div className="font-display text-sm font-semibold text-ink-primary truncate">{p.title}</div>
                    </div>
                    {p.status === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-signal-primary shrink-0" strokeWidth={1.5} />
                    ) : p.status === 'active' ? (
                      <Terminal className="w-4 h-4 text-signal-secondary shrink-0" strokeWidth={1.5} />
                    ) : p.status === 'expired' ? (
                      <AlertTriangle className="w-4 h-4 text-signal-danger shrink-0" strokeWidth={1.5} />
                    ) : (
                      <Lock className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Wildcard Card Slot */}
            {wildcard.status !== 'locked' && (
              <div className="tactical-panel p-3.5 border-signal-warn/50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs uppercase tracking-wider text-signal-warn flex items-center gap-1.5">
                    <Zap className="w-4 h-4" />
                    Wildcard Transmission
                  </span>
                  <span className="text-[11px] uppercase text-ink-secondary">{wildcard.status}</span>
                </div>

                {wildcard.status === 'available' && (
                  <motion.button
                    type="button"
                    whileHover={reduceMotion ? undefined : { scale: 1.02 }}
                    onClick={handleOpenWildcard}
                    disabled={wcBusy}
                    className="w-full py-2.5 px-3 bg-signal-warn/15 border border-signal-warn text-signal-warn font-display text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:bg-signal-warn/25 transition-colors"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Open Sealed Envelope</span>
                  </motion.button>
                )}

                {wildcard.status === 'active' && wildcard.prompt && (
                  <form onSubmit={handleWildcardSubmit} className="space-y-2.5">
                    <PromptRenderer text={wildcard.prompt} />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={wcAnswer}
                        onChange={(e) => setWcAnswer(e.target.value)}
                        placeholder="Wildcard answer..."
                        className="flex-1 px-2.5 py-2 bg-void border border-signal-warn/40 text-sm text-ink-primary rounded-sm"
                      />
                      <button
                        type="submit"
                        disabled={wcBusy}
                        className="px-3 py-2 bg-signal-warn text-void font-display font-bold text-xs uppercase rounded-sm"
                      >
                        Send
                      </button>
                    </div>
                  </form>
                )}

                {wildcard.drawnCard && (
                  <motion.div
                    initial={reduceMotion ? false : { rotateY: 90, opacity: 0 }}
                    animate={{ rotateY: 0, opacity: 1 }}
                    transition={{ duration: 0.35 }}
                    className="p-3 bg-void border border-signal-primary/50 space-y-2"
                  >
                    <div className="font-display text-sm font-bold text-signal-primary uppercase">
                      CARD: {wildcard.drawnCard.label}
                    </div>
                    {wildcard.effectSummary && <p className="text-xs text-ink-secondary">{wildcard.effectSummary}</p>}
                    {!wildcard.cardResolved && wildcard.opponents.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <p className="text-xs text-signal-warn">Select team to sabotage (-{wildcard.drawnCard.value} pts):</p>
                        <div className="max-h-36 overflow-y-auto space-y-1">
                          {wildcard.opponents.map((opp) => (
                            <button
                              key={opp.id}
                              type="button"
                              disabled={wcBusy}
                              onClick={() => handleSabotageTarget(opp.id)}
                              className="w-full text-left px-2.5 py-1.5 text-xs bg-surface hover:bg-signal-danger/20 border border-signal-danger/40 flex justify-between items-center"
                            >
                              <span>{opp.name}</span>
                              <span className="text-ink-muted">{opp.score} pts</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </motion.div>
                )}

                {wcMsg && <p className="text-xs text-signal-secondary">{wcMsg}</p>}
              </div>
            )}

            {/* Clue Vault & Master Code */}
            <div className="tactical-panel p-3.5 space-y-3">
              <div className="flex items-center gap-1.5 font-display text-xs uppercase tracking-wider text-signal-secondary">
                <KeyRound className="w-4 h-4" />
                <span>Clue Vault</span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {phases.map((p) => (
                  <motion.div
                    key={p.id}
                    initial={p.clue && !reduceMotion ? { scale: 0.85, opacity: 0 } : false}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.3 }}
                    className={`p-1.5 text-center border ${
                      p.clue
                        ? 'border-signal-primary/70 bg-signal-primary/15 text-signal-primary'
                        : 'border-ink-muted/30 bg-void text-ink-muted'
                    }`}
                    title={p.clue ? p.clue.label : `Layer ${p.id} locked`}
                  >
                    <div className="text-[10px]">L{p.id}</div>
                    <div className="font-display text-xs font-bold truncate">{p.clue ? p.clue.value : '?'}</div>
                  </motion.div>
                ))}
              </div>

              {masterCode.submitted ? (
                <div className="p-3 bg-signal-primary/15 border border-signal-primary text-signal-primary text-xs space-y-1">
                  <div className="font-display font-bold uppercase">GRID RESTORED — RANK #{masterCode.placement}</div>
                  <div>Final Placement Bonus: +{masterCode.bonusAwarded} pts</div>
                </div>
              ) : masterCode.unlocked ? (
                <form onSubmit={handleMasterCodeSubmit} className="space-y-2">
                  <label htmlFor="master-code-input" className="block text-xs text-signal-primary">
                    All layers cleared! Enter assembled Master Code:
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="master-code-input"
                      type="text"
                      value={masterInput}
                      onChange={(e) => setMasterInput(e.target.value)}
                      placeholder="e.g. A-443-..."
                      className="flex-1 px-2.5 py-2 bg-void border border-signal-primary/50 text-xs sm:text-sm text-ink-primary uppercase rounded-sm"
                    />
                    <button
                      type="submit"
                      disabled={masterBusy}
                      className="px-3 py-2 bg-signal-primary text-void font-display font-bold text-xs uppercase rounded-sm"
                    >
                      Unlock
                    </button>
                  </div>
                  {masterMsg && (
                    <p className={`text-xs ${masterMsg.ok ? 'text-signal-primary' : 'text-signal-danger'}`}>
                      {masterMsg.text}
                    </p>
                  )}
                </form>
              ) : (
                <p className="text-[11px] text-ink-muted">
                  Clear all {team.totalPhases} layers to unlock the Master Code terminal.
                </p>
              )}
            </div>
          </aside>

          {/* Active Phase Console */}
          <section className="lg:col-span-8 space-y-4" aria-live="polite">
            {selectedPhase && selectedPhase.status !== 'locked' ? (
              <div className="tactical-panel tactical-panel-active p-4 sm:p-6 space-y-5">
                <div className="border-b border-signal-secondary/20 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs uppercase tracking-[0.2em] text-signal-secondary">
                      Layer 0{selectedPhase.id} // {selectedPhase.subtitle}
                    </span>
                    <span
                      className={`text-xs px-2 py-0.5 border rounded-sm uppercase ${
                        selectedPhase.status === 'completed'
                          ? 'border-signal-primary/50 text-signal-primary'
                          : selectedPhase.status === 'expired'
                          ? 'border-signal-danger/50 text-signal-danger'
                          : 'border-signal-secondary/50 text-signal-secondary'
                      }`}
                    >
                      {selectedPhase.status}
                    </span>
                  </div>
                  <h2 className="font-display text-xl sm:text-2xl font-bold uppercase text-ink-primary mt-1">
                    {selectedPhase.title}
                  </h2>
                  {selectedPhase.context && (
                    <p className="text-xs sm:text-sm text-ink-secondary mt-2">
                      <TypedText text={selectedPhase.context} reduceMotion={reduceMotion} />
                    </p>
                  )}
                </div>

                {selectedPhase.clue && (
                  <div className="p-3 border border-signal-primary/50 bg-signal-primary/10 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] uppercase tracking-wider text-signal-primary">Clue Acquired</div>
                      <div className="text-xs text-ink-secondary">{selectedPhase.clue.label}</div>
                    </div>
                    <div className="font-display text-lg font-bold text-signal-primary">{selectedPhase.clue.value}</div>
                  </div>
                )}

                {selectedPhase.mode === 'investigation' && selectedPhase.investigation ? (
                  <InvestigationWorkspace
                    phaseId={selectedPhase.id}
                    investigation={selectedPhase.investigation}
                    canAct={
                      selectedPhase.status === 'active' &&
                      event.status === 'live' &&
                      !event.boardFrozen &&
                      !team.tabLocked
                    }
                    token={token}
                    onSnapshotUpdate={onSnapshotUpdate}
                  />
                ) : (
                  <div className="space-y-5">
                  {selectedPhase.questions?.map((q, qIdx) => {
                    const isShaking = shakeQuestionId === q.id;
                    const fb = feedback[q.id];
                    const cooldownSec =
                      q.cooldownUntil && q.cooldownUntil > nowMs
                        ? Math.max(0, Math.ceil((q.cooldownUntil - nowMs) / 1000))
                        : 0;
                    const isCoolingDown = cooldownSec > 0;
                    const canAct =
                      selectedPhase.status === 'active' &&
                      event.status === 'live' &&
                      !event.boardFrozen &&
                      !team.tabLocked &&
                      !isCoolingDown;

                    return (
                      <div
                        key={q.id}
                        className={`p-4 border bg-void/70 rounded-sm space-y-3 ${
                          q.solved ? 'border-signal-primary/40' : 'border-signal-secondary/20'
                        } ${isShaking ? 'animate-glitch-shake border-signal-danger' : ''}`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-signal-secondary uppercase tracking-wider">
                            Challenge 0{qIdx + 1} ({q.type})
                          </span>
                          {q.solved ? (
                            <span className="text-signal-primary inline-flex items-center gap-1 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" /> SOLVED
                            </span>
                          ) : (
                            <span className="text-ink-muted">
                              Wrong: {q.wrongCount} | Hints: {q.hintsUsed}/{q.totalHints}
                            </span>
                          )}
                        </div>

                        <PromptRenderer text={q.prompt} />

                        {/* Revealed Hints */}
                        <AnimatePresence>
                          {q.revealedHints.length > 0 && (
                            <motion.div
                              initial={reduceMotion ? false : { opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              className="space-y-1.5 pt-1"
                            >
                              {q.revealedHints.map((h, i) => (
                                <div key={i} className="p-2 text-xs bg-signal-warn/10 border border-signal-warn/30 text-signal-warn">
                                  HINT {i + 1}: {h}
                                </div>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>

                        {!q.solved && (
                          <form onSubmit={(e) => handleAnswerSubmit(selectedPhase.id, q, e)} className="space-y-2.5 pt-1">
                            {q.type === 'choice' && q.options ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {q.options.map((opt) => (
                                  <label
                                    key={opt.id}
                                    className={`p-2.5 border text-xs sm:text-sm cursor-pointer rounded-sm flex items-center gap-2 ${
                                      answers[q.id] === opt.id
                                        ? 'border-signal-primary bg-signal-primary/10 text-ink-primary'
                                        : 'border-signal-secondary/25 bg-surface text-ink-secondary'
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name={`q-${q.id}`}
                                      value={opt.id}
                                      checked={answers[q.id] === opt.id}
                                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                      disabled={!canAct}
                                    />
                                    <span>{opt.label}</span>
                                  </label>
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  type={q.type === 'number' ? 'text' : 'text'}
                                  inputMode={q.type === 'number' ? 'decimal' : 'text'}
                                  value={answers[q.id] ?? ''}
                                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                  disabled={!canAct}
                                  placeholder={q.type === 'number' ? 'Numeric answer' : 'Answer'}
                                  aria-label={`Answer for challenge ${qIdx + 1}`}
                                  className="flex-1 px-3 py-2 bg-surface border border-ink-muted/30 focus:border-signal-primary text-sm text-ink-primary"
                                />
                                <button
                                  type="submit"
                                  disabled={!canAct || submittingId === q.id}
                                  className="btn-chamfer px-4 py-2 bg-signal-primary text-void font-display font-semibold text-xs uppercase tracking-wider hover:brightness-110 disabled:opacity-40 inline-flex items-center justify-center gap-2"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  <span>Submit</span>
                                </button>
                              </div>
                            )}

                            {q.type === 'choice' && (
                              <button
                                type="submit"
                                disabled={!canAct || !answers[q.id] || submittingId === q.id}
                                className="px-4 py-2 bg-signal-primary text-void font-display font-bold text-xs uppercase tracking-wider disabled:opacity-40 rounded-sm"
                              >
                                Submit Choice
                              </button>
                            )}

                            {/* Hint Request with explicit penalty warning */}
                            {q.hintsUsed < q.totalHints && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                {hintConfirmId === q.id ? (
                                  <div className="flex items-center gap-2 text-xs text-signal-warn bg-signal-warn/10 border border-signal-warn/40 px-2.5 py-1.5 rounded-sm">
                                    <span>Reveal hint for -{snapshot.scoring.hintPenalty} pts?</span>
                                    <button
                                      type="button"
                                      onClick={() => handleRequestHint(selectedPhase.id, q.id)}
                                      className="px-2 py-0.5 bg-signal-warn text-void font-bold uppercase rounded-sm"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setHintConfirmId(null)}
                                      className="text-ink-secondary hover:text-ink-primary"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={!canAct || submittingId === q.id}
                                    onClick={() => setHintConfirmId(q.id)}
                                    className="inline-flex items-center gap-1.5 text-xs text-signal-warn hover:underline disabled:opacity-40"
                                  >
                                    <HelpCircle className="w-3.5 h-3.5" />
                                    <span>Request Hint (-{snapshot.scoring.hintPenalty} pts)</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </form>
                        )}

                        {isCoolingDown ? (
                          <div role="status" className="text-xs px-2.5 py-1.5 border border-signal-danger/50 bg-signal-danger/10 text-signal-danger">
                            Incorrect Answer ({snapshot.scoring.wrong} pts) — Cooldown: {cooldownSec}s
                          </div>
                        ) : fb?.msg ? (
                          <div
                            role="status"
                            className={`text-xs px-2.5 py-1.5 border ${
                              fb.ok
                                ? 'border-signal-primary/40 bg-signal-primary/10 text-signal-primary'
                                : 'border-signal-danger/40 bg-signal-danger/10 text-signal-danger'
                            }`}
                          >
                            {fb.msg}
                          </div>
                        ) : q.wrongCount > 0 && !q.solved ? (
                          <div className="text-xs text-signal-secondary">You can try again.</div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                )}
              </div>
            ) : (
              <div className="tactical-panel p-8 text-center text-ink-secondary space-y-2">
                <Shield className="w-8 h-8 text-signal-secondary mx-auto opacity-70" />
                <p className="font-display text-sm uppercase tracking-wider">Layer Locked</p>
                <p className="text-xs text-ink-muted">
                  Complete the active layer or wait for Mission Control to start the operation.
                </p>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* TAB SWITCH PROTECTION LOCK OVERLAY */}
      {team.tabLocked && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tab-lock-title"
          className="fixed inset-0 z-50 bg-void/95 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="tactical-panel p-6 max-w-md w-full border-signal-danger space-y-4">
            <div className="flex items-center gap-2 text-signal-danger font-display text-sm uppercase tracking-widest">
              <AlertTriangle className="w-5 h-5" />
              <span id="tab-lock-title">OPERATION INTERRUPTED</span>
            </div>
            <p className="text-sm text-ink-primary font-sans">
              Leaving the game environment has been detected.
            </p>
            <p className="text-xs text-ink-secondary font-sans">
              Your session has been temporarily locked. Contact the event administrator to obtain authorization.
            </p>
            <div className="p-3 bg-surface border border-signal-danger/30 text-xs space-y-1 text-ink-secondary">
              <div>
                Violation Number: <span className="text-signal-danger font-bold">#{team.tabViolations}</span>
              </div>
              <div>
                Timestamp:{' '}
                <span className="text-ink-primary">
                  {team.lastViolationAt ? new Date(team.lastViolationAt).toLocaleTimeString() : 'Recorded'}
                </span>
              </div>
              <div className="text-[11px] text-ink-muted pt-1">
                Note: Browser-based focus/visibility monitoring is active; your server timer continues running.
              </div>
            </div>

            <form onSubmit={handleTabUnlock} className="space-y-3">
              <div>
                <label htmlFor="tab-auth-code" className="block text-xs uppercase tracking-wider text-ink-secondary mb-1">
                  Administrator Authorization Code
                </label>
                <input
                  id="tab-auth-code"
                  type="text"
                  required
                  value={authCodeInput}
                  onChange={(e) => setAuthCodeInput(e.target.value.toUpperCase())}
                  placeholder="Enter one-time code..."
                  className="w-full px-3 py-2.5 bg-void border border-signal-secondary/40 text-sm text-ink-primary uppercase tracking-widest"
                />
              </div>
              {authCodeError && (
                <div role="alert" className="text-xs text-signal-danger">
                  {authCodeError}
                </div>
              )}
              <button
                type="submit"
                disabled={authCodeBusy}
                className="btn-chamfer w-full py-2.5 bg-signal-primary text-void font-display font-bold text-xs uppercase tracking-widest"
              >
                {authCodeBusy ? 'VERIFYING...' : 'SUBMIT AUTHORIZATION'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
