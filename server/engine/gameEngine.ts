import crypto from 'node:crypto';
import {
  ContentStore,
  buildExpectedMasterCode,
  checkAnswer,
  getPhaseClueValue
} from '../content/loader.js';
import type { CardConfig, VariantKey } from '../content/schema.js';
import { type AppDatabase, withRetry } from '../db/database.js';

export type EventStatus = 'not_started' | 'live' | 'paused' | 'finished';

export interface EventStateRow {
  id: number;
  status: EventStatus;
  board_frozen: number;
  revision: number;
  started_at: number | null;
  paused_at: number | null;
  finished_at: number | null;
  updated_at: number;
}

export interface TeamRow {
  id: string;
  name: string;
  name_lower: string;
  variant: VariantKey;
  token_hash: string;
  device_code: string;
  score: number;
  score_reached_at: number;
  phases_completed: number;
  current_phase_id: number | null;
  shields: number;
  sabotage_steal_loss: number;
  is_reset: number;
  tab_locked: number;
  tab_violations: number;
  last_violation_at: number | null;
  password_hash: string;
  password_digest: string | null;
  event_completed: number;
  created_at: number;
}

export interface TeamPhaseRow {
  team_id: string;
  phase_id: number;
  status: 'locked' | 'active' | 'completed' | 'expired';
  started_at: number | null;
  ends_at: number | null;
  remaining_ms: number | null;
  completed_at: number | null;
  completion_duration_ms: number | null;
  clue_awarded: number;
}

export interface QuestionAttemptRow {
  team_id: string;
  phase_id: number;
  question_id: string;
  is_correct: number;
  wrong_count: number;
  last_wrong_at: number | null;
  hints_used: number;
  solved_at: number | null;
}

export interface WildcardRow {
  team_id: string;
  status: 'locked' | 'available' | 'active' | 'solved' | 'failed' | 'expired';
  started_at: number | null;
  ends_at: number | null;
  remaining_ms: number | null;
  wrong_count: number;
  last_wrong_at: number | null;
  drawn_card_id: string | null;
  card_resolved: number;
  target_team_id: string | null;
  effect_summary: string | null;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function generateUniquePassword(db: AppDatabase): { plain: string; digest: string } {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(8);
    let pw = '';
    for (let i = 0; i < 8; i++) {
      pw += alphabet[bytes[i] % alphabet.length];
    }
    const digest = hashToken(pw);
    const exists = db.prepare('SELECT id FROM teams WHERE password_digest = ?').get(digest);
    if (!exists) return { plain: pw, digest };
  }
  throw new GameError('Failed to generate unique team password.', 500, 'PASSWORD_GEN_FAILED');
}

export function pickWeightedCard(cards: CardConfig[], rng: () => number = Math.random): CardConfig {
  const totalWeight = cards.reduce((sum, c) => sum + c.weight, 0);
  let roll = rng() * totalWeight;
  for (const card of cards) {
    roll -= card.weight;
    if (roll <= 0) return card;
  }
  return cards[cards.length - 1];
}

