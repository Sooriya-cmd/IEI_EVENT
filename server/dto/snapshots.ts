import type { AppDatabase } from '../db/database.js';
import { ContentStore, getPhaseClueValue } from '../content/loader.js';
import type { EventStateRow, QuestionAttemptRow, TeamPhaseRow, TeamRow, WildcardRow } from '../engine/gameEngine.js';

export interface SafeTeamSnapshot {
  revision: number;
  serverTime: number;
  event: {
    name: string;
    status: EventStateRow['status'];
    boardFrozen: boolean;
  };
  team: {
    id: string;
    name: string;
    deviceCode: string;
    score: number;
    rank: number;
    totalTeams: number;
    phasesCompleted: number;
    totalPhases: number;
    shields: number;
    sabotageStealLoss: number;
    maxSabotageStealLoss: number;
    currentPhaseId: number | null;
    tabLocked: boolean;
    tabViolations: number;
    lastViolationAt: number | null;
  };
  storyIntro: string;
  scoring: {
    correct: number;
    hintPenalty: number;
    wrong: number;
    wildcardWrong: number;
    maxLossFromSabotageAndSteal: number;
  };
  phases: Array<{
    id: number;
    title: string;
    subtitle: string;
    context: string | null;
    timeLimitSec: number;
    mode: 'standard' | 'investigation';
    status: TeamPhaseRow['status'];
    endsAt: number | null;
    remainingMs: number | null;
    clue: { label: string; value: string } | null;
    investigation?: {
      id: string;
      phaseSubtitle: string;
      missionIntro: string;
      maxSubmissions: number;
      maxAnalysisQueries: number;
      completionThreshold: number;
      aiReport: {
        title: string;
        classification: string;
        confidencePercent: number;
        claims: Array<{ id: string; text: string }>;
      };
      objectives: string[];
      evidence: Array<{
        id: string;
        title: string;
        category: string;
        timestamp: string;
        content: string;
      }>;
      rootCauseOptions: Array<{ id: string; label: string }>;
      timelineEvents: Array<{ id: string; label: string }>;
      promptInjectionOptions: Array<{ id: string; label: string }>;
      correctiveActions: Array<{ id: string; label: string }>;
      hints: string[];
      rubric: {
        rootCause: number;
        claims: number;
        timeline: number;
        promptInjection: number;
        correctiveAction: number;
      };
      state: {
        status: string;
        openedEvidenceIds: string[];
        queriesUsed: number;
        attemptsUsed: number;
        bestScore: number;
        lastScore: number;
        completed: boolean;
      };
    } | null;
    questions: Array<{
      id: string;
      type: 'text' | 'number' | 'choice';
      prompt: string;
      options?: Array<{ id: string; label: string }>;
      solved: boolean;
      wrongCount: number;
      cooldownUntil: number | null;
      hintsUsed: number;
      totalHints: number;
      revealedHints: string[];
    }> | null;
  }>;
  wildcard: {
    unlocksAfterPhase: number;
    timeLimitSec: number;
    status: WildcardRow['status'];
    endsAt: number | null;
    remainingMs: number | null;
    type: 'text' | 'number' | 'choice' | null;
    prompt: string | null;
    options?: Array<{ id: string; label: string }>;
    drawnCard: { id: string; label: string; effect: string; value: number } | null;
    cardResolved: boolean;
    effectSummary: string | null;
    opponents: Array<{ id: string; name: string; score: number }>;
  };
  masterCode: {
    unlocked: boolean;
    submitted: boolean;
    placement: number | null;
    bonusAwarded: number;
    slotCount: number;
  };
  recentActivity: Array<{
    id: number;
    teamName: string | null;
    eventType: string;
    message: string;
    createdAt: number;
  }>;
}

export interface SafeBoardSnapshot {
  revision: number;
  serverTime: number;
  event: {
    name: string;
    status: EventStateRow['status'];
    boardFrozen: boolean;
  };
  totalPhases: number;
  teams: Array<{
    id: string;
    name: string;
    rank: number;
    score: number;
    phasesCompleted: number;
    currentPhaseId: number | null;
    shields: number;
    placement: number | null;
  }>;
  recentEvents: Array<{
    id: number;
    teamName: string | null;
    eventType: string;
    message: string;
    createdAt: number;
  }>;
}

