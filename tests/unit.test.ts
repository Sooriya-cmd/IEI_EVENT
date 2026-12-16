import { describe, expect, it, beforeEach } from 'vitest';
import { ContentStore, checkAnswer, buildExpectedMasterCode } from '../server/content/loader.js';
import { openDatabase } from '../server/db/database.js';
import { GameEngine, GameError, pickWeightedCard, escapeCsvCell } from '../server/engine/gameEngine.js';
import type { CardConfig } from '../server/content/schema.js';

describe('Answer validation', () => {
  it('validates text answers case-insensitively with trim and NFC normalization', () => {
    const q = {
      type: 'text' as const,
      variants: {
        A: { prompt: 'p', answer: 'ALPHA', alternatives: ['Alpha-One'] },
        B: { prompt: 'p', answer: 'BETA', alternatives: [] }
      }
    };
    expect(checkAnswer(q, 'A', '  alpha  ')).toEqual({ validFormat: true, correct: true });
    expect(checkAnswer(q, 'A', 'alpha-one')).toEqual({ validFormat: true, correct: true });
    expect(checkAnswer(q, 'A', 'BETA')).toEqual({ validFormat: true, correct: false });
    expect(checkAnswer(q, 'A', '   ')).toEqual({ validFormat: false, correct: false });
  });

  it('validates number answers strictly and rejects trailing junk', () => {
    const q = {
      type: 'number' as const,
      variants: {
        A: { prompt: 'p', answer: '443', alternatives: [] },
        B: { prompt: 'p', answer: '80', alternatives: [] }
      }
    };
    expect(checkAnswer(q, 'A', '443')).toEqual({ validFormat: true, correct: true });
    expect(checkAnswer(q, 'A', '0443')).toEqual({ validFormat: true, correct: true });
    expect(checkAnswer(q, 'A', '443abc')).toEqual({ validFormat: false, correct: false });
    expect(checkAnswer(q, 'B', '80')).toEqual({ validFormat: true, correct: true });
  });

  it('validates choice answers by option id only', () => {
    const q = {
      type: 'choice' as const,
      variants: {
        A: {
          prompt: 'p',
          answer: 'opt2',
          alternatives: [],
          options: [
            { id: 'opt1', label: 'First' },
            { id: 'opt2', label: 'Second' }
          ]
        },
        B: {
          prompt: 'p',
          answer: 'opt1',
          alternatives: [],
          options: [
            { id: 'opt1', label: 'First' },
            { id: 'opt2', label: 'Second' }
          ]
        }
      }
    };
    expect(checkAnswer(q, 'A', 'opt2')).toEqual({ validFormat: true, correct: true });
    expect(checkAnswer(q, 'A', 'Second')).toEqual({ validFormat: false, correct: false });
    expect(checkAnswer(q, 'A', 'opt99')).toEqual({ validFormat: false, correct: false });
  });
});

