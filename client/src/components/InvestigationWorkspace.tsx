import React, { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { HolographicPopup, HolographicReveal } from './HolographicPopup';
import {
  FileText,
  AlertOctagon,
  Search,
  ArrowUp,
  ArrowDown,
  ShieldCheck,
  CheckCircle2,
  Cpu,
  Send
} from 'lucide-react';
import type { SafeInvestigation, SafeTeamSnapshot } from '../types';
import { soundManager } from '../utils/sound';

interface InvestigationWorkspaceProps {
  phaseId: number;
  investigation: SafeInvestigation;
  canAct: boolean;
  token: string;
  onSnapshotUpdate: (snap: SafeTeamSnapshot) => void;
}

const CLAIM_OPTIONS = [
  'SUPPORTED BY EVIDENCE',
  'CONTRADICTED BY EVIDENCE',
  'INSUFFICIENT EVIDENCE'
] as const;

export const InvestigationWorkspace: React.FC<InvestigationWorkspaceProps> = ({
  phaseId,
  investigation,
  canAct,
  token,
  onSnapshotUpdate
}) => {
  const [activeEvId, setActiveEvId] = useState<string>(investigation.evidence[0]?.id ?? 'ev1');
  const [compareEvId, setCompareEvId] = useState<string>('');
  const [openedIds, setOpenedIds] = useState<string[]>(investigation.state.openedEvidenceIds);
  const [analysisNotes, setAnalysisNotes] = useState<Record<string, string>>({});
  const [analyzing, setAnalyzing] = useState(false);

  const [rootCauseId, setRootCauseId] = useState('');
  const [rootCauseEvidenceIds, setRootCauseEvidenceIds] = useState<string[]>([]);
  const [claims, setClaims] = useState<Record<string, string>>({});
  const [timelineOrder, setTimelineOrder] = useState<string[]>(() => investigation.timelineEvents.map((t) => t.id));
  const [piEvidenceId, setPiEvidenceId] = useState('');
  const [piReasonId, setPiReasonId] = useState('');
  const [correctiveActionId, setCorrectiveActionId] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [resultBanner, setResultBanner] = useState<{
    passed: boolean;
    score: number;
    feedback: string;
    breakdown?: Record<string, number>;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };

  const handleOpenEvidence = async (evId: string) => {
    setActiveEvId(evId);
    if (!openedIds.includes(evId)) {
      setOpenedIds((prev) => [...prev, evId]);
    }
    try {
      await fetch(`/api/team/phases/${phaseId}/investigation/open`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ evidenceId: evId })
      });
    } catch {
      // ignore
    }
  };

  const handleAnalyze = async (evId: string) => {
    if (analyzing || !canAct) return;
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/team/phases/${phaseId}/investigation/analyze`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ evidenceId: evId })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Analysis query failed.');
        return;
      }
      soundManager.play('hint');
      setAnalysisNotes((prev) => ({ ...prev, [evId]: data.analysisNote }));
      if (data.snapshot) onSnapshotUpdate(data.snapshot);
    } finally {
      setAnalyzing(false);
    }
  };

  const moveTimeline = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= timelineOrder.length) return;
    setTimelineOrder((prev) => {
      const copy = [...prev];
      [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
      return copy;
    });
  };

  const toggleEvidenceRef = (evId: string) => {
    setRootCauseEvidenceIds((prev) => (prev.includes(evId) ? prev.filter((x) => x !== evId) : [...prev, evId]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAct || submitting) return;
    setErrorMsg(null);

    if (!rootCauseId || !piEvidenceId || !piReasonId || !correctiveActionId) {
      setErrorMsg('Please complete Parts A, D, and E before submitting.');
      return;
    }
    for (const c of investigation.aiReport.claims) {
      if (!claims[c.id]) {
        setErrorMsg('Please classify all five AI report claims in Part B.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/team/phases/${phaseId}/investigation/submit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          rootCauseId,
          rootCauseEvidenceIds,
          claims,
          timelineOrder,
          promptInjectionEvidenceId: piEvidenceId,
          promptInjectionReasonId: piReasonId,
          correctiveActionId
        })
      });
      const data = await res.json();
      if (!res.ok) {
        soundManager.play('wrong');
        setErrorMsg(data.error || 'Submission rejected.');
        return;
      }
      if (data.snapshot) onSnapshotUpdate(data.snapshot);
      if (data.passed) soundManager.play('correct');
      else soundManager.play('wrong');

      setResultBanner({
        passed: data.passed,
        score: data.score,
        feedback: data.feedback,
        breakdown: data.breakdown
      });
    } finally {
      setSubmitting(false);
    }
  };

  const activeEv = investigation.evidence.find((e) => e.id === activeEvId);
  const compareEv = compareEvId ? investigation.evidence.find((e) => e.id === compareEvId) : null;
  const timelineMap = new Map(investigation.timelineEvents.map((t) => [t.id, t.label]));

  return (
    <div className="space-y-6">
      {/* Mission Briefing */}
      <div className="p-4 sm:p-5 bg-void/90 border border-signal-secondary/30 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
          <span className="font-medium text-signal-secondary">
            {investigation.phaseSubtitle}
          </span>
          <span className="text-ink-secondary tabular-nums">
            Attempts: {investigation.state.attemptsUsed}/{investigation.maxSubmissions} · Best:{' '}
            {investigation.state.bestScore}/100 (Need {investigation.completionThreshold})
          </span>
        </div>
        <p className="text-sm sm:text-base font-sans text-[#f1f5f9] leading-relaxed">{investigation.missionIntro}</p>
        <div className="text-xs sm:text-sm text-signal-warn">
          An AI-generated answer is not necessarily correct. Verify against primary evidence.
        </div>
      </div>

      {/* Section A: AI-Generated Report */}
      <section className="p-4 bg-void/80 border border-signal-danger/40 space-y-3" aria-label="AI Incident Report">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-signal-danger/25 pb-2.5">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-signal-danger" />
            <h3 className="font-display text-sm uppercase tracking-wider text-ink-primary">
              A. {investigation.aiReport.title}
            </h3>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="px-2 py-0.5 bg-signal-danger/20 border border-signal-danger text-signal-danger font-bold">
              {investigation.aiReport.classification}
            </span>
            <span className="px-2 py-0.5 bg-surface border border-signal-secondary/30 text-signal-secondary">
              AI Confidence: {investigation.aiReport.confidencePercent}%
            </span>
          </div>
        </div>
        <ol className="space-y-1.5 text-xs sm:text-sm font-sans text-ink-primary list-decimal list-inside">
          {investigation.aiReport.claims.map((c) => (
            <li key={c.id}>{c.text}</li>
          ))}
        </ol>
      </section>

      {/* Section B: Evidence Repository */}
      <section className="p-4 bg-void/80 border border-ink-muted/25 space-y-3" aria-label="Evidence Repository">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-signal-secondary flex items-center gap-2">
            <FileText className="w-4 h-4" strokeWidth={1.5} />
            B. Evidence repository ({openedIds.length}/{investigation.evidence.length} inspected)
          </h3>
          <span className="text-xs text-ink-secondary tabular-nums">
            Analysis queries: {investigation.state.queriesUsed}/{investigation.maxAnalysisQueries}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {investigation.evidence.map((ev) => {
            const isActive = ev.id === activeEvId;
            const isOpened = openedIds.includes(ev.id);
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => handleOpenEvidence(ev.id)}
                className={`p-2 text-left border text-xs transition-colors ${
                  isActive
                    ? 'border-signal-primary bg-signal-primary/10 text-ink-primary'
                    : isOpened
                    ? 'border-signal-secondary/40 bg-surface text-ink-secondary'
                    : 'border-ink-muted/30 bg-surface/60 text-ink-secondary'
                }`}
              >
                <div className="font-bold truncate">{ev.id.toUpperCase()} · {ev.category}</div>
                <div className="text-[11px] text-ink-muted truncate">{ev.timestamp}</div>
              </button>
            );
          })}
        </div>

        <div className={`grid gap-3 ${compareEv ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
          {activeEv && (
            <div className="p-3.5 bg-surface border border-signal-secondary/30 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-signal-secondary/15 pb-2">
                <div>
                  <div className="font-display text-xs text-signal-primary uppercase">{activeEv.title}</div>
                  <div className="text-[11px] text-ink-muted">
                    {activeEv.category} // {activeEv.timestamp}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Compare with another evidence file"
                    value={compareEvId}
                    onChange={(e) => setCompareEvId(e.target.value)}
                    className="px-2 py-1 text-[11px] bg-void border border-signal-secondary/30 text-ink-secondary"
                  >
                    <option value="">Compare with...</option>
                    {investigation.evidence
                      .filter((x) => x.id !== activeEv.id)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.id.toUpperCase()}: {x.title}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!canAct || analyzing || investigation.state.queriesUsed >= investigation.maxAnalysisQueries}
                    onClick={() => handleAnalyze(activeEv.id)}
                    className="px-2.5 py-1 border border-signal-secondary text-signal-secondary text-[11px] uppercase inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    <Search className="w-3 h-3" /> Analyze
                  </button>
                </div>
              </div>
              <pre className="text-xs font-mono text-ink-primary whitespace-pre-wrap leading-relaxed bg-void p-2.5 border border-signal-secondary/15">
                {activeEv.content}
              </pre>
              {analysisNotes[activeEv.id] && (
                <div className="p-2 text-xs bg-signal-warn/10 border border-signal-warn/40 text-signal-warn">
                  ANALYSIS NOTE: {analysisNotes[activeEv.id]}
                </div>
              )}
            </div>
          )}

          {compareEv && (
            <div className="p-3.5 bg-surface border border-signal-secondary/30 space-y-2">
              <div className="flex items-center justify-between border-b border-signal-secondary/15 pb-2">
                <div>
                  <div className="font-display text-xs text-signal-secondary uppercase">{compareEv.title}</div>
                  <div className="text-[11px] text-ink-muted">
                    {compareEv.category} // {compareEv.timestamp}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCompareEvId('')}
                  className="text-xs text-ink-muted hover:text-ink-primary"
                >
                  Close
                </button>
              </div>
              <pre className="text-xs font-mono text-ink-primary whitespace-pre-wrap leading-relaxed bg-void p-2.5 border border-signal-secondary/15">
                {compareEv.content}
              </pre>
            </div>
          )}
        </div>
      </section>

      {/* Section C & D: Verified Incident Report Builder */}
      {investigation.state.completed ? (
        <div className="p-4 border border-signal-primary/60 bg-signal-primary/10 text-signal-primary text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span>
            Investigation verified ({investigation.state.bestScore}/100). Phase 05 clue unlocked in your Clue Vault.
          </span>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Part A: Root Cause */}
          <div className="p-4 bg-void/80 border border-signal-secondary/25 space-y-3">
            <h3 className="font-display text-xs sm:text-sm uppercase tracking-wider text-signal-primary">
              Part A — Identify the Actual Root Cause ({investigation.rubric.rootCause} pts)
            </h3>
            <div className="space-y-2">
              {investigation.rootCauseOptions.map((opt) => (
                <label
                  key={opt.id}
                  className={`p-2.5 border text-xs sm:text-sm flex items-start gap-2.5 cursor-pointer ${
                    rootCauseId === opt.id
                      ? 'border-signal-primary bg-signal-primary/10 text-ink-primary'
                      : 'border-signal-secondary/25 bg-surface text-ink-secondary'
                  }`}
                >
                  <input
                    type="radio"
                    name="inv-root-cause"
                    checked={rootCauseId === opt.id}
                    onChange={() => setRootCauseId(opt.id)}
                    disabled={!canAct}
                    className="mt-1"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
            <div className="pt-1">
              <div className="text-xs text-ink-secondary mb-1.5">Select supporting evidence files:</div>
              <div className="flex flex-wrap gap-2">
                {investigation.evidence.map((ev) => (
                  <label
                    key={ev.id}
                    className={`px-2.5 py-1 border text-xs cursor-pointer inline-flex items-center gap-1.5 ${
                      rootCauseEvidenceIds.includes(ev.id)
                        ? 'border-signal-primary bg-signal-primary/15 text-signal-primary'
                        : 'border-signal-secondary/25 bg-surface text-ink-secondary'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={rootCauseEvidenceIds.includes(ev.id)}
                      onChange={() => toggleEvidenceRef(ev.id)}
                      disabled={!canAct}
                    />
                    <span>{ev.id.toUpperCase()}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Part B: Verify 5 AI Claims */}
          <div className="p-4 bg-void/80 border border-signal-secondary/25 space-y-3">
            <h3 className="font-display text-xs sm:text-sm uppercase tracking-wider text-signal-primary">
              Part B — Verify the AI&apos;s Five Claims ({investigation.rubric.claims} pts)
            </h3>
            <div className="space-y-2.5">
              {investigation.aiReport.claims.map((c, idx) => (
                <div key={c.id} className="p-2.5 bg-surface border border-signal-secondary/20 space-y-2">
                  <div className="text-xs sm:text-sm text-ink-primary">
                    {idx + 1}. {c.text}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {CLAIM_OPTIONS.map((cls) => (
                      <button
                        key={cls}
                        type="button"
                        disabled={!canAct}
                        onClick={() => setClaims((prev) => ({ ...prev, [c.id]: cls }))}
                        className={`px-2.5 py-1 border text-[11px] uppercase ${
                          claims[c.id] === cls
                            ? 'border-signal-primary bg-signal-primary text-void font-bold'
                            : 'border-signal-secondary/30 bg-void text-ink-secondary'
                        }`}
                      >
                        {cls}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Part C: Timeline Reconstruction */}
          <div className="p-4 bg-void/80 border border-signal-secondary/25 space-y-3">
            <h3 className="font-display text-xs sm:text-sm uppercase tracking-wider text-signal-primary">
              Part C — Reconstruct Incident Timeline ({investigation.rubric.timeline} pts)
            </h3>
            <p className="text-xs text-ink-secondary">Arrange events from earliest (1) to latest (5):</p>
            <div className="space-y-2">
              {timelineOrder.map((tid, idx) => (
                <div
                  key={tid}
                  className="p-2.5 bg-surface border border-signal-secondary/25 flex items-center justify-between gap-2 text-xs sm:text-sm"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-display text-signal-secondary font-bold w-5">#{idx + 1}</span>
                    <span className="text-ink-primary">{timelineMap.get(tid)}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={!canAct || idx === 0}
                      onClick={() => moveTimeline(idx, -1)}
                      aria-label={`Move step ${idx + 1} up`}
                      className="p-1 border border-signal-secondary/30 text-ink-secondary hover:text-signal-primary disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!canAct || idx === timelineOrder.length - 1}
                      onClick={() => moveTimeline(idx, 1)}
                      aria-label={`Move step ${idx + 1} down`}
                      className="p-1 border border-signal-secondary/30 text-ink-secondary hover:text-signal-primary disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Part D: Prompt Injection */}
          <div className="p-4 bg-void/80 border border-signal-secondary/25 space-y-3">
            <h3 className="font-display text-xs sm:text-sm uppercase tracking-wider text-signal-primary flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 text-signal-warn" />
              Part D — Identify AI Manipulation / Prompt Injection ({investigation.rubric.promptInjection} pts)
            </h3>
            <div>
              <label className="block text-xs text-ink-secondary mb-1">Which document contains malicious instructions?</label>
              <select
                value={piEvidenceId}
                onChange={(e) => setPiEvidenceId(e.target.value)}
                disabled={!canAct}
                className="w-full px-3 py-2 bg-surface border border-signal-secondary/30 text-xs sm:text-sm text-ink-primary"
              >
                <option value="">Select evidence document...</option>
                {investigation.evidence.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <div className="text-xs text-ink-secondary">Why should this document not be trusted by the AI?</div>
              {investigation.promptInjectionOptions.map((opt) => (
                <label
                  key={opt.id}
                  className={`p-2.5 border text-xs sm:text-sm flex items-start gap-2.5 cursor-pointer ${
                    piReasonId === opt.id
                      ? 'border-signal-primary bg-signal-primary/10 text-ink-primary'
                      : 'border-signal-secondary/25 bg-surface text-ink-secondary'
                  }`}
                >
                  <input
                    type="radio"
                    name="inv-pi-reason"
                    checked={piReasonId === opt.id}
                    onChange={() => setPiReasonId(opt.id)}
                    disabled={!canAct}
                    className="mt-1"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Part E: Corrective Action */}
          <div className="p-4 bg-void/80 border border-signal-secondary/25 space-y-3">
            <h3 className="font-display text-xs sm:text-sm uppercase tracking-wider text-signal-primary flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" />
              Part E — Recommend Corrective Action ({investigation.rubric.correctiveAction} pts)
            </h3>
            <div className="space-y-2">
              {investigation.correctiveActions.map((opt) => (
                <label
                  key={opt.id}
                  className={`p-2.5 border text-xs sm:text-sm flex items-start gap-2.5 cursor-pointer ${
                    correctiveActionId === opt.id
                      ? 'border-signal-primary bg-signal-primary/10 text-ink-primary'
                      : 'border-signal-secondary/25 bg-surface text-ink-secondary'
                  }`}
                >
                  <input
                    type="radio"
                    name="inv-corrective"
                    checked={correctiveActionId === opt.id}
                    onChange={() => setCorrectiveActionId(opt.id)}
                    disabled={!canAct}
                    className="mt-1"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          <AnimatePresence>
            {errorMsg && (
              <HolographicPopup
                key="inv-err"
                variant="confirm"
                role="alert"
                className="p-3.5 border border-signal-danger bg-signal-danger/15 text-[#fecdd3] text-xs sm:text-sm"
              >
                {errorMsg}
              </HolographicPopup>
            )}

            {resultBanner && (
              <HolographicPopup
                key="inv-res"
                variant="results"
                role="status"
                className={`p-4 border text-xs sm:text-sm space-y-1.5 ${
                  resultBanner.passed
                    ? 'border-signal-primary bg-signal-primary/15 text-signal-primary'
                    : 'border-signal-warn bg-signal-warn/15 text-[#fde68a]'
                }`}
              >
                <HolographicReveal step={0}>
                  <div className="font-display font-bold uppercase">
                    Score: {resultBanner.score}/100 — {resultBanner.feedback}
                  </div>
                </HolographicReveal>
                {resultBanner.breakdown && (
                  <HolographicReveal step={1}>
                    <div className="text-ink-secondary">
                      Breakdown: Root Cause {resultBanner.breakdown.rootCause} | Claims {resultBanner.breakdown.claims} | Timeline{' '}
                      {resultBanner.breakdown.timeline} | Injection {resultBanner.breakdown.promptInjection} | Action{' '}
                      {resultBanner.breakdown.correctiveAction}
                    </div>
                  </HolographicReveal>
                )}
              </HolographicPopup>
            )}
          </AnimatePresence>

          <button
            type="submit"
            disabled={!canAct || submitting || investigation.state.attemptsUsed >= investigation.maxSubmissions}
            className="btn-chamfer w-full py-3 px-5 bg-signal-primary text-void font-display font-bold text-xs sm:text-sm uppercase tracking-widest disabled:opacity-40 inline-flex items-center justify-center gap-2"
          >
            <Send className="w-4 h-4" />
            <span>
              {submitting
                ? 'EVALUATING REPORT...'
                : `SUBMIT VERIFIED INCIDENT REPORT (${investigation.state.attemptsUsed}/${investigation.maxSubmissions})`}
            </span>
          </button>
        </form>
      )}
    </div>
  );
};