export function buildTeamSnapshot(db: AppDatabase, content: ContentStore, teamId: string): SafeTeamSnapshot {
  const now = Date.now();
  const { questions, config, investigations } = content.get();
  const event = db.prepare('SELECT * FROM event_state WHERE id = 1').get() as EventStateRow;
  const ranked = db
    .prepare('SELECT * FROM teams WHERE is_reset = 0 ORDER BY score DESC, phases_completed DESC, score_reached_at ASC, id ASC')
    .all() as TeamRow[];

  const rankIndex = ranked.findIndex((t) => t.id === teamId);
  const team = ranked[rankIndex] ?? (db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow);

  const teamPhases = db.prepare('SELECT * FROM team_phases WHERE team_id = ?').all(teamId) as TeamPhaseRow[];
  const phaseMap = new Map(teamPhases.map((tp) => [tp.phase_id, tp]));

  const attempts = db.prepare('SELECT * FROM question_attempts WHERE team_id = ?').all(teamId) as QuestionAttemptRow[];
  const attemptMap = new Map(attempts.map((a) => [a.question_id, a]));

  const phases = questions.phases.map((p) => {
    const tp = phaseMap.get(p.id);
    const status = tp?.status ?? 'locked';
    const isUnlocked = status !== 'locked';
    const clue =
      tp && tp.clue_awarded
        ? { label: p.clue.label, value: getPhaseClueValue(p, team.variant) }
        : null;

    const safeQuestions = isUnlocked
      ? p.questions.map((q) => {
          const v = q.variants[team.variant];
          const att = attemptMap.get(q.id);
          const hintsUsed = att?.hints_used ?? 0;
          const cooldownUntil =
            att?.last_wrong_at && config.wrongAnswerCooldownSec > 0
              ? att.last_wrong_at + config.wrongAnswerCooldownSec * 1000
              : null;
          return {
            id: q.id,
            type: q.type,
            prompt: v.prompt,
            options: q.type === 'choice' ? v.options : undefined,
            solved: Boolean(att?.is_correct),
            wrongCount: att?.wrong_count ?? 0,
            cooldownUntil: cooldownUntil && cooldownUntil > now ? cooldownUntil : null,
            hintsUsed,
            totalHints: q.hints.length,
            revealedHints: q.hints.slice(0, hintsUsed)
          };
        })
      : null;

    let safeInvestigation: SafeTeamSnapshot['phases'][number]['investigation'] = null;
    if (isUnlocked && p.mode === 'investigation' && p.investigationId && investigations[p.investigationId]) {
      const inv = investigations[p.investigationId];
      const invRow = db.prepare('SELECT * FROM investigation_state WHERE team_id = ?').get(teamId) as
        | {
            status: string;
            opened_evidence_json: string;
            queries_used: number;
            attempts_used: number;
            best_score: number;
            last_score: number;
            completed: number;
          }
        | undefined;

      // Deterministically scramble timelineEvents so order is not leaked in default order
      const scrambledTimeline = [...inv.timelineEvents].sort((a, b) => a.label.localeCompare(b.label));

      safeInvestigation = {
        id: inv.id,
        phaseSubtitle: inv.phaseSubtitle,
        missionIntro: inv.missionIntro,
        maxSubmissions: inv.maxSubmissions,
        maxAnalysisQueries: inv.maxAnalysisQueries,
        completionThreshold: inv.completionThreshold,
        aiReport: inv.aiReport,
        objectives: inv.objectives,
        evidence: inv.evidence.map((e) => ({
          id: e.id,
          title: e.title,
          category: e.category,
          timestamp: e.timestamp,
          content: e.content
        })),
        rootCauseOptions: inv.rootCauseOptions,
        timelineEvents: scrambledTimeline,
        promptInjectionOptions: inv.promptInjectionOptions,
        correctiveActions: inv.correctiveActions,
        hints: inv.hints,
        rubric: inv.rubric,
        state: {
          status: invRow?.status ?? 'not_started',
          openedEvidenceIds: invRow ? (JSON.parse(invRow.opened_evidence_json || '[]') as string[]) : [],
          queriesUsed: invRow?.queries_used ?? 0,
          attemptsUsed: invRow?.attempts_used ?? 0,
          bestScore: invRow?.best_score ?? 0,
          lastScore: invRow?.last_score ?? 0,
          completed: Boolean(invRow?.completed)
        }
      };
    }

    return {
      id: p.id,
      title: p.title,
      subtitle: p.subtitle,
      context: isUnlocked ? p.context : null,
      timeLimitSec: p.timeLimitSec,
      mode: p.mode ?? 'standard',
      status,
      endsAt: tp?.ends_at ?? null,
      remainingMs: tp?.remaining_ms ?? null,
      clue,
      investigation: safeInvestigation,
      questions: safeQuestions
    };
  });

  const wc = db.prepare('SELECT * FROM wildcard_state WHERE team_id = ?').get(teamId) as WildcardRow | undefined;
  const wcStatus = wc?.status ?? 'locked';
  const wcActive = wcStatus === 'active' || wcStatus === 'solved' || wcStatus === 'failed' || wcStatus === 'expired';
  const wcVariant = questions.wildcard.variants[team.variant];
  const drawnCard = wc?.drawn_card_id ? config.cards.find((c) => c.id === wc.drawn_card_id) ?? null : null;

  const opponents =
    wcStatus === 'solved' && !wc?.card_resolved && drawnCard?.effect === 'target_lose'
      ? ranked
          .filter((t) => t.id !== teamId)
          .map((t) => ({ id: t.id, name: t.name, score: t.score }))
      : [];

  const mcSub = db
    .prepare('SELECT placement, bonus_awarded FROM master_code_submissions WHERE team_id = ?')
    .get(teamId) as { placement: number; bonus_awarded: number } | undefined;

  const recentActivity = db
    .prepare('SELECT id, team_name as teamName, event_type as eventType, message, created_at as createdAt FROM activity_feed ORDER BY id DESC LIMIT 10')
    .all() as SafeTeamSnapshot['recentActivity'];

  return {
    revision: event.revision,
    serverTime: now,
    event: {
      name: config.eventName,
      status: event.status,
      boardFrozen: Boolean(event.board_frozen)
    },
    team: {
      id: team.id,
      name: team.name,
      deviceCode: team.device_code,
      score: team.score,
      rank: rankIndex >= 0 ? rankIndex + 1 : ranked.length + 1,
      totalTeams: ranked.length,
      phasesCompleted: team.phases_completed,
      totalPhases: questions.phases.length,
      shields: team.shields,
      sabotageStealLoss: team.sabotage_steal_loss,
      maxSabotageStealLoss: config.scoring.maxLossFromSabotageAndSteal,
      currentPhaseId: team.current_phase_id,
      tabLocked: Boolean(team.tab_locked),
      tabViolations: team.tab_violations,
      lastViolationAt: team.last_violation_at ?? null
    },
    storyIntro: questions.storyIntro,
    scoring: config.scoring,
    phases,
    wildcard: {
      unlocksAfterPhase: questions.wildcard.unlocksAfterPhase,
      timeLimitSec: questions.wildcard.timeLimitSec,
      status: wcStatus,
      endsAt: wc?.ends_at ?? null,
      remainingMs: wc?.remaining_ms ?? null,
      type: wcActive ? questions.wildcard.type : null,
      prompt: wcActive ? wcVariant.prompt : null,
      options: wcActive && questions.wildcard.type === 'choice' ? wcVariant.options : undefined,
      drawnCard: drawnCard ? { id: drawnCard.id, label: drawnCard.label, effect: drawnCard.effect, value: drawnCard.value } : null,
      cardResolved: Boolean(wc?.card_resolved),
      effectSummary: wc?.effect_summary ?? null,
      opponents
    },
    masterCode: {
      unlocked: team.phases_completed >= questions.phases.length,
      submitted: Boolean(mcSub),
      placement: mcSub?.placement ?? null,
      bonusAwarded: mcSub?.bonus_awarded ?? 0,
      slotCount: questions.phases.length
    },
    recentActivity
  };
}

