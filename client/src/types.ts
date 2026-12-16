export type EventStatus = 'not_started' | 'live' | 'paused' | 'finished';

export interface SafeQuestion {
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
}

export interface SafeInvestigation {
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
}

export interface SafePhase {
  id: number;
  title: string;
  subtitle: string;
  context: string | null;
  timeLimitSec: number;
  mode?: 'standard' | 'investigation';
  status: 'locked' | 'active' | 'completed' | 'expired';
  endsAt: number | null;
  remainingMs: number | null;
  clue: { label: string; value: string } | null;
  investigation?: SafeInvestigation | null;
  questions: SafeQuestion[] | null;
}

export interface SafeTeamSnapshot {
  revision: number;
  serverTime: number;
  event: {
    name: string;
    status: EventStatus;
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
  phases: SafePhase[];
  wildcard: {
    unlocksAfterPhase: number;
    timeLimitSec: number;
    status: 'locked' | 'available' | 'active' | 'solved' | 'failed' | 'expired';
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
    status: EventStatus;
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