describe('GameEngine scoring, timers, tab-protection, investigation, and bonuses', () => {
  let currentTime = 1_700_000_000_000;
  let db: ReturnType<typeof openDatabase>;
  let content: ContentStore;
  let engine: GameEngine;

  beforeEach(() => {
    currentTime = 1_700_000_000_000;
    db = openDatabase(':memory:');
    content = new ContentStore();
    engine = new GameEngine(db, content, { now: () => currentTime, rng: () => 0.1 });
    engine.startEvent('test-admin');
  });

  it('enforces single-player unique names, cooldowns, hints, and round clue unlocking', () => {
    const p1 = engine.joinOrReconnectTeam('SoloAnalyst');
    expect(() => engine.joinOrReconnectTeam('SoloAnalyst')).toThrowError(GameError);

    const wrong = engine.submitAnswer(p1.teamId, 1, 'p1q1', '999');
    expect(wrong.correct).toBe(false);
    expect(wrong.delta).toBe(-1);
    expect(wrong.score).toBe(-1);

    // Cooldown active immediately after wrong answer
    expect(() => engine.submitAnswer(p1.teamId, 1, 'p1q1', '443')).toThrowError(GameError);

    currentTime += 6000;
    const hint = engine.requestHint(p1.teamId, 1, 'p1q1');
    expect(hint.delta).toBe(-2);
    expect(hint.score).toBe(-3);

    const ok1 = engine.submitAnswer(p1.teamId, 1, 'p1q1', '443');
    expect(ok1.correct).toBe(true);
    expect(ok1.delta).toBe(5);
    expect(ok1.phaseCompleted).toBe(false);

    expect(() => engine.submitAnswer(p1.teamId, 1, 'p1q1', '443')).toThrowError(GameError);

    const ok2 = engine.submitAnswer(p1.teamId, 1, 'p1q2', '254');
    expect(ok2.phaseCompleted).toBe(true);
    expect(ok2.clueAwarded?.value).toBe('443');
  });

  it('enforces tab-switch lock, deduplication, and one-time expiring auth codes', () => {
    const p1 = engine.joinOrReconnectTeam('TabPlayer');
    const v1 = engine.recordTabViolation(p1.teamId, 'visibilitychange');
    expect(v1.locked).toBe(true);
    expect(v1.violationNumber).toBe(1);
    expect(v1.deduplicated).toBe(false);

    // Duplicate blur within 3s is deduplicated
    const vDup = engine.recordTabViolation(p1.teamId, 'window_blur');
    expect(vDup.deduplicated).toBe(true);
    expect(vDup.violationNumber).toBe(1);

    // Gameplay blocked while locked
    expect(() => engine.submitAnswer(p1.teamId, 1, 'p1q1', '443')).toThrowError(GameError);

    const auth = engine.generateTabAuthCode(p1.teamId, 'admin', 60);
    expect(() => engine.verifyTabAuthCode(p1.teamId, 'WRONGCODE')).toThrowError(GameError);

    const unlocked = engine.verifyTabAuthCode(p1.teamId, auth.code);
    expect(unlocked.unlocked).toBe(true);

    // Reusing same code fails
    expect(() => engine.verifyTabAuthCode(p1.teamId, auth.code)).toThrowError(GameError);

    // Gameplay works again
    const ok = engine.submitAnswer(p1.teamId, 1, 'p1q1', '443');
    expect(ok.correct).toBe(true);
  });

  it('supports admin time adjustments (add, reduce, set) without negative time', () => {
    const p1 = engine.joinOrReconnectTeam('TimePlayer');
    const adjAdd = engine.adjustPlayerTime(p1.teamId, 'add', 120, 'extra time', 'admin');
    expect(adjAdd.newRemainingSec).toBe(600);

    const adjReduce = engine.adjustPlayerTime(p1.teamId, 'reduce', 700, 'clamp zero', 'admin');
    expect(adjReduce.newRemainingSec).toBe(0);

    const adjSet = engine.adjustPlayerTime(p1.teamId, 'set', 300, 'manual set', 'admin');
    expect(adjSet.newRemainingSec).toBe(300);
  });

  it('evaluates Phase 5 AI Forensics investigation with partial scoring and clue unlock', () => {
    const p1 = engine.joinOrReconnectTeam('Investigator');
    engine.startPhaseForAllOrTeam(5, p1.teamId, 'admin');

    const analysis = engine.analyzeInvestigationEvidence(p1.teamId, 5, 'ev2');
    expect(analysis.queriesUsed).toBe(1);

    // Partial submission (below 80 threshold)
    const partial = engine.submitInvestigationReport(p1.teamId, 5, {
      rootCauseId: 'rc_ransomware',
      rootCauseEvidenceIds: [],
      claims: {
        claim_1: 'CONTRADICTED BY EVIDENCE',
        claim_2: 'CONTRADICTED BY EVIDENCE',
        claim_3: 'SUPPORTED BY EVIDENCE',
        claim_4: 'CONTRADICTED BY EVIDENCE',
        claim_5: 'SUPPORTED BY EVIDENCE'
      },
      timelineOrder: ['tl_1', 'tl_2', 'tl_3', 'tl_4', 'tl_5'],
      promptInjectionEvidenceId: 'ev1',
      promptInjectionReasonId: 'pi_benign',
      correctiveActionId: 'ca_shutdown_net'
    });
    expect(partial.passed).toBe(false);
    expect(partial.score).toBe(40);
    expect(partial.clueAwarded).toBeNull();

    // Full accurate submission
    const full = engine.submitInvestigationReport(p1.teamId, 5, {
      rootCauseId: 'rc_config',
      rootCauseEvidenceIds: ['ev2', 'ev4'],
      claims: {
        claim_1: 'CONTRADICTED BY EVIDENCE',
        claim_2: 'CONTRADICTED BY EVIDENCE',
        claim_3: 'CONTRADICTED BY EVIDENCE',
        claim_4: 'CONTRADICTED BY EVIDENCE',
        claim_5: 'SUPPORTED BY EVIDENCE'
      },
      timelineOrder: ['tl_1', 'tl_2', 'tl_3', 'tl_4', 'tl_5'],
      promptInjectionEvidenceId: 'ev7',
      promptInjectionReasonId: 'pi_untrusted',
      correctiveActionId: 'ca_restore_pool'
    });
    expect(full.passed).toBe(true);
    expect(full.score).toBe(100);
    expect(full.clueAwarded?.value).toBe('20');

    // Reset clears investigation state, submissions, and tab lock/violations
    engine.recordTabViolation(p1.teamId, 'visibilitychange');
    engine.resetTeam(p1.teamId, 'admin');
    const invAfter = db.prepare('SELECT * FROM investigation_state WHERE team_id = ?').get(p1.teamId);
    const subAfter = db.prepare('SELECT * FROM investigation_submissions WHERE team_id = ?').get(p1.teamId);
    const teamAfter = db.prepare('SELECT tab_locked, tab_violations FROM teams WHERE id = ?').get(p1.teamId) as {
      tab_locked: number;
      tab_violations: number;
    };
    expect(invAfter).toBeUndefined();
    expect(subAfter).toBeUndefined();
    expect(teamAfter.tab_locked).toBe(0);
    expect(teamAfter.tab_violations).toBe(0);
  });

  it('pauses, resumes from remaining duration, and expires timers atomically', () => {
    const t1 = engine.joinOrReconnectTeam('Timer Player');
    currentTime += 100_000;
    engine.pauseEvent('admin');

    const pausedRow = db.prepare('SELECT * FROM team_phases WHERE team_id = ? AND phase_id = 1').get(t1.teamId) as {
      remaining_ms: number;
      ends_at: number | null;
    };
    expect(pausedRow.remaining_ms).toBe(380_000);
    expect(pausedRow.ends_at).toBeNull();

    currentTime += 500_000;
    expect(engine.processExpiredTimers().changed).toBe(false);

    engine.resumeEvent('admin');
    currentTime += 381_000;
    const exp = engine.processExpiredTimers();
    expect(exp.changed).toBe(true);
    expect(() => engine.submitAnswer(t1.teamId, 1, 'p1q1', '443')).toThrowError(GameError);
  });

  it('enforces sabotage/steal 10-pt loss cap and shield consumption', () => {
    const pA = engine.joinOrReconnectTeam('Player A');
    const pB = engine.joinOrReconnectTeam('Player B');

    engine.adjustTeamScore(pB.teamId, 20, 'setup', 'admin');
    engine.adjustTeamScore(pA.teamId, 5, 'setup', 'admin');

    for (let i = 0; i < 3; i++) {
      db.prepare(`UPDATE wildcard_state SET status = 'solved', drawn_card_id = 'sabotage', card_resolved = 0 WHERE team_id = ?`).run(
        pA.teamId
      );
      engine.applySabotageTarget(pA.teamId, pB.teamId);
    }
    const bRow = db.prepare('SELECT score, sabotage_steal_loss FROM teams WHERE id = ?').get(pB.teamId) as {
      score: number;
      sabotage_steal_loss: number;
    };
    expect(bRow.sabotage_steal_loss).toBe(10);
    expect(bRow.score).toBe(10);

    db.prepare('UPDATE teams SET shields = 1 WHERE id = ?').run(pB.teamId);
    db.prepare(`UPDATE wildcard_state SET status = 'solved', drawn_card_id = 'sabotage', card_resolved = 0 WHERE team_id = ?`).run(
      pA.teamId
    );
    const blocked = engine.applySabotageTarget(pA.teamId, pB.teamId);
    expect(blocked.effectSummary).toContain('Shield blocked');
  });

  it('builds variant-specific master code and awards atomic 1st/2nd bonuses', () => {
    const { questions } = content.get();
    expect(buildExpectedMasterCode(questions, 'A')).toBe('443-0000-10-13-20');
    expect(buildExpectedMasterCode(questions, 'B')).toBe('80-1111-15-11-20');

    const t1 = engine.joinOrReconnectTeam('First');
    const t2 = engine.joinOrReconnectTeam('Second');

    db.prepare('UPDATE teams SET phases_completed = 5 WHERE id IN (?, ?)').run(t1.teamId, t2.teamId);

    const r1 = engine.submitMasterCode(t1.teamId, '443-0000-10-13-20');
    expect(r1.correct).toBe(true);
    expect(r1.placement).toBe(1);
    expect(r1.bonus).toBe(10);

    const r2 = engine.submitMasterCode(t2.teamId, '443-0000-10-13-20');
    expect(r2.correct).toBe(true);
    expect(r2.placement).toBe(2);
    expect(r2.bonus).toBe(7);

    expect(() => engine.submitMasterCode(t1.teamId, '443-0000-10-13-20')).toThrowError(GameError);
  });

  it('pickWeightedCard and escapeCsvCell work deterministically', () => {
    const cards: CardConfig[] = [
      { id: 'c1', label: 'C1', effect: 'gain', value: 5, weight: 1 },
      { id: 'c2', label: 'C2', effect: 'lose', value: 3, weight: 3 }
    ];
    expect(pickWeightedCard(cards, () => 0.1).id).toBe('c1');
    expect(pickWeightedCard(cards, () => 0.5).id).toBe('c2');
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
  });
});