export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export class GameError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 400, code = 'GAME_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class GameEngine {
  private db: AppDatabase;
  private content: ContentStore;
  private nowFn: () => number;
  private rngFn: () => number;

  constructor(
    db: AppDatabase,
    content: ContentStore,
    opts?: { now?: () => number; rng?: () => number }
  ) {
    this.db = db;
    this.content = content;
    this.nowFn = opts?.now ?? (() => Date.now());
    this.rngFn = opts?.rng ?? Math.random;
  }

  private now(): number {
    return this.nowFn();
  }

  getEventState(): EventStateRow {
    return this.db.prepare('SELECT * FROM event_state WHERE id = 1').get() as EventStateRow;
  }

  private bumpRevision(ts: number): number {
    this.db.prepare('UPDATE event_state SET revision = revision + 1, updated_at = ? WHERE id = 1').run(ts);
    return (this.db.prepare('SELECT revision FROM event_state WHERE id = 1').get() as { revision: number }).revision;
  }

  private recordScoreChange(
    team: TeamRow,
    delta: number,
    reasonType: string,
    reasonDetail: string,
    actor = 'system',
    metadata?: Record<string, unknown>
  ): number {
    const ts = this.now();
    const scoreBefore = team.score;
    const scoreAfter = scoreBefore + delta;
    if (delta !== 0) {
      this.db
        .prepare('UPDATE teams SET score = ?, score_reached_at = ? WHERE id = ?')
        .run(scoreAfter, ts, team.id);
      team.score = scoreAfter;
      team.score_reached_at = ts;
    }
    this.db
      .prepare(
        `INSERT INTO score_ledger (team_id, delta, score_before, score_after, reason_type, reason_detail, actor, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(team.id, delta, scoreBefore, scoreAfter, reasonType, reasonDetail, actor, metadata ? JSON.stringify(metadata) : null, ts);
    return scoreAfter;
  }

  private addActivity(teamId: string | null, teamName: string | null, eventType: string, message: string): void {
    this.db
      .prepare('INSERT INTO activity_feed (team_id, team_name, event_type, message, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(teamId, teamName, eventType, message, this.now());
  }

  registerTeamWithPassword(
    rawName: string,
    customPassword?: string
  ): { teamId: string; teamName: string; password: string; variant: VariantKey } {
    const name = rawName.trim();
    if (name.length < 2 || name.length > 32) {
      throw new GameError('Team name must be between 2 and 32 characters.', 400, 'INVALID_NAME');
    }
    const nameLower = name.toLowerCase();
    const { questions } = this.content.get();

    return withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const existing = this.db.prepare('SELECT id FROM teams WHERE name_lower = ?').get(nameLower) as { id: string } | undefined;
        if (existing) {
          throw new GameError('Team name already exists.', 409, 'PLAYER_EXISTS');
        }

        let plainPassword: string;
        let digest: string;
        if (customPassword && customPassword.trim()) {
          plainPassword = customPassword.trim();
          if (plainPassword.length < 4 || plainPassword.length > 64) {
            throw new GameError('Team password must be between 4 and 64 characters.', 400, 'INVALID_PASSWORD');
          }
          digest = hashToken(plainPassword);
          const dupPw = this.db.prepare('SELECT id FROM teams WHERE password_digest = ?').get(digest);
          if (dupPw) {
            throw new GameError('That password is already assigned to another team.', 409, 'DUPLICATE_PASSWORD');
          }
        } else {
          const gen = generateUniquePassword(this.db);
          plainPassword = gen.plain;
          digest = gen.digest;
        }

        const passwordHash = hashPasswordScrypt(plainPassword);
        const teamId = crypto.randomUUID();
        const rawToken = crypto.randomBytes(24).toString('hex');
        const tokenHash = hashToken(rawToken);
        const variant: VariantKey = this.rngFn() < 0.5 ? 'A' : 'B';

        const event = this.getEventState();
        const firstPhase = questions.phases[0];
        const autoStartFirst = event.status === 'live' && firstPhase;

        this.db
          .prepare(
            `INSERT INTO teams (id, name, name_lower, variant, token_hash, device_code, password_hash, password_digest, event_completed, score, score_reached_at, phases_completed, current_phase_id, shields, sabotage_steal_loss, is_reset, created_at)
             VALUES (?, ?, ?, ?, ?, '', ?, ?, 0, 0, ?, 0, ?, 0, 0, 0, ?)`
          )
          .run(teamId, name, nameLower, variant, tokenHash, passwordHash, digest, ts, autoStartFirst ? firstPhase.id : null, ts);

        for (let i = 0; i < questions.phases.length; i++) {
          const p = questions.phases[i];
          const isFirstActive = autoStartFirst && i === 0;
          this.db
            .prepare(
              `INSERT INTO team_phases (team_id, phase_id, status, started_at, ends_at, remaining_ms, completed_at, clue_awarded)
               VALUES (?, ?, ?, ?, ?, NULL, NULL, 0)`
            )
            .run(
              teamId,
              p.id,
              isFirstActive ? 'active' : 'locked',
              isFirstActive ? ts : null,
              isFirstActive ? ts + p.timeLimitSec * 1000 : null
            );
        }

        const wildcardStatus = questions.wildcard.unlocksAfterPhase === 0 ? 'available' : 'locked';
        this.db
          .prepare(
            `INSERT INTO wildcard_state (team_id, status, started_at, ends_at, remaining_ms, wrong_count, last_wrong_at, drawn_card_id, card_resolved, target_team_id, effect_summary)
             VALUES (?, ?, NULL, NULL, NULL, 0, NULL, NULL, 0, NULL, NULL)`
          )
          .run(teamId, wildcardStatus);

        this.addActivity(teamId, name, 'join', `${name} registered for Operation Blackout`);
        this.bumpRevision(ts);

        return { teamId, teamName: name, password: plainPassword, variant };
      })()
    );
  }

  loginTeamWithPassword(rawName: string, rawPassword: string): { teamId: string; teamToken: string } {
    const name = rawName.trim();
    const password = rawPassword.trim();
    if (!name || !password) {
      throw new GameError('Team name and unique team password are required.', 400, 'VALIDATION_ERROR');
    }
    const nameLower = name.toLowerCase();

    return withRetry(() =>
      this.db.transaction(() => {
        const team = this.db.prepare('SELECT * FROM teams WHERE name_lower = ? AND is_reset = 0').get(nameLower) as
          | TeamRow
          | undefined;
        if (!team || !team.password_hash || !verifyPasswordScrypt(password, team.password_hash)) {
          throw new GameError('Invalid team name or team password.', 401, 'INVALID_CREDENTIALS');
        }
        if (team.event_completed) {
          throw new GameError(
            'Your team has already completed the event. Contact the organizer to reopen access.',
            403,
            'EVENT_COMPLETED'
          );
        }

        const ts = this.now();
        const rawToken = crypto.randomBytes(24).toString('hex');
        const tokenHash = hashToken(rawToken);
        this.db.prepare('INSERT INTO team_sessions (token_hash, team_id, created_at) VALUES (?, ?, ?)').run(tokenHash, team.id, ts);

        return { teamId: team.id, teamToken: rawToken };
      })()
    );
  }

  resetTeamPassword(teamId: string, adminId: string, customPassword?: string): { teamName: string; password: string } {
    return withRetry(() =>
      this.db.transaction(() => {
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Team not found.', 404, 'TEAM_NOT_FOUND');

        let plainPassword: string;
        let digest: string;
        if (customPassword && customPassword.trim()) {
          plainPassword = customPassword.trim();
          if (plainPassword.length < 4 || plainPassword.length > 64) {
            throw new GameError('Team password must be between 4 and 64 characters.', 400, 'INVALID_PASSWORD');
          }
          digest = hashToken(plainPassword);
          const dupPw = this.db.prepare('SELECT id FROM teams WHERE password_digest = ? AND id != ?').get(digest, teamId);
          if (dupPw) {
            throw new GameError('That password is already assigned to another team.', 409, 'DUPLICATE_PASSWORD');
          }
        } else {
          const gen = generateUniquePassword(this.db);
          plainPassword = gen.plain;
          digest = gen.digest;
        }

        const passwordHash = hashPasswordScrypt(plainPassword);
        this.db
          .prepare('UPDATE teams SET password_hash = ?, password_digest = ? WHERE id = ?')
          .run(passwordHash, digest, teamId);
        this.recordScoreChange(team, 0, 'admin_password_reset', 'Admin reset team password', adminId);
        this.bumpRevision(this.now());

        return { teamName: team.name, password: plainPassword };
      })()
    );
  }

  reopenCompletedTeam(teamId: string, adminId: string): void {
    withRetry(() =>
      this.db.transaction(() => {
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Team not found.', 404, 'TEAM_NOT_FOUND');
        this.db.prepare('UPDATE teams SET event_completed = 0 WHERE id = ?').run(teamId);
        this.recordScoreChange(team, 0, 'admin_reopen', 'Admin reopened completed team access', adminId);
        this.bumpRevision(this.now());
      })()
    );
  }

  joinOrReconnectTeam(rawName: string): { teamId: string; teamToken: string; deviceCode: string; created: boolean } {
    const reg = this.registerTeamWithPassword(rawName);
    const login = this.loginTeamWithPassword(reg.teamName, reg.password);
    return { teamId: reg.teamId, teamToken: login.teamToken, deviceCode: '', created: true };
  }

  getTeamByToken(rawToken: string): (TeamRow & { device_code: string }) | null {
    if (!rawToken) return null;
    const h = hashToken(rawToken);
    const session = this.db.prepare('SELECT team_id FROM team_sessions WHERE token_hash = ?').get(h) as { team_id: string } | undefined;
    if (session) {
      return (this.db.prepare('SELECT * FROM teams WHERE id = ?').get(session.team_id) as (TeamRow & { device_code: string }) | undefined) ?? null;
    }
    return (this.db.prepare('SELECT * FROM teams WHERE token_hash = ?').get(h) as (TeamRow & { device_code: string }) | undefined) ?? null;
  }

  /**
   * Process any expired timers across active team phases and wildcards.
   * Safe to call on every tick and before any team action.
   */
  processExpiredTimers(): { changed: boolean; expiredTeamIds: string[] } {
    const event = this.getEventState();
    if (event.status !== 'live') {
      return { changed: false, expiredTeamIds: [] };
    }

    const ts = this.now();
    const { questions } = this.content.get();

    return withRetry(() =>
      this.db.transaction(() => {
        const expiredTeamIds: string[] = [];
        const expiredPhases = this.db
          .prepare(`SELECT * FROM team_phases WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?`)
          .all(ts) as TeamPhaseRow[];

        for (const tp of expiredPhases) {
          this.db
            .prepare(`UPDATE team_phases SET status = 'expired', remaining_ms = 0 WHERE team_id = ? AND phase_id = ? AND status = 'active'`)
            .run(tp.team_id, tp.phase_id);

          const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(tp.team_id) as TeamRow | undefined;
          if (team) {
            const idx = questions.phases.findIndex((p) => p.id === tp.phase_id);
            const nextPhase = idx >= 0 && idx + 1 < questions.phases.length ? questions.phases[idx + 1] : null;
            if (nextPhase) {
              this.db
                .prepare(
                  `UPDATE team_phases SET status = 'active', started_at = ?, ends_at = ?, remaining_ms = NULL
                   WHERE team_id = ? AND phase_id = ? AND status = 'locked'`
                )
                .run(ts, ts + nextPhase.timeLimitSec * 1000, team.id, nextPhase.id);
              this.db.prepare('UPDATE teams SET current_phase_id = ? WHERE id = ?').run(nextPhase.id, team.id);
            } else {
              this.db.prepare('UPDATE teams SET current_phase_id = NULL WHERE id = ?').run(team.id);
            }
            this.addActivity(team.id, team.name, 'phase_expired', `${team.name} timed out on Layer ${tp.phase_id}`);
            expiredTeamIds.push(team.id);
          }
        }

        const expiredWildcards = this.db
          .prepare(`SELECT * FROM wildcard_state WHERE status = 'active' AND ends_at IS NOT NULL AND ends_at <= ?`)
          .all(ts) as WildcardRow[];

        for (const wc of expiredWildcards) {
          this.db
            .prepare(`UPDATE wildcard_state SET status = 'expired', remaining_ms = 0 WHERE team_id = ? AND status = 'active'`)
            .run(wc.team_id);
          expiredTeamIds.push(wc.team_id);
        }

        if (expiredTeamIds.length > 0) {
          this.bumpRevision(ts);
        }

        return { changed: expiredTeamIds.length > 0, expiredTeamIds };
      })()
    );
  }

  assertPlayerCanCompile(teamId: string): void {
    this.assertCanAct(teamId);
  }

  private assertCanAct(teamId: string): { event: EventStateRow; team: TeamRow } {
    this.processExpiredTimers();
    const event = this.getEventState();
    if (event.board_frozen) {
      throw new GameError('Operation frozen by administrator.', 423, 'BOARD_FROZEN');
    }
    if (event.status === 'not_started') {
      throw new GameError('Event has not started yet.', 409, 'EVENT_NOT_STARTED');
    }
    if (event.status === 'paused') {
      throw new GameError('Event is currently paused.', 409, 'EVENT_PAUSED');
    }
    if (event.status === 'finished') {
      throw new GameError('Event has finished.', 409, 'EVENT_FINISHED');
    }
    const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
    if (!team) {
      throw new GameError('Player not found.', 404, 'TEAM_NOT_FOUND');
    }
    if (team.tab_locked) {
      throw new GameError(
        'Session temporarily locked due to tab-switch violation. Enter an administrator authorization code to continue.',
        423,
        'TAB_LOCKED'
      );
    }
    return { event, team };
  }

  submitAnswer(
    teamId: string,
    phaseId: number,
    questionId: string,
    answerRaw: string
  ): {
    correct: boolean;
    delta: number;
    score: number;
    phaseCompleted: boolean;
    clueAwarded: { label: string; value: string } | null;
    cooldownRemainingSec: number;
  } {
    const { questions, config } = this.content.get();
    const phase = questions.phases.find((p) => p.id === phaseId);
    if (!phase) {
      throw new GameError('Phase not found.', 404, 'PHASE_NOT_FOUND');
    }
    const question = phase.questions.find((q) => q.id === questionId);
    if (!question) {
      throw new GameError('Question not found.', 404, 'QUESTION_NOT_FOUND');
    }

    return withRetry(() =>
      this.db.transaction(() => {
        const { team } = this.assertCanAct(teamId);
        const tp = this.db
          .prepare('SELECT * FROM team_phases WHERE team_id = ? AND phase_id = ?')
          .get(teamId, phaseId) as TeamPhaseRow | undefined;

        if (!tp || tp.status !== 'active') {
          throw new GameError('This phase is not currently active for your team.', 403, 'PHASE_NOT_ACTIVE');
        }

        const ts = this.now();
        let attempt = this.db
          .prepare('SELECT * FROM question_attempts WHERE team_id = ? AND question_id = ?')
          .get(teamId, questionId) as QuestionAttemptRow | undefined;

        if (!attempt) {
          this.db
            .prepare(
              `INSERT INTO question_attempts (team_id, phase_id, question_id, is_correct, wrong_count, last_wrong_at, hints_used, solved_at)
               VALUES (?, ?, ?, 0, 0, NULL, 0, NULL)`
            )
            .run(teamId, phaseId, questionId);
          attempt = this.db
            .prepare('SELECT * FROM question_attempts WHERE team_id = ? AND question_id = ?')
            .get(teamId, questionId) as QuestionAttemptRow;
        }

        if (attempt.is_correct) {
          throw new GameError('Question already solved.', 409, 'ALREADY_SOLVED');
        }

        if (attempt.last_wrong_at && config.wrongAnswerCooldownSec > 0) {
          const elapsedMs = ts - attempt.last_wrong_at;
          const cooldownMs = config.wrongAnswerCooldownSec * 1000;
          if (elapsedMs < cooldownMs) {
            const remaining = Math.ceil((cooldownMs - elapsedMs) / 1000);
            throw new GameError(`Cooldown active. Wait ${remaining}s before trying again.`, 429, 'COOLDOWN_ACTIVE');
          }
        }

        const check = checkAnswer(question, team.variant, answerRaw);
        if (!check.validFormat) {
          throw new GameError(
            question.type === 'number' ? 'Please enter a valid number.' : 'Invalid answer format.',
            400,
            'INVALID_FORMAT'
          );
        }

        if (!check.correct) {
          const delta = Math.max(0, config.scoring.wrong);
          this.db
            .prepare('UPDATE question_attempts SET wrong_count = wrong_count + 1, last_wrong_at = ? WHERE team_id = ? AND question_id = ?')
            .run(ts, teamId, questionId);
          const newScore = this.recordScoreChange(team, delta, 'wrong_answer', `Wrong answer on ${questionId}`);
          this.bumpRevision(ts);
          return {
            correct: false,
            delta,
            score: newScore,
            phaseCompleted: false,
            clueAwarded: null,
            cooldownRemainingSec: config.wrongAnswerCooldownSec
          };
        }

        // Correct answer!
        this.db
          .prepare('UPDATE question_attempts SET is_correct = 1, solved_at = ? WHERE team_id = ? AND question_id = ?')
          .run(ts, teamId, questionId);
        const delta = config.scoring.correct;
        let newScore = this.recordScoreChange(team, delta, 'correct_answer', `Solved ${questionId}`);

        // Check if all questions in this phase are now solved
        const solvedCount = (
          this.db
            .prepare('SELECT COUNT(*) as cnt FROM question_attempts WHERE team_id = ? AND phase_id = ? AND is_correct = 1')
            .get(teamId, phaseId) as { cnt: number }
        ).cnt;

        let phaseCompleted = false;
        let clueAwarded: { label: string; value: string } | null = null;

        if (solvedCount >= phase.questions.length && !tp.clue_awarded) {
          phaseCompleted = true;
          const elapsedDurationMs = tp.started_at != null ? Math.max(0, ts - tp.started_at) : 0;
          this.db
            .prepare(
              `UPDATE team_phases
               SET status = 'completed',
                   completed_at = COALESCE(completed_at, ?),
                   completion_duration_ms = COALESCE(completion_duration_ms, ?),
                   clue_awarded = 1
               WHERE team_id = ? AND phase_id = ?`
            )
            .run(ts, elapsedDurationMs, teamId, phaseId);
          this.db
            .prepare('UPDATE teams SET phases_completed = phases_completed + 1 WHERE id = ?')
            .run(teamId);

          clueAwarded = {
            label: phase.clue.label,
            value: getPhaseClueValue(phase, team.variant)
          };

          // Unlock wildcard if configured after this phase
          if (questions.wildcard.unlocksAfterPhase === phaseId) {
            this.db
              .prepare(`UPDATE wildcard_state SET status = 'available' WHERE team_id = ? AND status = 'locked'`)
              .run(teamId);
          }

          // Unlock next phase
          const idx = questions.phases.findIndex((p) => p.id === phaseId);
          const nextPhase = idx >= 0 && idx + 1 < questions.phases.length ? questions.phases[idx + 1] : null;
          if (nextPhase) {
            this.db
              .prepare(
                `UPDATE team_phases SET status = 'active', started_at = ?, ends_at = ?, remaining_ms = NULL
                 WHERE team_id = ? AND phase_id = ? AND status = 'locked'`
              )
              .run(ts, ts + nextPhase.timeLimitSec * 1000, teamId, nextPhase.id);
            this.db.prepare('UPDATE teams SET current_phase_id = ? WHERE id = ?').run(nextPhase.id, teamId);
          } else {
            this.db.prepare('UPDATE teams SET current_phase_id = NULL WHERE id = ?').run(teamId);
          }

          this.addActivity(team.id, team.name, 'phase_cleared', `${team.name} breached Layer ${phase.id}: ${phase.title}`);
        }

        this.bumpRevision(ts);
        return {
          correct: true,
          delta,
          score: newScore,
          phaseCompleted,
          clueAwarded,
          cooldownRemainingSec: 0
        };
      })()
    );
  }

  requestHint(
    teamId: string,
    phaseId: number,
    questionId: string
  ): { hintIndex: number; hintText: string; delta: number; score: number } {
    const { questions, config } = this.content.get();
    const phase = questions.phases.find((p) => p.id === phaseId);
    if (!phase) throw new GameError('Phase not found.', 404, 'PHASE_NOT_FOUND');
    const question = phase.questions.find((q) => q.id === questionId);
    if (!question) throw new GameError('Question not found.', 404, 'QUESTION_NOT_FOUND');

    return withRetry(() =>
      this.db.transaction(() => {
        const { team } = this.assertCanAct(teamId);
        const tp = this.db
          .prepare('SELECT * FROM team_phases WHERE team_id = ? AND phase_id = ?')
          .get(teamId, phaseId) as TeamPhaseRow | undefined;
        if (!tp || tp.status !== 'active') {
          throw new GameError('Phase is not active.', 403, 'PHASE_NOT_ACTIVE');
        }

        const ts = this.now();
        let attempt = this.db
          .prepare('SELECT * FROM question_attempts WHERE team_id = ? AND question_id = ?')
          .get(teamId, questionId) as QuestionAttemptRow | undefined;

        if (!attempt) {
          this.db
            .prepare(
              `INSERT INTO question_attempts (team_id, phase_id, question_id, is_correct, wrong_count, last_wrong_at, hints_used, solved_at)
               VALUES (?, ?, ?, 0, 0, NULL, 0, NULL)`
            )
            .run(teamId, phaseId, questionId);
          attempt = this.db
            .prepare('SELECT * FROM question_attempts WHERE team_id = ? AND question_id = ?')
            .get(teamId, questionId) as QuestionAttemptRow;
        }

        if (attempt.is_correct) {
          throw new GameError('Question is already solved.', 409, 'ALREADY_SOLVED');
        }
        if (attempt.hints_used >= question.hints.length) {
          throw new GameError('No more hints available for this question.', 400, 'NO_HINTS_LEFT');
        }

        const hintIndex = attempt.hints_used;
        const hintText = question.hints[hintIndex];
        const delta = -config.scoring.hintPenalty;

        this.db
          .prepare('UPDATE question_attempts SET hints_used = hints_used + 1 WHERE team_id = ? AND question_id = ?')
          .run(teamId, questionId);

        const newScore = this.recordScoreChange(team, delta, 'hint_used', `Hint #${hintIndex + 1} on ${questionId}`);
        this.bumpRevision(ts);

        return { hintIndex, hintText, delta, score: newScore };
      })()
    );
  }

  openWildcard(teamId: string): WildcardRow {
    const { questions } = this.content.get();
    return withRetry(() =>
      this.db.transaction(() => {
        this.assertCanAct(teamId);
        const wc = this.db.prepare('SELECT * FROM wildcard_state WHERE team_id = ?').get(teamId) as WildcardRow | undefined;
        if (!wc) throw new GameError('Wildcard state missing.', 404);
        if (wc.status === 'active') return wc;
        if (wc.status !== 'available') {
          throw new GameError('Wildcard is not available to open.', 409, 'WILDCARD_UNAVAILABLE');
        }
        const ts = this.now();
        const endsAt = ts + questions.wildcard.timeLimitSec * 1000;
        this.db
          .prepare(`UPDATE wildcard_state SET status = 'active', started_at = ?, ends_at = ?, remaining_ms = NULL WHERE team_id = ?`)
          .run(ts, endsAt, teamId);
        this.bumpRevision(ts);
        return this.db.prepare('SELECT * FROM wildcard_state WHERE team_id = ?').get(teamId) as WildcardRow;
      })()
    );
  }

  submitWildcard(
    teamId: string,
    answerRaw: string
  ): {
    correct: boolean;
    delta: number;
    score: number;
    drawnCard: CardConfig | null;
    requiresTarget: boolean;
    effectSummary: string | null;
  } {
    const { questions, config } = this.content.get();
    return withRetry(() =>
      this.db.transaction(() => {
        const { team } = this.assertCanAct(teamId);
        const wc = this.db.prepare('SELECT * FROM wildcard_state WHERE team_id = ?').get(teamId) as WildcardRow | undefined;
        if (!wc || wc.status !== 'active') {
          throw new GameError('Wildcard is not currently active.', 403, 'WILDCARD_NOT_ACTIVE');
        }

        const ts = this.now();
        const check = checkAnswer(
          { type: questions.wildcard.type, variants: questions.wildcard.variants },
          team.variant,
          answerRaw
        );
        if (!check.validFormat) {
          throw new GameError('Invalid wildcard answer format.', 400, 'INVALID_FORMAT');
        }

        if (!check.correct) {
          const delta = config.scoring.wildcardWrong;
          this.db
            .prepare(`UPDATE wildcard_state SET status = 'failed', wrong_count = wrong_count + 1, last_wrong_at = ? WHERE team_id = ?`)
            .run(ts, teamId);
          const newScore = this.recordScoreChange(team, delta, 'wildcard_wrong', 'Incorrect wildcard submission');
          this.addActivity(team.id, team.name, 'wildcard_fail', `${team.name} failed the Wildcard challenge (${delta} pts)`);
          this.bumpRevision(ts);
          return {
            correct: false,
            delta,
            score: newScore,
            drawnCard: null,
            requiresTarget: false,
            effectSummary: null
          };
        }

        // Solved! Draw weighted card once
        const drawnCard = pickWeightedCard(config.cards, this.rngFn);
        this.db
          .prepare(`UPDATE wildcard_state SET status = 'solved', drawn_card_id = ? WHERE team_id = ?`)
          .run(drawnCard.id, teamId);

        if (drawnCard.effect === 'target_lose') {
          // Check if any eligible opponent exists
          const opponents = this.db
            .prepare('SELECT * FROM teams WHERE id != ? AND is_reset = 0')
            .all(teamId) as TeamRow[];
          if (opponents.length === 0) {
            const summary = 'Sabotage drawn, but no opposing teams exist. Effect fizzled.';
            this.db
              .prepare('UPDATE wildcard_state SET card_resolved = 1, effect_summary = ? WHERE team_id = ?')
              .run(summary, teamId);
            this.addActivity(team.id, team.name, 'card_draw', `${team.name} drew SABOTAGE (fizzled — no targets)`);
            this.bumpRevision(ts);
            return {
              correct: true,
              delta: 0,
              score: team.score,
              drawnCard,
              requiresTarget: false,
              effectSummary: summary
            };
          }
          // Wait for team to select target
          this.addActivity(team.id, team.name, 'card_draw', `${team.name} solved Wildcard and drew ${drawnCard.label.toUpperCase()}!`);
          this.bumpRevision(ts);
          return {
            correct: true,
            delta: 0,
            score: team.score,
            drawnCard,
            requiresTarget: true,
            effectSummary: null
          };
        }

        // Resolve non-targeted card immediately
        const summary = this.resolveCardEffect(team, drawnCard, null);
        this.bumpRevision(ts);
        return {
          correct: true,
          delta: 0,
          score: team.score,
          drawnCard,
          requiresTarget: false,
          effectSummary: summary
        };
      })()
    );
  }

  applySabotageTarget(teamId: string, targetTeamId: string): { effectSummary: string; drawnCard: CardConfig } {
    const { config } = this.content.get();
    return withRetry(() =>
      this.db.transaction(() => {
        const { team } = this.assertCanAct(teamId);
        const wc = this.db.prepare('SELECT * FROM wildcard_state WHERE team_id = ?').get(teamId) as WildcardRow | undefined;
        if (!wc || wc.status !== 'solved' || wc.card_resolved || !wc.drawn_card_id) {
          throw new GameError('No pending sabotage card to apply.', 409, 'NO_PENDING_CARD');
        }
        const card = config.cards.find((c) => c.id === wc.drawn_card_id);
        if (!card || card.effect !== 'target_lose') {
          throw new GameError('Drawn card does not accept a target.', 400, 'NOT_TARGETED_CARD');
        }
        if (targetTeamId === teamId) {
          throw new GameError('You cannot sabotage your own team.', 400, 'INVALID_TARGET');
        }
        const target = this.db.prepare('SELECT * FROM teams WHERE id = ? AND is_reset = 0').get(targetTeamId) as TeamRow | undefined;
        if (!target) {
          throw new GameError('Target team not found.', 404, 'TARGET_NOT_FOUND');
        }
        const summary = this.resolveCardEffect(team, card, target);
        this.bumpRevision(this.now());
        return { effectSummary: summary, drawnCard: card };
      })()
    );
  }

  private resolveCardEffect(actingTeam: TeamRow, card: CardConfig, targetTeam: TeamRow | null): string {
    const { config } = this.content.get();
    const maxCap = config.scoring.maxLossFromSabotageAndSteal;
    const ts = this.now();
    let summary = '';

    if (card.effect === 'gain') {
      this.recordScoreChange(actingTeam, card.value, 'card_bonus', `Wildcard Bonus (+${card.value})`, 'system', { card: card.id });
      summary = `Bonus! +${card.value} pts added.`;
      this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name} drew BONUS (+${card.value} pts)`);
    } else if (card.effect === 'block_next_penalty') {
      this.db.prepare('UPDATE teams SET shields = shields + 1 WHERE id = ?').run(actingTeam.id);
      actingTeam.shields += 1;
      summary = 'Shield activated! Blocks the next Sabotage, Steal, or Backfire.';
      this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name} activated a SHIELD`);
    } else if (card.effect === 'add_time_sec') {
      const activePhase = this.db
        .prepare(`SELECT * FROM team_phases WHERE team_id = ? AND status = 'active'`)
        .get(actingTeam.id) as TeamPhaseRow | undefined;
      if (activePhase && activePhase.ends_at !== null) {
        this.db
          .prepare('UPDATE team_phases SET ends_at = ends_at + ? WHERE team_id = ? AND phase_id = ?')
          .run(card.value * 1000, actingTeam.id, activePhase.phase_id);
        summary = `Time Freeze! +${card.value}s added to Layer ${activePhase.phase_id}.`;
      } else {
        summary = 'Time Freeze drawn, but no active layer timer to extend.';
      }
      this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name} triggered TIME FREEZE (+${card.value}s)`);
    } else if (card.effect === 'lose') {
      if (actingTeam.shields > 0) {
        this.db.prepare('UPDATE teams SET shields = shields - 1 WHERE id = ?').run(actingTeam.id);
        this.recordScoreChange(actingTeam, 0, 'card_backfire_blocked', 'Backfire blocked by Shield', 'system', { card: card.id, blocked: true });
        summary = 'Backfire drawn, but your Shield blocked the penalty!';
        this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name}'s SHIELD blocked Backfire`);
      } else {
        this.recordScoreChange(actingTeam, -card.value, 'card_backfire', `Wildcard Backfire (-${card.value})`, 'system', { card: card.id });
        summary = `Backfire! Lost ${card.value} pts.`;
        this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name} hit BACKFIRE (-${card.value} pts)`);
      }
    } else if (card.effect === 'target_lose' && targetTeam) {
      if (targetTeam.shields > 0) {
        this.db.prepare('UPDATE teams SET shields = shields - 1 WHERE id = ?').run(targetTeam.id);
        this.recordScoreChange(targetTeam, 0, 'card_sabotage_blocked', `Sabotage by ${actingTeam.name} blocked by Shield`, 'system', {
          actingTeamId: actingTeam.id,
          blocked: true
        });
        summary = `Sabotage targeted ${targetTeam.name}, but their Shield blocked it!`;
        this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${targetTeam.name}'s SHIELD blocked Sabotage from ${actingTeam.name}`);
      } else {
        const remainingCap = Math.max(0, maxCap - targetTeam.sabotage_steal_loss);
        const actualLoss = Math.min(card.value, remainingCap);
        if (actualLoss > 0) {
          this.db.prepare('UPDATE teams SET sabotage_steal_loss = sabotage_steal_loss + ? WHERE id = ?').run(actualLoss, targetTeam.id);
        }
        this.recordScoreChange(targetTeam, -actualLoss, 'card_sabotage', `Sabotaged by ${actingTeam.name} (-${actualLoss})`, 'system', {
          actingTeamId: actingTeam.id,
          configuredValue: card.value,
          actualLoss
        });
        summary =
          actualLoss > 0
            ? `Sabotaged ${targetTeam.name} for -${actualLoss} pts!`
            : `${targetTeam.name} is already at the ${maxCap}-pt sabotage/steal loss cap (0 pts lost).`;
        this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name} sabotaged ${targetTeam.name} (-${actualLoss} pts)`);
      }
    } else if (card.effect === 'steal_from_above') {
      const ranked = this.getRankedTeams();
      const idx = ranked.findIndex((t) => t.id === actingTeam.id);
      if (idx <= 0) {
        summary = 'Steal drawn, but you are already #1! No team above to steal from.';
        this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name} drew STEAL (already #1)`);
      } else {
        const above = ranked[idx - 1];
        if (above.shields > 0) {
          this.db.prepare('UPDATE teams SET shields = shields - 1 WHERE id = ?').run(above.id);
          this.recordScoreChange(above, 0, 'card_steal_blocked', `Steal by ${actingTeam.name} blocked by Shield`, 'system', {
            actingTeamId: actingTeam.id,
            blocked: true
          });
          summary = `Attempted to steal from ${above.name}, but their Shield blocked it!`;
          this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${above.name}'s SHIELD blocked Steal from ${actingTeam.name}`);
        } else {
          const remainingCap = Math.max(0, maxCap - above.sabotage_steal_loss);
          const actualSteal = Math.min(card.value, remainingCap);
          if (actualSteal > 0) {
            this.db.prepare('UPDATE teams SET sabotage_steal_loss = sabotage_steal_loss + ? WHERE id = ?').run(actualSteal, above.id);
            this.recordScoreChange(above, -actualSteal, 'card_steal_loss', `Stolen by ${actingTeam.name} (-${actualSteal})`, 'system', {
              actingTeamId: actingTeam.id,
              actualSteal
            });
            this.recordScoreChange(actingTeam, actualSteal, 'card_steal_gain', `Stole +${actualSteal} from ${above.name}`, 'system', {
              targetTeamId: above.id,
              actualSteal
            });
          }
          summary =
            actualSteal > 0
              ? `Stole ${actualSteal} pts from ${above.name}!`
              : `${above.name} is at the ${maxCap}-pt sabotage/steal loss cap (0 pts stolen).`;
          this.addActivity(actingTeam.id, actingTeam.name, 'card_effect', `${actingTeam.name} stole ${actualSteal} pts from ${above.name}`);
        }
      }
    }

    this.db
      .prepare('UPDATE wildcard_state SET card_resolved = 1, target_team_id = ?, effect_summary = ? WHERE team_id = ?')
      .run(targetTeam ? targetTeam.id : null, summary, actingTeam.id);

    return summary;
  }

  submitMasterCode(teamId: string, submittedCodeRaw: string): { correct: boolean; placement: number | null; bonus: number; score: number } {
    const { questions, config } = this.content.get();
    return withRetry(() =>
      this.db.transaction(() => {
        const { team } = this.assertCanAct(teamId);

        const existingSub = this.db
          .prepare('SELECT * FROM master_code_submissions WHERE team_id = ?')
          .get(teamId) as { placement: number; bonus_awarded: number } | undefined;
        if (existingSub) {
          throw new GameError('Master code already submitted and verified.', 409, 'ALREADY_SUBMITTED');
        }

        // Must have completed all phases
        if (team.phases_completed < questions.phases.length) {
          throw new GameError('Complete all security layers before submitting the master code.', 403, 'PHASES_INCOMPLETE');
        }

        const expected = buildExpectedMasterCode(questions, team.variant);
        const normalizedSubmitted = submittedCodeRaw.normalize('NFC').trim().toUpperCase();
        const normalizedExpected = expected.normalize('NFC').trim().toUpperCase();

        if (normalizedSubmitted !== normalizedExpected) {
          return { correct: false, placement: null, bonus: 0, score: team.score };
        }

        const ts = this.now();
        const count = (this.db.prepare('SELECT COUNT(*) as cnt FROM master_code_submissions').get() as { cnt: number }).cnt;
        const placement = count + 1;
        const bonus = config.finalBonuses[placement - 1] ?? 0;

        this.db
          .prepare('INSERT INTO master_code_submissions (team_id, placement, bonus_awarded, submitted_at) VALUES (?, ?, ?, ?)')
          .run(teamId, placement, bonus, ts);
        this.db.prepare('UPDATE teams SET event_completed = 1 WHERE id = ?').run(teamId);

        const newScore = this.recordScoreChange(
          team,
          bonus,
          'master_code_bonus',
          `Grid restored! Placement #${placement} (+${bonus} bonus)`,
          'system',
          { placement }
        );
        this.addActivity(team.id, team.name, 'grid_restored', `${team.name} RESTORED THE GRID (#${placement}, +${bonus} bonus)!`);
        this.bumpRevision(ts);

        return { correct: true, placement, bonus, score: newScore };
      })()
    );
  }

  getRankedTeamsWithTiming(): Array<
    TeamRow & {
      totalCompletionDurationMs: number | null;
      latestCompletedAt: number | null;
      eligibleForFinalRanking: boolean;
      phaseTimings: Array<{
        phaseId: number;
        title: string;
        status: string;
        startedAt: number | null;
        completedAt: number | null;
        durationMs: number | null;
      }>;
    }
  > {
    const { questions } = this.content.get();
    const totalPhases = questions.phases.length;
    const phaseTitleById = new Map(questions.phases.map((p) => [p.id, p.title]));
    const teams = this.db.prepare('SELECT * FROM teams WHERE is_reset = 0').all() as TeamRow[];
    const allPhases = this.db
      .prepare('SELECT team_id, phase_id, status, started_at, completed_at, completion_duration_ms FROM team_phases ORDER BY phase_id ASC')
      .all() as Array<{
      team_id: string;
      phase_id: number;
      status: string;
      started_at: number | null;
      completed_at: number | null;
      completion_duration_ms: number | null;
    }>;

    const byTeam = new Map<string, typeof allPhases>();
    for (const row of allPhases) {
      const arr = byTeam.get(row.team_id);
      if (arr) arr.push(row);
      else byTeam.set(row.team_id, [row]);
    }

    const enriched = teams.map((team) => {
      const rows = byTeam.get(team.id) ?? [];
      let totalDuration = 0;
      let hasAnyCompleted = false;
      let latestCompletedAt: number | null = null;

      const phaseTimings = rows.map((r) => {
        const computedDuration =
          r.status === 'completed'
            ? r.completion_duration_ms ??
              (r.completed_at != null && r.started_at != null ? Math.max(0, r.completed_at - r.started_at) : null)
            : null;
        if (r.status === 'completed') {
          hasAnyCompleted = true;
          if (computedDuration != null) totalDuration += computedDuration;
          if (r.completed_at != null && (latestCompletedAt === null || r.completed_at > latestCompletedAt)) {
            latestCompletedAt = r.completed_at;
          }
        }
        return {
          phaseId: r.phase_id,
          title: phaseTitleById.get(r.phase_id) ?? `Phase ${r.phase_id}`,
          status: r.status,
          startedAt: r.started_at,
          completedAt: r.completed_at,
          durationMs: computedDuration
        };
      });

      return {
        ...team,
        totalCompletionDurationMs: hasAnyCompleted ? totalDuration : null,
        latestCompletedAt,
        eligibleForFinalRanking: team.phases_completed >= totalPhases,
        phaseTimings
      };
    });

    enriched.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aDur = a.totalCompletionDurationMs ?? Number.POSITIVE_INFINITY;
      const bDur = b.totalCompletionDurationMs ?? Number.POSITIVE_INFINITY;
      if (aDur !== bDur) return aDur - bDur;
      const aComp = a.latestCompletedAt ?? Number.POSITIVE_INFINITY;
      const bComp = b.latestCompletedAt ?? Number.POSITIVE_INFINITY;
      if (aComp !== bComp) return aComp - bComp;
      if (b.phases_completed !== a.phases_completed) return b.phases_completed - a.phases_completed;
      if (a.score_reached_at !== b.score_reached_at) return a.score_reached_at - b.score_reached_at;
      return a.id.localeCompare(b.id);
    });

    return enriched;
  }

  getRankedTeams(): TeamRow[] {
    return this.getRankedTeamsWithTiming();
  }

  getWinnerSummary(): {
    status: 'Completed' | 'In Progress';
    eligibleCount: number;
    totalTeams: number;
    winner: {
      teamId: string;
      teamName: string;
      score: number;
      totalCompletionDurationMs: number | null;
      latestCompletedAt: number | null;
    } | null;
  } {
    const ranked = this.getRankedTeamsWithTiming();
    const eligible = ranked.filter((t) => t.eligibleForFinalRanking);
    const top = eligible[0] ?? null;
    return {
      status: top ? 'Completed' : 'In Progress',
      eligibleCount: eligible.length,
      totalTeams: ranked.length,
      winner: top
        ? {
            teamId: top.id,
            teamName: top.name,
            score: top.score,
            totalCompletionDurationMs: top.totalCompletionDurationMs,
            latestCompletedAt: top.latestCompletedAt
          }
        : null
    };
  }

  // --- Admin Controls ---

  startEvent(adminId: string): void {
    const { questions } = this.content.get();
    withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const event = this.getEventState();
        if (event.status === 'live') return;

        this.db
          .prepare(`UPDATE event_state SET status = 'live', started_at = COALESCE(started_at, ?), paused_at = NULL WHERE id = 1`)
          .run(ts);

        const firstPhase = questions.phases[0];
        if (firstPhase) {
          const teams = this.db.prepare('SELECT * FROM teams WHERE is_reset = 0').all() as TeamRow[];
          for (const team of teams) {
            const tp = this.db
              .prepare('SELECT * FROM team_phases WHERE team_id = ? AND phase_id = ?')
              .get(team.id, firstPhase.id) as TeamPhaseRow | undefined;
            if (tp && tp.status === 'locked' && team.phases_completed === 0) {
              this.db
                .prepare(`UPDATE team_phases SET status = 'active', started_at = ?, ends_at = ?, remaining_ms = NULL WHERE team_id = ? AND phase_id = ?`)
                .run(ts, ts + firstPhase.timeLimitSec * 1000, team.id, firstPhase.id);
              this.db.prepare('UPDATE teams SET current_phase_id = ? WHERE id = ?').run(firstPhase.id, team.id);
            }
          }
        }
        this.addActivity(null, null, 'admin', `Operation started by ${adminId}`);
        this.bumpRevision(ts);
      })()
    );
  }

  pauseEvent(adminId: string): void {
    withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const event = this.getEventState();
        if (event.status !== 'live') return;

        this.db.prepare(`UPDATE event_state SET status = 'paused', paused_at = ? WHERE id = 1`).run(ts);

        const activePhases = this.db.prepare(`SELECT * FROM team_phases WHERE status = 'active'`).all() as TeamPhaseRow[];
        for (const tp of activePhases) {
          const rem = tp.ends_at ? Math.max(0, tp.ends_at - ts) : 0;
          this.db
            .prepare('UPDATE team_phases SET remaining_ms = ?, ends_at = NULL WHERE team_id = ? AND phase_id = ?')
            .run(rem, tp.team_id, tp.phase_id);
        }

        const activeWildcards = this.db.prepare(`SELECT * FROM wildcard_state WHERE status = 'active'`).all() as WildcardRow[];
        for (const wc of activeWildcards) {
          const rem = wc.ends_at ? Math.max(0, wc.ends_at - ts) : 0;
          this.db.prepare('UPDATE wildcard_state SET remaining_ms = ?, ends_at = NULL WHERE team_id = ?').run(rem, wc.team_id);
        }

        this.addActivity(null, null, 'admin', `Operation paused by ${adminId}`);
        this.bumpRevision(ts);
      })()
    );
  }

  resumeEvent(adminId: string): void {
    withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const event = this.getEventState();
        if (event.status !== 'paused') return;

        this.db.prepare(`UPDATE event_state SET status = 'live', paused_at = NULL WHERE id = 1`).run();

        const activePhases = this.db.prepare(`SELECT * FROM team_phases WHERE status = 'active'`).all() as TeamPhaseRow[];
        for (const tp of activePhases) {
          const rem = tp.remaining_ms ?? 0;
          this.db
            .prepare('UPDATE team_phases SET ends_at = ?, remaining_ms = NULL WHERE team_id = ? AND phase_id = ?')
            .run(ts + rem, tp.team_id, tp.phase_id);
        }

        const activeWildcards = this.db.prepare(`SELECT * FROM wildcard_state WHERE status = 'active'`).all() as WildcardRow[];
        for (const wc of activeWildcards) {
          const rem = wc.remaining_ms ?? 0;
          this.db.prepare('UPDATE wildcard_state SET ends_at = ?, remaining_ms = NULL WHERE team_id = ?').run(ts + rem, wc.team_id);
        }

        this.addActivity(null, null, 'admin', `Operation resumed by ${adminId}`);
        this.bumpRevision(ts);
      })()
    );
  }

  finishEvent(adminId: string): void {
    withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        this.db.prepare(`UPDATE event_state SET status = 'finished', finished_at = ? WHERE id = 1`).run(ts);
        this.addActivity(null, null, 'admin', `Operation marked finished by ${adminId}`);
        this.bumpRevision(ts);
      })()
    );
  }

  setBoardFrozen(frozen: boolean, adminId: string): void {
    withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        this.db.prepare('UPDATE event_state SET board_frozen = ? WHERE id = 1').run(frozen ? 1 : 0);
        this.addActivity(null, null, 'admin', frozen ? `KILL SWITCH ENGAGED by ${adminId}` : `Kill switch released by ${adminId}`);
        this.bumpRevision(ts);
      })()
    );
  }

  adjustTeamScore(teamId: string, delta: number, reason = '', adminId: string): number {
    const cleanReason = reason.trim() || 'Admin score adjustment';
    return withRetry(() =>
      this.db.transaction(() => {
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Team not found.', 404, 'TEAM_NOT_FOUND');
        const newScore = this.recordScoreChange(team, delta, 'admin_adjustment', cleanReason, adminId);
        this.addActivity(team.id, team.name, 'admin', `Admin adjusted ${team.name} score (${delta >= 0 ? '+' : ''}${delta})`);
        this.bumpRevision(this.now());
        return newScore;
      })()
    );
  }

  startPhaseForAllOrTeam(phaseId: number, targetTeamId: string | null, adminId: string): void {
    const { questions } = this.content.get();
    const phase = questions.phases.find((p) => p.id === phaseId);
    if (!phase) throw new GameError('Phase not found.', 404, 'PHASE_NOT_FOUND');

    withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const teams = targetTeamId
          ? (this.db.prepare('SELECT * FROM teams WHERE id = ? AND is_reset = 0').all(targetTeamId) as TeamRow[])
          : (this.db.prepare('SELECT * FROM teams WHERE is_reset = 0').all() as TeamRow[]);

        for (const team of teams) {
          this.db
            .prepare(`UPDATE team_phases SET status = 'expired' WHERE team_id = ? AND status = 'active' AND phase_id != ?`)
            .run(team.id, phaseId);
          this.db
            .prepare(
              `INSERT INTO team_phases (team_id, phase_id, status, started_at, ends_at, remaining_ms, completed_at, clue_awarded)
               VALUES (?, ?, 'active', ?, ?, NULL, NULL, 0)
               ON CONFLICT(team_id, phase_id) DO UPDATE SET
                 status = 'active', started_at = excluded.started_at, ends_at = excluded.ends_at, remaining_ms = NULL`
            )
            .run(team.id, phaseId, ts, ts + phase.timeLimitSec * 1000);
          this.db.prepare('UPDATE teams SET current_phase_id = ? WHERE id = ?').run(phaseId, team.id);
        }

        this.addActivity(
          targetTeamId,
          targetTeamId ? teams[0]?.name ?? null : null,
          'admin',
          targetTeamId ? `Admin started Layer ${phaseId} for ${teams[0]?.name ?? targetTeamId}` : `Admin started Layer ${phaseId} for ALL teams`
        );
        this.bumpRevision(ts);
      })()
    );
  }

  reassignTeamVariant(teamId: string, variant: VariantKey, adminId: string): void {
    withRetry(() =>
      this.db.transaction(() => {
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Team not found.', 404, 'TEAM_NOT_FOUND');

        const attemptCount = (
          this.db.prepare('SELECT COUNT(*) as cnt FROM question_attempts WHERE team_id = ?').get(teamId) as { cnt: number }
        ).cnt;
        if (attemptCount > 0) {
          throw new GameError('Cannot reassign variant after the team has attempted a question. Reset the team first.', 409, 'TEAM_HAS_PROGRESS');
        }

        this.db.prepare('UPDATE teams SET variant = ? WHERE id = ?').run(variant, teamId);
        this.recordScoreChange(team, 0, 'admin_variant', `Variant reassigned to ${variant}`, adminId);
        this.bumpRevision(this.now());
      })()
    );
  }

  resetTeam(teamId: string, adminId: string): void {
    const { questions } = this.content.get();
    withRetry(() =>
      this.db.transaction(() => {
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Team not found.', 404, 'TEAM_NOT_FOUND');

        const ts = this.now();
        const event = this.getEventState();
        const firstPhase = questions.phases[0];
        const autoStart = event.status === 'live' && firstPhase;

        this.db.prepare('DELETE FROM question_attempts WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM master_code_submissions WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM team_phases WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM investigation_submissions WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM investigation_state WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM tab_auth_codes WHERE team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM tab_violations WHERE team_id = ?').run(teamId);

        for (let i = 0; i < questions.phases.length; i++) {
          const p = questions.phases[i];
          const isFirstActive = autoStart && i === 0;
          this.db
            .prepare(
              `INSERT INTO team_phases (team_id, phase_id, status, started_at, ends_at, remaining_ms, completed_at, clue_awarded)
               VALUES (?, ?, ?, ?, ?, NULL, NULL, 0)`
            )
            .run(teamId, p.id, isFirstActive ? 'active' : 'locked', isFirstActive ? ts : null, isFirstActive ? ts + p.timeLimitSec * 1000 : null);
        }

        const wildcardStatus = questions.wildcard.unlocksAfterPhase === 0 ? 'available' : 'locked';
        this.db
          .prepare(
            `UPDATE wildcard_state SET status = ?, started_at = NULL, ends_at = NULL, remaining_ms = NULL,
             wrong_count = 0, last_wrong_at = NULL, drawn_card_id = NULL, card_resolved = 0, target_team_id = NULL, effect_summary = NULL
             WHERE team_id = ?`
          )
          .run(wildcardStatus, teamId);

        this.recordScoreChange(team, -team.score, 'admin_reset', 'Player progress reset by admin', adminId);
        this.db
          .prepare(
            'UPDATE teams SET phases_completed = 0, current_phase_id = ?, shields = 0, sabotage_steal_loss = 0, tab_locked = 0, tab_violations = 0, last_violation_at = NULL, event_completed = 0 WHERE id = ?'
          )
          .run(autoStart ? firstPhase.id : null, teamId);

        this.addActivity(team.id, team.name, 'admin', `Admin reset player ${team.name}`);
        this.bumpRevision(ts);
      })()
    );
  }

  removeTeam(teamId: string, adminId: string): { teamName: string } {
    return withRetry(() =>
      this.db.transaction(() => {
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Player not found.', 404, 'TEAM_NOT_FOUND');

        const ts = this.now();
        this.db.prepare('UPDATE wildcard_state SET target_team_id = NULL WHERE target_team_id = ?').run(teamId);
        this.db.prepare('DELETE FROM teams WHERE id = ?').run(teamId);
        this.addActivity(null, team.name, 'admin', `Admin (${adminId}) removed player ${team.name}`);
        this.bumpRevision(ts);
        return { teamName: team.name };
      })()
    );
  }

  // --- Tab-Switch Protection ---

  recordTabViolation(
    teamId: string,
    eventType: string
  ): { locked: boolean; violationNumber: number; detectedAt: number; deduplicated: boolean } {
    return withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const event = this.getEventState();
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Player not found.', 404, 'TEAM_NOT_FOUND');

        // Only enforce during live event
        if (event.status !== 'live' || event.board_frozen) {
          return {
            locked: Boolean(team.tab_locked),
            violationNumber: team.tab_violations,
            detectedAt: team.last_violation_at ?? ts,
            deduplicated: true
          };
        }

        // Deduplicate rapid browser events (blur + visibilitychange within 3s) or already locked
        if (team.tab_locked || (team.last_violation_at && ts - team.last_violation_at < 3000)) {
          return {
            locked: true,
            violationNumber: team.tab_violations,
            detectedAt: team.last_violation_at ?? ts,
            deduplicated: true
          };
        }

        const nextNum = team.tab_violations + 1;
        this.db
          .prepare('UPDATE teams SET tab_locked = 1, tab_violations = ?, last_violation_at = ? WHERE id = ?')
          .run(nextNum, ts, teamId);

        this.db
          .prepare(
            `INSERT INTO tab_violations (team_id, violation_number, event_type, detected_at, status)
             VALUES (?, ?, ?, ?, 'pending')`
          )
          .run(teamId, nextNum, eventType.slice(0, 40), ts);

        this.recordScoreChange(
          team,
          0,
          'tab_violation',
          `Tab-switch violation #${nextNum} (${eventType})`,
          'system',
          { violationNumber: nextNum, eventType }
        );
        this.addActivity(team.id, team.name, 'tab_violation', `${team.name} triggered tab-switch lock (#${nextNum})`);
        this.bumpRevision(ts);

        return { locked: true, violationNumber: nextNum, detectedAt: ts, deduplicated: false };
      })()
    );
  }

  generateTabAuthCode(
    teamId: string,
    adminId: string,
    ttlSec = 300
  ): { code: string; expiresAt: number; violationNumber: number } {
    return withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Player not found.', 404, 'TEAM_NOT_FOUND');

        let pending = this.db
          .prepare(`SELECT * FROM tab_violations WHERE team_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`)
          .get(teamId) as { id: number; violation_number: number } | undefined;

        if (!pending) {
          throw new GameError('Player does not have a pending tab-switch violation.', 409, 'NO_PENDING_VIOLATION');
        }

        const rawCode = crypto.randomBytes(4).toString('hex').toUpperCase();
        const codeHash = hashToken(rawCode);
        const expiresAt = ts + ttlSec * 1000;

        this.db
          .prepare(
            `INSERT INTO tab_auth_codes (team_id, violation_id, code_hash, created_by, created_at, expires_at, used_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL)`
          )
          .run(teamId, pending.id, codeHash, adminId, ts, expiresAt);

        this.recordScoreChange(
          team,
          0,
          'tab_auth_generated',
          `Admin generated authorization code for violation #${pending.violation_number}`,
          adminId,
          { violationId: pending.id, expiresAt }
        );
        this.bumpRevision(ts);

        return { code: rawCode, expiresAt, violationNumber: pending.violation_number };
      })()
    );
  }

  verifyTabAuthCode(teamId: string, rawCode: string): { unlocked: boolean } {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) {
      throw new GameError('Please enter the authorization code.', 400, 'INVALID_AUTH_CODE');
    }

    return withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Player not found.', 404, 'TEAM_NOT_FOUND');

        const codeHash = hashToken(clean);
        const row = this.db
          .prepare(
            `SELECT * FROM tab_auth_codes WHERE team_id = ? AND code_hash = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1`
          )
          .get(teamId, codeHash) as { id: number; violation_id: number; expires_at: number } | undefined;

        if (!row) {
          this.recordScoreChange(team, 0, 'tab_auth_rejected', 'Rejected invalid authorization code attempt', 'system');
          throw new GameError('Invalid or already used authorization code.', 403, 'INVALID_AUTH_CODE');
        }

        if (row.expires_at <= ts) {
          this.recordScoreChange(team, 0, 'tab_auth_rejected', 'Rejected expired authorization code attempt', 'system');
          throw new GameError('Authorization code has expired. Request a new code from the administrator.', 403, 'AUTH_CODE_EXPIRED');
        }

        this.db.prepare('UPDATE tab_auth_codes SET used_at = ? WHERE id = ?').run(ts, row.id);
        this.db
          .prepare(`UPDATE tab_violations SET status = 'resolved', resolved_at = ?, resolved_by = 'auth_code' WHERE team_id = ? AND status = 'pending'`)
          .run(ts, teamId);
        this.db.prepare('UPDATE teams SET tab_locked = 0 WHERE id = ?').run(teamId);

        this.recordScoreChange(team, 0, 'tab_auth_approved', 'Session unlocked with valid authorization code', 'system', {
          violationId: row.violation_id
        });
        this.addActivity(team.id, team.name, 'tab_unlocked', `${team.name} session authorized and resumed`);
        this.bumpRevision(ts);

        return { unlocked: true };
      })()
    );
  }

  // --- Admin Time Adjustment ---

  adjustPlayerTime(
    teamId: string,
    mode: 'add' | 'reduce' | 'set',
    durationSec: number,
    reason = '',
    adminId: string
  ): { phaseId: number; oldRemainingSec: number; newRemainingSec: number } {
    if (!Number.isInteger(durationSec) || durationSec < 0 || durationSec > 7200) {
      throw new GameError('Duration must be between 0 and 7200 seconds.', 400, 'INVALID_DURATION');
    }
    const cleanReason = reason.trim() || 'Admin time adjustment';

    return withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const event = this.getEventState();
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Player not found.', 404, 'TEAM_NOT_FOUND');

        let tp = this.db
          .prepare(`SELECT * FROM team_phases WHERE team_id = ? AND status = 'active'`)
          .get(teamId) as TeamPhaseRow | undefined;

        if (!tp) {
          // Handle already-expired phase safely if admin adds or sets time
          const lastExpired = this.db
            .prepare(`SELECT * FROM team_phases WHERE team_id = ? AND status = 'expired' ORDER BY phase_id DESC LIMIT 1`)
            .get(teamId) as TeamPhaseRow | undefined;
          if (!lastExpired || mode === 'reduce' || durationSec === 0) {
            throw new GameError('Player has no active phase timer to adjust.', 409, 'NO_ACTIVE_PHASE');
          }
          tp = lastExpired;
        }

        const oldRemainingMs =
          tp.status === 'expired'
            ? 0
            : event.status === 'paused'
            ? Math.max(0, tp.remaining_ms ?? 0)
            : Math.max(0, (tp.ends_at ?? ts) - ts);

        const deltaMs = durationSec * 1000;
        let newRemainingMs = oldRemainingMs;
        if (mode === 'add') newRemainingMs = oldRemainingMs + deltaMs;
        else if (mode === 'reduce') newRemainingMs = Math.max(0, oldRemainingMs - deltaMs);
        else newRemainingMs = deltaMs;

        if (event.status === 'paused') {
          this.db
            .prepare(`UPDATE team_phases SET status = 'active', remaining_ms = ?, ends_at = NULL WHERE team_id = ? AND phase_id = ?`)
            .run(newRemainingMs, teamId, tp.phase_id);
        } else {
          this.db
            .prepare(`UPDATE team_phases SET status = 'active', ends_at = ?, remaining_ms = NULL WHERE team_id = ? AND phase_id = ?`)
            .run(ts + newRemainingMs, teamId, tp.phase_id);
        }
        this.db.prepare('UPDATE teams SET current_phase_id = ? WHERE id = ?').run(tp.phase_id, teamId);

        const oldSec = Math.round(oldRemainingMs / 1000);
        const newSec = Math.round(newRemainingMs / 1000);
        this.recordScoreChange(
          team,
          0,
          'admin_time_adjust',
          `Time adjusted on Layer ${tp.phase_id} (${mode} ${durationSec}s: ${oldSec}s -> ${newSec}s): ${cleanReason}`,
          adminId,
          { phaseId: tp.phase_id, mode, durationSec, oldSec, newSec, reason: cleanReason }
        );
        this.addActivity(team.id, team.name, 'admin', `Admin adjusted ${team.name} timer (${oldSec}s → ${newSec}s)`);
        this.bumpRevision(ts);

        return { phaseId: tp.phase_id, oldRemainingSec: oldSec, newRemainingSec: newSec };
      })()
    );
  }

  // --- Phase 5: AI Forensics Investigation ---

  private getOrCreateInvestigationState(teamId: string, investigationId: string) {
    let row = this.db.prepare('SELECT * FROM investigation_state WHERE team_id = ?').get(teamId) as
      | {
          team_id: string;
          investigation_id: string;
          status: string;
          opened_evidence_json: string;
          queries_used: number;
          attempts_used: number;
          best_score: number;
          last_score: number;
          completed: number;
          clue_awarded: number;
          updated_at: number;
        }
      | undefined;

    if (!row) {
      const ts = this.now();
      this.db
        .prepare(
          `INSERT INTO investigation_state (team_id, investigation_id, status, opened_evidence_json, queries_used, attempts_used, best_score, last_score, completed, clue_awarded, updated_at)
           VALUES (?, ?, 'in_progress', '[]', 0, 0, 0, 0, 0, 0, ?)`
        )
        .run(teamId, investigationId, ts);
      row = this.db.prepare('SELECT * FROM investigation_state WHERE team_id = ?').get(teamId) as typeof row;
    }
    return row!;
  }

  openInvestigationEvidence(teamId: string, phaseId: number, evidenceId: string): { openedIds: string[] } {
    const { questions, investigations } = this.content.get();
    const phase = questions.phases.find((p) => p.id === phaseId);
    if (!phase || phase.mode !== 'investigation' || !phase.investigationId) {
      throw new GameError('Investigation phase not found.', 404, 'PHASE_NOT_FOUND');
    }
    const inv = investigations[phase.investigationId];
    if (!inv || !inv.evidence.some((e) => e.id === evidenceId)) {
      throw new GameError('Evidence file not found.', 404, 'EVIDENCE_NOT_FOUND');
    }

    return withRetry(() =>
      this.db.transaction(() => {
        this.assertCanAct(teamId);
        const tp = this.db
          .prepare('SELECT * FROM team_phases WHERE team_id = ? AND phase_id = ?')
          .get(teamId, phaseId) as TeamPhaseRow | undefined;
        if (!tp || tp.status !== 'active') {
          throw new GameError('Investigation phase is not active.', 403, 'PHASE_NOT_ACTIVE');
        }
        const state = this.getOrCreateInvestigationState(teamId, inv.id);
        const opened = new Set<string>(JSON.parse(state.opened_evidence_json || '[]') as string[]);
        opened.add(evidenceId);
        const openedIds = [...opened];
        this.db
          .prepare('UPDATE investigation_state SET opened_evidence_json = ?, updated_at = ? WHERE team_id = ?')
          .run(JSON.stringify(openedIds), this.now(), teamId);
        return { openedIds };
      })()
    );
  }

  analyzeInvestigationEvidence(
    teamId: string,
    phaseId: number,
    evidenceId: string
  ): { evidenceId: string; analysisNote: string; queriesUsed: number; maxQueries: number } {
    const { questions, investigations } = this.content.get();
    const phase = questions.phases.find((p) => p.id === phaseId);
    if (!phase || phase.mode !== 'investigation' || !phase.investigationId) {
      throw new GameError('Investigation phase not found.', 404, 'PHASE_NOT_FOUND');
    }
    const inv = investigations[phase.investigationId];
    const ev = inv?.evidence.find((e) => e.id === evidenceId);
    if (!inv || !ev) {
      throw new GameError('Evidence file not found.', 404, 'EVIDENCE_NOT_FOUND');
    }

    return withRetry(() =>
      this.db.transaction(() => {
        this.assertCanAct(teamId);
        const tp = this.db
          .prepare('SELECT * FROM team_phases WHERE team_id = ? AND phase_id = ?')
          .get(teamId, phaseId) as TeamPhaseRow | undefined;
        if (!tp || tp.status !== 'active') {
          throw new GameError('Investigation phase is not active.', 403, 'PHASE_NOT_ACTIVE');
        }
        const state = this.getOrCreateInvestigationState(teamId, inv.id);
        if (state.queries_used >= inv.maxAnalysisQueries) {
          throw new GameError('Maximum evidence analysis queries reached.', 429, 'MAX_QUERIES_REACHED');
        }
        const nextQueries = state.queries_used + 1;
        const opened = new Set<string>(JSON.parse(state.opened_evidence_json || '[]') as string[]);
        opened.add(evidenceId);

        this.db
          .prepare('UPDATE investigation_state SET queries_used = ?, opened_evidence_json = ?, updated_at = ? WHERE team_id = ?')
          .run(nextQueries, JSON.stringify([...opened]), this.now(), teamId);
        this.bumpRevision(this.now());

        return {
          evidenceId,
          analysisNote: ev.analysisNote ?? 'No additional automated anomaly detected in this record.',
          queriesUsed: nextQueries,
          maxQueries: inv.maxAnalysisQueries
        };
      })()
    );
  }

  submitInvestigationReport(
    teamId: string,
    phaseId: number,
    payload: {
      rootCauseId: string;
      rootCauseEvidenceIds: string[];
      claims: Record<string, string>;
      timelineOrder: string[];
      promptInjectionEvidenceId: string;
      promptInjectionReasonId: string;
      correctiveActionId: string;
    }
  ): {
    score: number;
    passed: boolean;
    threshold: number;
    attemptsRemaining: number;
    breakdown: Record<string, number>;
    clueAwarded: { label: string; value: string } | null;
    feedback: string;
  } {
    const { questions, investigations } = this.content.get();
    const phase = questions.phases.find((p) => p.id === phaseId);
    if (!phase || phase.mode !== 'investigation' || !phase.investigationId) {
      throw new GameError('Investigation phase not found.', 404, 'PHASE_NOT_FOUND');
    }
    const inv = investigations[phase.investigationId];
    if (!inv) {
      throw new GameError('Investigation configuration missing.', 500, 'MISSING_INVESTIGATION');
    }

    return withRetry(() =>
      this.db.transaction(() => {
        const { team } = this.assertCanAct(teamId);
        const tp = this.db
          .prepare('SELECT * FROM team_phases WHERE team_id = ? AND phase_id = ?')
          .get(teamId, phaseId) as TeamPhaseRow | undefined;
        if (!tp || tp.status !== 'active') {
          throw new GameError('Investigation phase is not active.', 403, 'PHASE_NOT_ACTIVE');
        }

        const state = this.getOrCreateInvestigationState(teamId, inv.id);
        if (state.completed) {
          throw new GameError('Investigation already completed.', 409, 'ALREADY_SOLVED');
        }
        if (state.attempts_used >= inv.maxSubmissions) {
          throw new GameError('Maximum investigation submission attempts reached.', 409, 'MAX_SUBMISSIONS_REACHED');
        }

        const ak = inv.answerKey;
        const rub = inv.rubric;

        // Part A: Root cause + evidence refs
        let rootCauseScore = 0;
        if (payload.rootCauseId === ak.expectedRootCauseId) {
          rootCauseScore += Math.round(rub.rootCause * 0.6);
        }
        const citedSet = new Set(payload.rootCauseEvidenceIds);
        const matchedEv = ak.expectedRootCauseEvidenceIds.filter((id) => citedSet.has(id)).length;
        rootCauseScore += Math.round(rub.rootCause * 0.4 * (matchedEv / ak.expectedRootCauseEvidenceIds.length));

        // Part B: 5 AI claims
        const totalClaims = inv.aiReport.claims.length;
        let correctClaims = 0;
        for (const c of inv.aiReport.claims) {
          if (payload.claims[c.id] === ak.expectedClaims[c.id]) {
            correctClaims += 1;
          }
        }
        const claimsScore = Math.round((correctClaims / totalClaims) * rub.claims);

        // Part C: Timeline order
        const totalTimeline = ak.expectedTimelineOrder.length;
        let matchedPositions = 0;
        for (let i = 0; i < totalTimeline; i++) {
          if (payload.timelineOrder[i] === ak.expectedTimelineOrder[i]) {
            matchedPositions += 1;
          }
        }
        const timelineScore = Math.round((matchedPositions / totalTimeline) * rub.timeline);

        // Part D: Prompt injection
        let piScore = 0;
        if (payload.promptInjectionEvidenceId === ak.expectedPromptInjectionEvidenceId) {
          piScore += Math.ceil(rub.promptInjection * 0.55);
        }
        if (payload.promptInjectionReasonId === ak.expectedPromptInjectionReasonId) {
          piScore += Math.floor(rub.promptInjection * 0.45);
        }

        // Part E: Corrective action
        const caScore = payload.correctiveActionId === ak.expectedCorrectiveActionId ? rub.correctiveAction : 0;

        const totalScore = rootCauseScore + claimsScore + timelineScore + piScore + caScore;
        const passed = totalScore >= inv.completionThreshold;
        const nextAttempts = state.attempts_used + 1;
        const bestScore = Math.max(state.best_score, totalScore);
        const ts = this.now();

        const breakdown = {
          rootCause: rootCauseScore,
          claims: claimsScore,
          timeline: timelineScore,
          promptInjection: piScore,
          correctiveAction: caScore
        };

        this.db
          .prepare(
            `INSERT INTO investigation_submissions (team_id, attempt_number, payload_json, score, breakdown_json, passed, submitted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(teamId, nextAttempts, JSON.stringify(payload), totalScore, JSON.stringify(breakdown), passed ? 1 : 0, ts);

        let clueAwarded: { label: string; value: string } | null = null;
        const nextStatus = passed ? 'completed' : nextAttempts >= inv.maxSubmissions ? 'failed' : 'in_progress';

        this.db
          .prepare(
            `UPDATE investigation_state SET status = ?, attempts_used = ?, best_score = ?, last_score = ?, completed = ?, clue_awarded = ?, updated_at = ?
             WHERE team_id = ?`
          )
          .run(nextStatus, nextAttempts, bestScore, totalScore, passed ? 1 : 0, passed ? 1 : 0, ts, teamId);

        if (passed && !tp.clue_awarded) {
          const elapsedDurationMs = tp.started_at != null ? Math.max(0, ts - tp.started_at) : 0;
          this.db
            .prepare(
              `UPDATE team_phases
               SET status = 'completed',
                   completed_at = COALESCE(completed_at, ?),
                   completion_duration_ms = COALESCE(completion_duration_ms, ?),
                   clue_awarded = 1
               WHERE team_id = ? AND phase_id = ?`
            )
            .run(ts, elapsedDurationMs, teamId, phaseId);
          this.db.prepare('UPDATE teams SET phases_completed = phases_completed + 1, current_phase_id = NULL WHERE id = ?').run(teamId);

          clueAwarded = {
            label: phase.clue.label,
            value: getPhaseClueValue(phase, team.variant)
          };
          this.recordScoreChange(
            team,
            inv.eventPointsAwarded,
            'investigation_complete',
            `Completed AI Forensics Investigation (${totalScore}/100)`,
            'system',
            { investigationScore: totalScore, breakdown }
          );
          this.addActivity(team.id, team.name, 'phase_cleared', `${team.name} verified ORION Incident Report (${totalScore}/100)`);
        } else {
          this.recordScoreChange(
            team,
            0,
            'investigation_attempt',
            `Investigation submission #${nextAttempts} scored ${totalScore}/100 (threshold ${inv.completionThreshold})`,
            'system',
            { investigationScore: totalScore, passed }
          );
        }

        this.bumpRevision(ts);

        const attemptsRemaining = Math.max(0, inv.maxSubmissions - nextAttempts);
        const feedback = passed
          ? `Report verified (${totalScore}/100). Phase 05 clue unlocked!`
          : attemptsRemaining > 0
          ? `Report scored ${totalScore}/100 (threshold: ${inv.completionThreshold}). Re-check the evidence and try again (${attemptsRemaining} attempt left).`
          : `Report scored ${totalScore}/100 (threshold: ${inv.completionThreshold}). Maximum attempts reached.`;

        return {
          score: totalScore,
          passed,
          threshold: inv.completionThreshold,
          attemptsRemaining,
          breakdown,
          clueAwarded,
          feedback
        };
      })()
    );
  }

  resetInvestigation(teamId: string, adminId: string): void {
    const { questions } = this.content.get();
    const invPhase = questions.phases.find((p) => p.mode === 'investigation');
    withRetry(() =>
      this.db.transaction(() => {
        const ts = this.now();
        const team = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
        if (!team) throw new GameError('Player not found.', 404, 'TEAM_NOT_FOUND');

        this.db.prepare('DELETE FROM investigation_state WHERE team_id = ?').run(teamId);
        if (invPhase) {
          this.db
            .prepare(
              `UPDATE team_phases SET status = 'active', started_at = ?, ends_at = ?, remaining_ms = NULL, completed_at = NULL, clue_awarded = 0
               WHERE team_id = ? AND phase_id = ?`
            )
            .run(ts, ts + invPhase.timeLimitSec * 1000, teamId, invPhase.id);
          this.db.prepare('UPDATE teams SET current_phase_id = ? WHERE id = ?').run(invPhase.id, teamId);
        }
        this.recordScoreChange(team, 0, 'admin_inv_reset', 'Admin reset Phase 05 investigation', adminId);
        this.bumpRevision(ts);
      })()
    );
  }
}
