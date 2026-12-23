import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface TypedStatement {
  get: (...params: any[]) => any;
  all: (...params: any[]) => any[];
  run: (...params: any[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
}

export type AppDatabase = Omit<DatabaseSync, 'prepare'> & {
  prepare: (sql: string) => TypedStatement;
  transaction: <T>(fn: () => T) => () => T;
};

export function openDatabase(dbPath: string): AppDatabase {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const raw = new DatabaseSync(dbPath) as unknown as AppDatabase;
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA busy_timeout = 5000;');

  let txDepth = 0;
  raw.transaction = <T>(fn: () => T) => {
    return () => {
      const depth = txDepth;
      txDepth += 1;
      if (depth === 0) {
        raw.exec('BEGIN IMMEDIATE');
      } else {
        raw.exec(`SAVEPOINT sp_${depth}`);
      }
      try {
        const result = fn();
        if (depth === 0) {
          raw.exec('COMMIT');
        } else {
          raw.exec(`RELEASE SAVEPOINT sp_${depth}`);
        }
        return result;
      } catch (err) {
        try {
          if (depth === 0) {
            raw.exec('ROLLBACK');
          } else {
            raw.exec(`ROLLBACK TO SAVEPOINT sp_${depth}`);
            raw.exec(`RELEASE SAVEPOINT sp_${depth}`);
          }
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        txDepth -= 1;
      }
    };
  };

  runMigrations(raw);
  return raw;
}

function runMigrations(db: AppDatabase): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version)
  );

  if (!applied.has(1)) {
    const migrate1 = db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS event_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          status TEXT NOT NULL DEFAULT 'not_started',
          board_frozen INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 1,
          started_at INTEGER,
          paused_at INTEGER,
          finished_at INTEGER,
          updated_at INTEGER NOT NULL
        );

        INSERT OR IGNORE INTO event_state (id, status, board_frozen, revision, updated_at)
        VALUES (1, 'not_started', 0, 1, ${Date.now()});

        CREATE TABLE IF NOT EXISTS teams (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          name_lower TEXT NOT NULL UNIQUE,
          variant TEXT NOT NULL CHECK (variant IN ('A', 'B')),
          token_hash TEXT NOT NULL UNIQUE,
          score INTEGER NOT NULL DEFAULT 0,
          score_reached_at INTEGER NOT NULL,
          phases_completed INTEGER NOT NULL DEFAULT 0,
          current_phase_id INTEGER,
          shields INTEGER NOT NULL DEFAULT 0,
          sabotage_steal_loss INTEGER NOT NULL DEFAULT 0,
          is_reset INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_teams_rank ON teams (score DESC, phases_completed DESC, score_reached_at ASC, id ASC);

        CREATE TABLE IF NOT EXISTS team_phases (
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          phase_id INTEGER NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('locked', 'active', 'completed', 'expired')),
          started_at INTEGER,
          ends_at INTEGER,
          remaining_ms INTEGER,
          completed_at INTEGER,
          clue_awarded INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (team_id, phase_id)
        );

        CREATE TABLE IF NOT EXISTS question_attempts (
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          phase_id INTEGER NOT NULL,
          question_id TEXT NOT NULL,
          is_correct INTEGER NOT NULL DEFAULT 0,
          wrong_count INTEGER NOT NULL DEFAULT 0,
          last_wrong_at INTEGER,
          hints_used INTEGER NOT NULL DEFAULT 0,
          solved_at INTEGER,
          PRIMARY KEY (team_id, question_id)
        );

        CREATE TABLE IF NOT EXISTS wildcard_state (
          team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
          status TEXT NOT NULL CHECK (status IN ('locked', 'available', 'active', 'solved', 'failed', 'expired')),
          started_at INTEGER,
          ends_at INTEGER,
          remaining_ms INTEGER,
          wrong_count INTEGER NOT NULL DEFAULT 0,
          last_wrong_at INTEGER,
          drawn_card_id TEXT,
          card_resolved INTEGER NOT NULL DEFAULT 0,
          target_team_id TEXT,
          effect_summary TEXT
        );

        CREATE TABLE IF NOT EXISTS master_code_submissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          team_id TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
          placement INTEGER NOT NULL UNIQUE,
          bonus_awarded INTEGER NOT NULL,
          submitted_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS score_ledger (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          delta INTEGER NOT NULL,
          score_before INTEGER NOT NULL,
          score_after INTEGER NOT NULL,
          reason_type TEXT NOT NULL,
          reason_detail TEXT NOT NULL,
          actor TEXT NOT NULL,
          metadata_json TEXT,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_ledger_team ON score_ledger (team_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_ledger_type ON score_ledger (reason_type, created_at DESC);

        CREATE TABLE IF NOT EXISTS activity_feed (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          team_id TEXT,
          team_name TEXT,
          event_type TEXT NOT NULL,
          message TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_feed (created_at DESC);

        CREATE TABLE IF NOT EXISTS admin_sessions (
          token_hash TEXT PRIMARY KEY,
          admin_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );
      `);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)').run(new Date().toISOString());
    });
    migrate1();
  }

  if (!applied.has(2)) {
    const migrate2 = db.transaction(() => {
      db.exec(`
        ALTER TABLE teams ADD COLUMN device_code TEXT NOT NULL DEFAULT '';

        CREATE TABLE IF NOT EXISTS team_sessions (
          token_hash TEXT PRIMARY KEY,
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_team_sessions_team ON team_sessions (team_id);
      `);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)').run(new Date().toISOString());
    });
    migrate2();
  }

  if (!applied.has(3)) {
    const migrate3 = db.transaction(() => {
      db.exec(`
        ALTER TABLE teams ADD COLUMN tab_locked INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE teams ADD COLUMN tab_violations INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE teams ADD COLUMN last_violation_at INTEGER;

        CREATE TABLE IF NOT EXISTS tab_violations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          violation_number INTEGER NOT NULL,
          event_type TEXT NOT NULL,
          detected_at INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
          resolved_at INTEGER,
          resolved_by TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_tab_violations_team ON tab_violations (team_id, detected_at DESC);

        CREATE TABLE IF NOT EXISTS tab_auth_codes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          violation_id INTEGER NOT NULL REFERENCES tab_violations(id) ON DELETE CASCADE,
          code_hash TEXT NOT NULL,
          created_by TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_tab_auth_codes_team ON tab_auth_codes (team_id, used_at);

        CREATE TABLE IF NOT EXISTS investigation_state (
          team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
          investigation_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed', 'failed')),
          opened_evidence_json TEXT NOT NULL DEFAULT '[]',
          queries_used INTEGER NOT NULL DEFAULT 0,
          attempts_used INTEGER NOT NULL DEFAULT 0,
          best_score INTEGER NOT NULL DEFAULT 0,
          last_score INTEGER NOT NULL DEFAULT 0,
          completed INTEGER NOT NULL DEFAULT 0,
          clue_awarded INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS investigation_submissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          attempt_number INTEGER NOT NULL,
          payload_json TEXT NOT NULL,
          score INTEGER NOT NULL,
          breakdown_json TEXT NOT NULL,
          passed INTEGER NOT NULL,
          submitted_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_inv_subs_team ON investigation_submissions (team_id, submitted_at DESC);
      `);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?)').run(new Date().toISOString());
    });
    migrate3();
  }

  if (!applied.has(4)) {
    const migrate4 = db.transaction(() => {
      db.exec(`
        ALTER TABLE teams ADD COLUMN password_hash TEXT NOT NULL DEFAULT '';
        ALTER TABLE teams ADD COLUMN password_digest TEXT;
        ALTER TABLE teams ADD COLUMN event_completed INTEGER NOT NULL DEFAULT 0;

        CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_password_digest ON teams (password_digest) WHERE password_digest IS NOT NULL;
      `);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?)').run(new Date().toISOString());
    });
    migrate4();
  }

  if (!applied.has(5)) {
    const migrate5 = db.transaction(() => {
      db.exec(`
        ALTER TABLE team_phases ADD COLUMN completion_duration_ms INTEGER;
      `);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (5, ?)').run(new Date().toISOString());
    });
    migrate5();
  }
}

export function withRetry<T>(fn: () => T, maxRetries = 3): T {
  let attempt = 0;
  while (true) {
    try {
      return fn();
    } catch (err: unknown) {
      const code = (err as { code?: string; errcode?: number })?.code;
      const msg = (err as Error)?.message ?? '';
      if ((code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || msg.includes('database is locked')) && attempt < maxRetries) {
        attempt++;
        continue;
      }
      throw err;
    }
  }
}
