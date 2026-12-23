import { DatabaseSync } from 'node:sqlite';

export interface SqlRunResult {
  status: 'success' | 'sql_error';
  columns: string[];
  rows: unknown[][];
  stdout: string;
  error: string;
  executionTimeMs: number;
}

const MAX_ROWS = 200;

/**
 * Splits SQL script into individual statements while respecting single/double quotes and line comments.
 */
function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1] ?? '';

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += '/';
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        current += '--';
        i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        current += '/*';
        i++;
        continue;
      }
      if (ch === ';') {
        const trimmed = current.trim();
        if (trimmed) statements.push(trimmed);
        current = '';
        continue;
      }
    }

    if (ch === "'" && !inDouble) {
      if (inSingle && next === "'") {
        current += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

/**
 * Executes SQL in an isolated per-request in-memory SQLite sandbox pre-seeded
 * with sample Phase 3 tables (`users`). Never touches the live event database.
 */
export function executeSql(sql: string): SqlRunResult {
  const started = Date.now();
  const trimmed = sql.trim();
  if (!trimmed) {
    return {
      status: 'sql_error',
      columns: [],
      rows: [],
      stdout: '',
      error: 'SQL query cannot be empty.',
      executionTimeMs: 0
    };
  }

  const db = new DatabaseSync(':memory:');
  try {
    // Disallow ATTACH DATABASE or extension loading inside the player sandbox
    if (/\b(ATTACH|DETACH|LOAD_EXTENSION)\b/i.test(trimmed)) {
      return {
        status: 'sql_error',
        columns: [],
        rows: [],
        stdout: '',
        error: 'Restricted SQL command: ATTACH/DETACH/LOAD_EXTENSION are disabled in the sandbox.',
        executionTimeMs: Date.now() - started
      };
    }

    // Seed default sample table so players can test queries immediately
    db.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL);
      INSERT INTO users (name, role) VALUES
        ('Asha', 'guest'),
        ('Ravi', 'admin'),
        ('Kiran', 'guest'),
        ('Meena', 'staff');
    `);

    const statements = splitSqlStatements(trimmed);
    if (statements.length === 0) {
      return {
        status: 'sql_error',
        columns: [],
        rows: [],
        stdout: '',
        error: 'No executable SQL statements found.',
        executionTimeMs: Date.now() - started
      };
    }

    let lastColumns: string[] = [];
    let lastRows: unknown[][] = [];
    let statementsRun = 0;

    for (const stmtSql of statements) {
      const stmt = db.prepare(stmtSql);
      const isQuery = /^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(stmtSql);
      if (isQuery) {
        const objs = stmt.all() as Record<string, unknown>[];
        const limited = objs.slice(0, MAX_ROWS);
        lastColumns = limited.length > 0 ? Object.keys(limited[0]) : [];
        lastRows = limited.map((row) => lastColumns.map((col) => row[col]));
      } else {
        stmt.run();
        lastColumns = [];
        lastRows = [];
      }
      statementsRun++;
    }

    const stdout =
      lastColumns.length > 0
        ? `${lastRows.length} row${lastRows.length === 1 ? '' : 's'} returned.`
        : `Executed ${statementsRun} statement${statementsRun === 1 ? '' : 's'} successfully.`;

    return {
      status: 'success',
      columns: lastColumns,
      rows: lastRows,
      stdout,
      error: '',
      executionTimeMs: Date.now() - started
    };
  } catch (err) {
    return {
      status: 'sql_error',
      columns: [],
      rows: [],
      stdout: '',
      error: err instanceof Error ? err.message : 'SQL execution failed.',
      executionTimeMs: Date.now() - started
    };
  } finally {
    db.close();
  }
}
