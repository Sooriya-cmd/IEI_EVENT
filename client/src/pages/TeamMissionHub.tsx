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
  Sparkles
} from 'lucide-react';
import { PromptRenderer } from '../components/CodeBlock';
import { CodeCompilerPanel } from '../components/CodeCompilerPanel';
import { SqlCompilerPanel } from '../components/SqlCompilerPanel';
import { HolographicPopup, HolographicReveal } from '../components/HolographicPopup';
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

const PHASE_ACCENTS: Record<number, { border: string; text: string; badge: string; glow: string }> = {
  1: {
    border: 'border-signal-secondary/60',
    text: 'text-signal-secondary',
    badge: 'border-signal-secondary/50 bg-signal-secondary/15 text-signal-secondary',
    glow: 'glow-cyan'
  },
  2: {
    border: 'border-signal-teal/60',
    text: 'text-signal-teal',
    badge: 'border-signal-teal/50 bg-signal-teal/15 text-signal-teal',
    glow: 'glow-cyan'
  },
  3: {
    border: 'border-signal-violet/60',
    text: 'text-signal-violet',
    badge: 'border-signal-violet/50 bg-signal-violet/15 text-signal-violet',
    glow: 'glow-violet'
  },
  4: {
    border: 'border-signal-warn/60',
    text: 'text-signal-warn',
    badge: 'border-signal-warn/50 bg-signal-warn/15 text-signal-warn',
    glow: 'glow-amber'
  },
  5: {
    border: 'border-signal-primary/60',
    text: 'text-signal-primary',
    badge: 'border-signal-primary/50 bg-signal-primary/15 text-signal-primary',
    glow: 'glow-green'
  }
};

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
  const [justSolvedId, setJustSolvedId] = useState<string | null>(null);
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

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };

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

  const selectedPhase: SafePhase | undefined =
    snapshot.phases.find((p) => p.id === selectedPhaseId) ?? snapshot.phases[0];
  const activeAccent = PHASE_ACCENTS[selectedPhase?.id ?? 1] ?? PHASE_ACCENTS[1];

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
        setJustSolvedId(question.id);
        setTimeout(() => setJustSolvedId(null), 900);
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
        if (data.cooldownRemainingSec > 0) {
          // Live server-synced cooldown banner (q.cooldownUntil > nowMs) will render and auto-clear at 0
          setFeedback((prev) => {
            const next = { ...prev };
            delete next[question.id];
            return next;
          });
        } else {
          setFeedback((prev) => ({
            ...prev,
            [question.id]: {
              ok: false,
              msg: 'Incorrect answer. Try again.'
            }
          }));
        }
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
        serverOffsetMs={serverOffsetMs}
        reduceMotion={reduceMotion}
        onLeaveTeam={onLeaveTeam}
      />

      <main className="flex-1 w-[94%] max-w-[1680px] mx-auto px-2 sm:px-4 py-6 space-y-6">
        {/* Global Status Banners with Holographic Materialization */}
        <AnimatePresence>
          {event.boardFrozen && (
            <HolographicPopup
              key="banner-frozen"
              variant="quest"
              reduceMotion={reduceMotion}
              role="alert"
              className="p-4 border border-signal-danger bg-signal-danger/15 text-[#f1f5f9] text-sm sm:text-base flex items-center gap-3 glow-danger"
            >
              <AlertTriangle className="w-5 h-5 text-signal-danger shrink-0" />
              <span>KILL SWITCH ACTIVE — Operations frozen by Mission Control.</span>
            </HolographicPopup>
          )}
          {!event.boardFrozen && event.status === 'not_started' && (
            <HolographicPopup
              key="banner-standby"
              variant="quest"
              reduceMotion={reduceMotion}
              role="status"
              className="p-4 border border-signal-secondary/45 bg-signal-secondary/10 text-[#f1f5f9] text-sm sm:text-base flex items-center gap-3 glow-cyan"
            >
              <Terminal className="w-5 h-5 text-signal-secondary shrink-0" />
              <span>STANDBY — Connected to Mission Control. Waiting for organizer to start the operation.</span>
            </HolographicPopup>
          )}
          {!event.boardFrozen && event.status === 'paused' && (
            <HolographicPopup
              key="banner-paused"
              variant="quest"
              reduceMotion={reduceMotion}
              role="status"
              className="p-4 border border-signal-warn/60 bg-signal-warn/15 text-[#f1f5f9] text-sm sm:text-base flex items-center gap-3 glow-amber"
            >
              <AlertTriangle className="w-5 h-5 text-signal-warn shrink-0" />
              <span>OPERATION PAUSED — All timers are held until resumed by Mission Control.</span>
            </HolographicPopup>
          )}
        </AnimatePresence>

        {/* Main Expanded Grid: Left Sidebar (~26-29%) + Main Challenge Console (~71-74%) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 xl:gap-7 items-start">
          {/* Firewall Layers Stack */}
          <aside className="lg:col-span-4 xl:col-span-3 space-y-4" aria-label="Security Layers">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xs sm:text-sm uppercase tracking-widest text-signal-secondary">
                Firewall Layers
              </h2>
              <span className="px-2 py-0.5 text-xs font-mono border border-signal-secondary/35 bg-surface text-ink-primary">
                {team.phasesCompleted}/{team.totalPhases}
              </span>
            </div>

            <div className="space-y-2.5">
              {phases.map((p) => {
                const isSelected = p.id === selectedPhaseId;
                const phaseAccent = PHASE_ACCENTS[p.id] ?? PHASE_ACCENTS[1];
                const isCompleted = p.status === 'completed';
                const isActive = p.status === 'active';
                const isExpired = p.status === 'expired';
                const isLocked = p.status === 'locked';

                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={isLocked}
                    onClick={() => setSelectedPhaseId(p.id)}
                    className={`w-full text-left p-3.5 border transition-colors duration-200 flex items-center justify-between gap-3 ${
                      isCompleted
                        ? 'border-signal-primary/50 bg-signal-primary/10 hover:bg-signal-primary/15'
                        : isActive
                        ? `${phaseAccent.border} bg-elevated/95 ${phaseAccent.glow}`
                        : isExpired
                        ? 'border-signal-danger/50 bg-signal-danger/10'
                        : 'border-ink-muted/25 bg-surface/65 hover:border-ink-muted/40'
                    } ${isSelected ? 'ring-1 ring-signal-secondary shadow-[0_0_20px_rgba(0,229,255,0.18)]' : ''} disabled:cursor-not-allowed`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[13px] font-mono ${
                            isCompleted
                              ? 'text-signal-primary'
                              : isActive
                              ? phaseAccent.text
                              : isExpired
                              ? 'text-signal-danger'
                              : 'text-ink-muted'
                          }`}
                        >
                          Layer 0{p.id}
                        </span>
                        <span
                          className={`text-[11px] uppercase tracking-wider px-1.5 py-0.5 border font-semibold ${
                            isCompleted
                              ? 'border-signal-primary/50 bg-signal-primary/15 text-signal-primary'
                              : isActive
                              ? phaseAccent.badge
                              : isExpired
                              ? 'border-signal-danger/50 bg-signal-danger/15 text-signal-danger'
                              : 'border-ink-muted/30 bg-void/60 text-ink-muted'
                          }`}
                        >
                          {isCompleted ? 'CLEARED' : isActive ? 'ACTIVE' : isExpired ? 'EXPIRED' : 'LOCKED'}
                        </span>
                      </div>
                      <div
                        className={`font-display text-base sm:text-[17px] font-semibold truncate ${
                          isLocked ? 'text-ink-secondary' : 'text-[#f1f5f9]'
                        }`}
                      >
                        {p.title}
                      </div>
                    </div>

                    {isCompleted ? (
                      <CheckCircle2 className="w-5 h-5 text-signal-primary shrink-0" strokeWidth={1.75} />
                    ) : isActive ? (
                      <Terminal className={`w-5 h-5 ${phaseAccent.text} shrink-0`} strokeWidth={1.75} />
                    ) : isExpired ? (
                      <AlertTriangle className="w-5 h-5 text-signal-danger shrink-0" strokeWidth={1.75} />
                    ) : (
                      <Lock className="w-5 h-5 text-ink-muted shrink-0" strokeWidth={1.75} />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Wildcard Card Slot (Holographic Quest Popup) */}
            <AnimatePresence>
              {wildcard.status !== 'locked' && (
                <HolographicPopup
                  key="wildcard-popup"
                  variant="quest"
                  reduceMotion={reduceMotion}
                  className="tactical-panel p-4 border-signal-warn/55 glow-amber space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-xs sm:text-sm uppercase tracking-wider text-signal-warn flex items-center gap-1.5">
                      <Zap className="w-4 h-4" />
                      Wildcard Transmission
                    </span>
                    <span className="text-xs uppercase px-2 py-0.5 border border-signal-warn/40 bg-signal-warn/10 text-signal-warn">
                      {wildcard.status}
                    </span>
                  </div>

                  {wildcard.status === 'available' && (
                    <motion.button
                      type="button"
                      whileHover={reduceMotion ? undefined : { scale: 1.02 }}
                      whileTap={reduceMotion ? undefined : { scale: 0.98 }}
                      onClick={handleOpenWildcard}
                      disabled={wcBusy}
                      className="w-full py-2.5 px-3 bg-signal-warn/15 border border-signal-warn text-signal-warn font-display text-xs sm:text-sm uppercase tracking-wider flex items-center justify-center gap-2 hover:bg-signal-warn/25 transition-colors"
                    >
                      <Mail className="w-4 h-4" />
                      <span>Open Sealed Envelope</span>
                    </motion.button>
                  )}

                  {wildcard.status === 'active' && wildcard.prompt && (
                    <form onSubmit={handleWildcardSubmit} className="space-y-3">
                      <PromptRenderer text={wildcard.prompt} />
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={wcAnswer}
                          onChange={(e) => setWcAnswer(e.target.value)}
                          placeholder="Wildcard answer..."
                          className="flex-1 px-3 py-2 bg-void border border-signal-warn/45 text-[15px] text-[#f1f5f9]"
                        />
                        <button
                          type="submit"
                          disabled={wcBusy}
                          className="px-3.5 py-2 bg-signal-warn text-void font-display font-bold text-xs uppercase"
                        >
                          Send
                        </button>
                      </div>
                    </form>
                  )}

                  <AnimatePresence>
                    {wildcard.drawnCard && (
                      <HolographicPopup
                        key={`wc-card-${wildcard.drawnCard.label}`}
                        variant="results"
                        reduceMotion={reduceMotion}
                        className="p-3 bg-void border border-signal-primary/50 space-y-2"
                      >
                        <HolographicReveal step={0} reduceMotion={reduceMotion}>
                          <div className="font-display text-sm font-bold text-signal-primary uppercase">
                            CARD: {wildcard.drawnCard.label}
                          </div>
                        </HolographicReveal>
                        {wildcard.effectSummary && (
                          <HolographicReveal step={1} reduceMotion={reduceMotion}>
                            <p className="text-[13px] sm:text-sm text-ink-secondary">{wildcard.effectSummary}</p>
                          </HolographicReveal>
                        )}
                        {!wildcard.cardResolved && wildcard.opponents.length > 0 && (
                          <HolographicReveal step={2} reduceMotion={reduceMotion}>
                            <div className="space-y-1.5 pt-1">
                              <p className="text-xs sm:text-sm text-signal-warn">
                                Select team to sabotage (-{wildcard.drawnCard.value} pts):
                              </p>
                              <div className="max-h-40 overflow-y-auto space-y-1.5">
                                {wildcard.opponents.map((opp) => (
                                  <button
                                    key={opp.id}
                                    type="button"
                                    disabled={wcBusy}
                                    onClick={() => handleSabotageTarget(opp.id)}
                                    className="w-full text-left px-3 py-2 text-xs sm:text-sm bg-surface hover:bg-signal-danger/20 border border-signal-danger/40 text-[#f1f5f9] flex justify-between items-center transition-colors"
                                  >
                                    <span>{opp.name}</span>
                                    <span className="text-ink-secondary">{opp.score} pts</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          </HolographicReveal>
                        )}
                      </HolographicPopup>
                    )}
                  </AnimatePresence>

                  {wcMsg && <p className="text-xs sm:text-sm text-signal-secondary">{wcMsg}</p>}
                </HolographicPopup>
              )}
            </AnimatePresence>

            {/* Clue Vault & Master Code */}
            <div className="tactical-panel p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-display text-xs sm:text-sm uppercase tracking-wider text-signal-secondary">
                  <KeyRound className="w-4 h-4" />
                  <span>Clue Vault</span>
                </div>
                <span className="text-xs text-ink-muted">Master Key</span>
              </div>

              <div className="grid grid-cols-5 gap-2">
                {phases.map((p) => (
                  <div
                    key={p.id}
                    className={`p-2 text-center border transition-colors ${
                      p.clue
                        ? 'border-signal-primary/70 bg-signal-primary/15 text-signal-primary glow-green'
                        : 'border-ink-muted/30 bg-void text-ink-muted'
                    }`}
                    title={p.clue ? p.clue.label : `Layer ${p.id} locked`}
                  >
                    <div className="text-[11px] font-mono">L{p.id}</div>
                    <div className="font-display text-xs sm:text-sm font-bold truncate">
                      {p.clue ? p.clue.value : '?'}
                    </div>
                  </div>
                ))}
              </div>

              {masterCode.submitted ? (
                <HolographicPopup
                  key="grid-restored-popup"
                  variant="results"
                  reduceMotion={reduceMotion}
                  className="p-3.5 bg-signal-primary/15 border border-signal-primary text-signal-primary text-xs sm:text-sm space-y-1 glow-green"
                >
                  <HolographicReveal step={0} reduceMotion={reduceMotion}>
                    <div className="font-display font-bold uppercase">
                      GRID RESTORED — RANK #{masterCode.placement}
                    </div>
                  </HolographicReveal>
                  <HolographicReveal step={1} reduceMotion={reduceMotion}>
                    <div className="text-[#f1f5f9]">Final Placement Bonus: +{masterCode.bonusAwarded} pts</div>
                  </HolographicReveal>
                </HolographicPopup>
              ) : masterCode.unlocked ? (
                <form onSubmit={handleMasterCodeSubmit} className="space-y-2.5">
                  <label htmlFor="master-code-input" className="block text-xs sm:text-sm text-signal-primary">
                    All layers cleared! Enter assembled Master Code:
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="master-code-input"
                      type="text"
                      value={masterInput}
                      onChange={(e) => setMasterInput(e.target.value)}
                      placeholder="e.g. A-443-..."
                      className="flex-1 px-3 py-2 bg-void border border-signal-primary/50 text-sm text-[#f1f5f9] uppercase"
                    />
                    <button
                      type="submit"
                      disabled={masterBusy}
                      className="px-3.5 py-2 bg-signal-primary text-void font-display font-bold text-xs uppercase"
                    >
                      Unlock
                    </button>
                  </div>
                  <AnimatePresence>
                    {masterMsg && (
                      <HolographicPopup
                        key={`master-msg-${masterMsg.text}`}
                        variant={masterMsg.ok ? 'results' : 'confirm'}
                        reduceMotion={reduceMotion}
                        className={`p-2.5 border text-xs sm:text-sm ${
                          masterMsg.ok
                            ? 'border-signal-primary/50 bg-signal-primary/15 text-signal-primary'
                            : 'border-signal-danger/50 bg-signal-danger/15 text-[#fecdd3]'
                        }`}
                      >
                        {masterMsg.text}
                      </HolographicPopup>
                    )}
                  </AnimatePresence>
                </form>
              ) : (
                <p className="text-[13px] text-ink-secondary">
                  Clear all {team.totalPhases} layers to unlock the Master Code terminal.
                </p>
              )}
            </div>
          </aside>

          {/* Active Phase Console (permanent container — static) */}
          <section className="lg:col-span-8 xl:col-span-9 space-y-5" aria-live="polite">
            {selectedPhase && selectedPhase.status !== 'locked' ? (
              <div className="tactical-panel tactical-panel-active p-5 sm:p-7 space-y-6">
                  {/* Phase Header */}
                  <div className="border-b border-signal-secondary/25 pb-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={`text-xs sm:text-sm font-mono uppercase tracking-[0.2em] ${activeAccent.text}`}>
                        Layer 0{selectedPhase.id} // {selectedPhase.subtitle}
                      </span>
                      <span
                        className={`text-xs sm:text-sm px-2.5 py-0.5 border uppercase font-semibold ${
                          selectedPhase.status === 'completed'
                            ? 'border-signal-primary/60 bg-signal-primary/15 text-signal-primary'
                            : selectedPhase.status === 'expired'
                            ? 'border-signal-danger/60 bg-signal-danger/15 text-signal-danger'
                            : activeAccent.badge
                        }`}
                      >
                        {selectedPhase.status}
                      </span>
                    </div>
                    <h2 className="font-display text-2xl sm:text-[28px] lg:text-[32px] leading-tight font-bold uppercase text-[#f1f5f9] mt-2">
                      {selectedPhase.title}
                    </h2>
                    {selectedPhase.context && (
                      <p className="text-base sm:text-[17px] leading-relaxed text-ink-secondary mt-2.5">
                        <TypedText text={selectedPhase.context} reduceMotion={reduceMotion} />
                      </p>
                    )}
                  </div>

                  {/* Clue Acquired Notification Popup */}
                  <AnimatePresence>
                    {selectedPhase.clue && (
                      <HolographicPopup
                        key={`clue-acq-${selectedPhase.id}`}
                        variant="clue"
                        reduceMotion={reduceMotion}
                        className="p-4 border border-signal-primary/60 bg-signal-primary/10 glow-green flex items-center justify-between gap-4"
                      >
                        <HolographicReveal step={0} reduceMotion={reduceMotion}>
                          <div className="text-xs uppercase tracking-wider text-signal-primary font-semibold flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Clue Acquired</span>
                          </div>
                          <div className="text-sm sm:text-base text-[#f1f5f9] mt-0.5">{selectedPhase.clue.label}</div>
                        </HolographicReveal>
                        <HolographicReveal step={1} reduceMotion={reduceMotion}>
                          <div className="font-display text-xl sm:text-2xl font-bold text-signal-primary shrink-0">
                            {selectedPhase.clue.value}
                          </div>
                        </HolographicReveal>
                      </HolographicPopup>
                    )}
                  </AnimatePresence>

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
                      {(selectedPhase.id === 3 || selectedPhase.title.toLowerCase().includes('sql')) && (
                        <SqlCompilerPanel
                          teamId={team.id}
                          token={token}
                          canAct={
                            selectedPhase.status === 'active' &&
                            event.status === 'live' &&
                            !event.boardFrozen &&
                            !team.tabLocked
                          }
                        />
                      )}

                      {(selectedPhase.id === 4 || selectedPhase.title.toLowerCase().includes('programming')) && (
                        <CodeCompilerPanel
                          teamId={team.id}
                          token={token}
                          canAct={
                            selectedPhase.status === 'active' &&
                            event.status === 'live' &&
                            !event.boardFrozen &&
                            !team.tabLocked
                          }
                        />
                      )}

                      {selectedPhase.questions?.map((q, qIdx) => {
                        const isShaking = shakeQuestionId === q.id;
                        const isJustSolved = justSolvedId === q.id;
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
                            className={`p-5 sm:p-6 border bg-void/85 space-y-4 transition-colors duration-200 ${
                              q.solved
                                ? 'border-signal-primary/55 bg-signal-primary/[0.04] glow-green'
                                : isShaking
                                ? 'animate-glitch-shake border-signal-danger glow-danger'
                                : isJustSolved
                                ? 'border-signal-primary glow-green'
                                : 'border-signal-secondary/30 hover:border-signal-secondary/65 hover:shadow-[0_0_24px_rgba(0,229,255,0.1)]'
                            }`}
                          >
                            {/* Challenge Card Header */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-ink-muted/20">
                              <div className="flex items-center gap-2.5">
                                <span className={`font-display text-[15px] sm:text-[17px] font-semibold uppercase tracking-wider ${activeAccent.text}`}>
                                  Challenge 0{qIdx + 1}
                                </span>
                                <span className="px-2 py-0.5 text-xs font-mono uppercase border border-signal-secondary/35 bg-surface text-signal-secondary">
                                  {q.type}
                                </span>
                              </div>
                              {q.solved ? (
                                <span className="text-signal-primary inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-2.5 py-0.5 border border-signal-primary/50 bg-signal-primary/15">
                                  <CheckCircle2 className="w-4 h-4" /> SOLVED
                                </span>
                              ) : (
                                <div className="flex items-center gap-2.5 text-[13px] sm:text-sm text-ink-secondary">
                                  <span className="px-2 py-0.5 border border-ink-muted/25 bg-surface">
                                    Wrong: <strong className="text-[#f1f5f9]">{q.wrongCount}</strong>
                                  </span>
                                  <span className="px-2 py-0.5 border border-ink-muted/25 bg-surface">
                                    Hints: <strong className="text-[#f1f5f9]">{q.hintsUsed}/{q.totalHints}</strong>
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* Question Prompt - crisp off-white & readable */}
                            <div className="text-[#f1f5f9]">
                              <PromptRenderer text={q.prompt} />
                            </div>

                            {/* Revealed Hints (Holographic Clue Popup) */}
                            <AnimatePresence>
                              {q.revealedHints.length > 0 && (
                                <HolographicPopup
                                  key={`hints-${q.id}-${q.revealedHints.length}`}
                                  variant="clue"
                                  reduceMotion={reduceMotion}
                                  className="space-y-2 pt-1"
                                >
                                  {q.revealedHints.map((h, i) => (
                                    <div
                                      key={i}
                                      className="p-3 text-sm sm:text-[15px] bg-signal-warn/10 border border-signal-warn/40 text-[#fde68a]"
                                    >
                                      <strong className="text-signal-warn uppercase font-mono mr-2">HINT {i + 1}:</strong>
                                      {h}
                                    </div>
                                  ))}
                                </HolographicPopup>
                              )}
                            </AnimatePresence>

                            {!q.solved && (
                              <form onSubmit={(e) => handleAnswerSubmit(selectedPhase.id, q, e)} className="space-y-3 pt-1">
                                {q.type === 'choice' && q.options ? (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    {q.options.map((opt) => (
                                      <label
                                        key={opt.id}
                                        className={`p-3 border text-sm sm:text-[15px] cursor-pointer flex items-center gap-2.5 transition-colors ${
                                          answers[q.id] === opt.id
                                            ? 'border-signal-primary bg-signal-primary/15 text-[#f1f5f9] glow-green'
                                            : 'border-signal-secondary/30 bg-surface text-ink-secondary hover:border-signal-secondary/60 hover:text-[#f1f5f9]'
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
                                  <div className="flex flex-col sm:flex-row gap-2.5">
                                    <input
                                      type="text"
                                      inputMode={q.type === 'number' ? 'decimal' : 'text'}
                                      value={answers[q.id] ?? ''}
                                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                                      disabled={!canAct}
                                      placeholder={q.type === 'number' ? 'Enter numeric answer...' : 'Enter answer...'}
                                      aria-label={`Answer for challenge ${qIdx + 1}`}
                                      className="flex-1 px-3.5 py-2.5 bg-surface border border-ink-muted/35 focus:border-signal-primary text-[15px] sm:text-base text-[#f1f5f9]"
                                    />
                                    <motion.button
                                      type="submit"
                                      whileHover={!canAct || reduceMotion ? undefined : { scale: 1.02 }}
                                      whileTap={!canAct || reduceMotion ? undefined : { scale: 0.98 }}
                                      disabled={!canAct || submittingId === q.id}
                                      className="btn-chamfer px-5 py-2.5 bg-signal-primary text-void font-display font-bold text-xs sm:text-sm uppercase tracking-wider hover:brightness-110 disabled:opacity-40 inline-flex items-center justify-center gap-2 transition-all"
                                    >
                                      <Send className="w-4 h-4" />
                                      <span>Submit</span>
                                    </motion.button>
                                  </div>
                                )}

                                {q.type === 'choice' && (
                                  <motion.button
                                    type="submit"
                                    whileHover={!canAct || reduceMotion ? undefined : { scale: 1.02 }}
                                    whileTap={!canAct || reduceMotion ? undefined : { scale: 0.98 }}
                                    disabled={!canAct || !answers[q.id] || submittingId === q.id}
                                    className="btn-chamfer px-5 py-2.5 bg-signal-primary text-void font-display font-bold text-xs sm:text-sm uppercase tracking-wider disabled:opacity-40"
                                  >
                                    Submit Choice
                                  </motion.button>
                                )}

                                {/* Hint Request with Holographic Confirmation Popup */}
                                {q.hintsUsed < q.totalHints && (
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <AnimatePresence mode="wait">
                                      {hintConfirmId === q.id ? (
                                        <HolographicPopup
                                          key={`hint-confirm-${q.id}`}
                                          variant="confirm"
                                          reduceMotion={reduceMotion}
                                          className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-[#fde68a] bg-signal-warn/15 border border-signal-warn/50 px-3 py-2"
                                        >
                                          <span>Reveal hint for -{snapshot.scoring.hintPenalty} pts?</span>
                                          <button
                                            type="button"
                                            onClick={() => handleRequestHint(selectedPhase.id, q.id)}
                                            className="px-2.5 py-1 bg-signal-warn text-void font-bold uppercase text-xs"
                                          >
                                            Confirm
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setHintConfirmId(null)}
                                            className="text-ink-secondary hover:text-[#f1f5f9] text-xs"
                                          >
                                            Cancel
                                          </button>
                                        </HolographicPopup>
                                      ) : (
                                        <button
                                          key={`hint-btn-${q.id}`}
                                          type="button"
                                          disabled={!canAct || submittingId === q.id}
                                          onClick={() => setHintConfirmId(q.id)}
                                          className="inline-flex items-center gap-1.5 text-[13px] sm:text-sm text-signal-warn hover:underline disabled:opacity-40"
                                        >
                                          <HelpCircle className="w-4 h-4" />
                                          <span>Request Hint (-{snapshot.scoring.hintPenalty} pts)</span>
                                        </button>
                                      )}
                                    </AnimatePresence>
                                  </div>
                                )}
                              </form>
                            )}

                            <AnimatePresence>
                              {isCoolingDown ? (
                                <HolographicPopup
                                  key={`cooldown-${q.id}`}
                                  variant="confirm"
                                  reduceMotion={reduceMotion}
                                  role="status"
                                  className="text-xs sm:text-sm px-3 py-2 border border-signal-danger/60 bg-signal-danger/15 text-[#fecdd3]"
                                >
                                  Incorrect Answer — Cooldown: {cooldownSec}s
                                </HolographicPopup>
                              ) : fb?.msg ? (
                                <HolographicPopup
                                  key={`fb-${q.id}-${fb.msg}`}
                                  variant={fb.ok ? 'results' : 'confirm'}
                                  reduceMotion={reduceMotion}
                                  role="status"
                                  className={`text-xs sm:text-sm px-3 py-2 border ${
                                    fb.ok
                                      ? 'border-signal-primary/50 bg-signal-primary/15 text-signal-primary'
                                      : 'border-signal-danger/55 bg-signal-danger/15 text-[#fecdd3]'
                                  }`}
                                >
                                  {fb.msg}
                                </HolographicPopup>
                              ) : q.wrongCount > 0 && !q.solved ? (
                                <div className="text-xs sm:text-sm text-signal-secondary">You can try again.</div>
                              ) : null}
                            </AnimatePresence>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="tactical-panel p-10 text-center text-ink-secondary space-y-3">
                  <Shield className="w-10 h-10 text-signal-secondary mx-auto opacity-80" />
                  <p className="font-display text-base uppercase tracking-wider text-[#f1f5f9]">Layer Locked</p>
                  <p className="text-sm text-ink-secondary">
                    Complete the active layer or wait for Mission Control to start the operation.
                  </p>
                </div>
              )}
          </section>
        </div>
      </main>

      {/* TAB SWITCH PROTECTION LOCK OVERLAY — Solo Leveling Quest/System Materialization */}
      <AnimatePresence>
        {team.tabLocked && (
          <motion.div
            key="tab-lock-overlay"
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0, pointerEvents: 'none' }}
            transition={{ duration: 0.22 }}
            className="fixed inset-0 z-50 bg-void/95 backdrop-blur-md flex items-center justify-center p-4"
          >
            <HolographicPopup
              variant="quest"
              reduceMotion={reduceMotion}
              role="dialog"
              aria-modal={true}
              aria-labelledby="tab-lock-title"
              className="tactical-panel p-6 sm:p-7 max-w-md w-full border-signal-danger glow-danger space-y-4"
            >
              <HolographicReveal step={0} reduceMotion={reduceMotion}>
                <div className="flex items-center gap-2 text-signal-danger font-display text-base uppercase tracking-widest">
                  <AlertTriangle className="w-5 h-5" />
                  <span id="tab-lock-title">OPERATION INTERRUPTED</span>
                </div>
              </HolographicReveal>

              <HolographicReveal step={1} reduceMotion={reduceMotion} className="space-y-3">
                <p className="text-base text-[#f1f5f9] font-sans">
                  Leaving the game environment has been detected.
                </p>
                <p className="text-sm text-ink-secondary font-sans">
                  Your session has been temporarily locked. Contact the event administrator to obtain authorization.
                </p>
                <div className="p-3.5 bg-surface border border-signal-danger/35 text-xs sm:text-sm space-y-1 text-ink-secondary">
                  <div>
                    Violation Number: <span className="text-signal-danger font-bold">#{team.tabViolations}</span>
                  </div>
                  <div>
                    Timestamp:{' '}
                    <span className="text-[#f1f5f9]">
                      {team.lastViolationAt ? new Date(team.lastViolationAt).toLocaleTimeString() : 'Recorded'}
                    </span>
                  </div>
                  <div className="text-xs text-ink-muted pt-1">
                    Note: Browser-based focus/visibility monitoring is active; your server timer continues running.
                  </div>
                </div>
              </HolographicReveal>

              <HolographicReveal step={2} reduceMotion={reduceMotion}>
                <form onSubmit={handleTabUnlock} className="space-y-3">
                  <div>
                    <label htmlFor="tab-auth-code" className="block text-xs uppercase tracking-wider text-ink-secondary mb-1.5">
                      Administrator Authorization Code
                    </label>
                    <input
                      id="tab-auth-code"
                      type="text"
                      required
                      value={authCodeInput}
                      onChange={(e) => setAuthCodeInput(e.target.value.toUpperCase())}
                      placeholder="Enter one-time code..."
                      className="w-full px-3.5 py-2.5 bg-void border border-signal-secondary/45 text-sm sm:text-base text-[#f1f5f9] uppercase tracking-widest"
                    />
                  </div>
                  {authCodeError && (
                    <div role="alert" className="text-xs sm:text-sm text-signal-danger">
                      {authCodeError}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={authCodeBusy}
                    className="btn-chamfer w-full py-3 bg-signal-primary text-void font-display font-bold text-xs sm:text-sm uppercase tracking-widest"
                  >
                    {authCodeBusy ? 'VERIFYING...' : 'SUBMIT AUTHORIZATION'}
                  </button>
                </form>
              </HolographicReveal>
            </HolographicPopup>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