export function buildBoardSnapshot(db: AppDatabase, content: ContentStore): SafeBoardSnapshot {
  const now = Date.now();
  const { questions, config } = content.get();
  const event = db.prepare('SELECT * FROM event_state WHERE id = 1').get() as EventStateRow;
  const ranked = db
    .prepare('SELECT * FROM teams WHERE is_reset = 0 ORDER BY score DESC, phases_completed DESC, score_reached_at ASC, id ASC')
    .all() as TeamRow[];

  const placements = new Map<string, number>();
  const subs = db.prepare('SELECT team_id, placement FROM master_code_submissions').all() as { team_id: string; placement: number }[];
  for (const s of subs) {
    placements.set(s.team_id, s.placement);
  }

  const recentEvents = db
    .prepare('SELECT id, team_name as teamName, event_type as eventType, message, created_at as createdAt FROM activity_feed ORDER BY id DESC LIMIT 15')
    .all() as SafeBoardSnapshot['recentEvents'];

  return {
    revision: event.revision,
    serverTime: now,
    event: {
      name: config.eventName,
      status: event.status,
      boardFrozen: Boolean(event.board_frozen)
    },
    totalPhases: questions.phases.length,
    teams: ranked.map((t, idx) => ({
      id: t.id,
      name: t.name,
      rank: idx + 1,
      score: t.score,
      phasesCompleted: t.phases_completed,
      currentPhaseId: t.current_phase_id,
      shields: t.shields,
      placement: placements.get(t.id) ?? null
    })),
    recentEvents
  };
}
