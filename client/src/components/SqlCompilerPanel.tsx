import React, { useEffect, useMemo, useState } from 'react';
import { Database, Play, RotateCcw, Trash2, Clock, CheckCircle2, AlertTriangle } from 'lucide-react';

interface SqlCompilerPanelProps {
  teamId: string;
  token: string;
  canAct: boolean;
}

interface SqlRunResponse {
  status: 'success' | 'sql_error';
  columns: string[];
  rows: unknown[][];
  stdout: string;
  error: string;
  executionTimeMs: number;
}

const SQL_STARTER = `-- Phase 3 SQL Sandbox (SQLite 3 In-Memory)
-- Preloaded table: users(id, name, role)
-- You can also CREATE TABLE, INSERT, UPDATE, and SELECT below.

SELECT id, name, role
FROM users
ORDER BY id ASC;
`;

export const SqlCompilerPanel: React.FC<SqlCompilerPanelProps> = ({ teamId, token, canAct }) => {
  const storageKey = `ob_sql_${teamId}`;
  const [sql, setSql] = useState<string>(() => localStorage.getItem(storageKey) ?? SQL_STARTER);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<SqlRunResponse | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem(storageKey, sql);
  }, [storageKey, sql]);

  const lineCount = useMemo(() => Math.max(10, sql.split('\n').length), [sql]);

  const handleRun = async () => {
    if (!canAct || running) return;
    if (!sql.trim()) {
      setRequestError('SQL query is empty.');
      return;
    }
    setRunning(true);
    setRequestError(null);
    try {
      const res = await fetch('/api/team/compiler/sql', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ sql })
      });
      const data = await res.json();
      if (!res.ok) {
        setRequestError(data.error || 'SQL execution failed.');
        return;
      }
      setResult(data);
    } catch {
      setRequestError('Network error reaching SQL Sandbox.');
    } finally {
      setRunning(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = sql.slice(0, start) + '  ' + sql.slice(end);
      setSql(next);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  return (
    <div className="p-4 sm:p-5 border border-signal-secondary/35 bg-void/85 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-muted/20 pb-3">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-signal-secondary" />
          <span className="font-display text-xs sm:text-sm uppercase tracking-wider text-signal-secondary">
            Phase 3 // SQL Compiler
          </span>
          <span className="px-2 py-0.5 text-[11px] font-mono border border-signal-teal/40 bg-signal-teal/10 text-signal-teal">
            SQLite 3
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSql(SQL_STARTER);
              setResult(null);
              setRequestError(null);
            }}
            className="px-2.5 py-1.5 border border-ink-muted/30 text-xs text-ink-secondary hover:text-ink-primary inline-flex items-center gap-1"
            title="Reset to starter SQL"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Starter</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSql('');
              setResult(null);
              setRequestError(null);
            }}
            className="px-2.5 py-1.5 border border-ink-muted/30 text-xs text-ink-secondary hover:text-signal-danger inline-flex items-center gap-1"
            title="Clear SQL editor"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>

          <button
            type="button"
            disabled={!canAct || running}
            onClick={handleRun}
            className="btn-chamfer px-4 py-1.5 bg-signal-primary text-void font-display font-bold text-xs uppercase tracking-wider hover:brightness-110 disabled:opacity-40 inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running...' : 'Run SQL'}</span>
          </button>
        </div>
      </div>

      {/* Editor with Line Numbers */}
      <div className="border border-ink-muted/30 bg-base flex overflow-hidden font-mono text-xs sm:text-sm">
        <div
          aria-hidden="true"
          className="select-none py-3 px-2.5 bg-surface/60 border-r border-ink-muted/20 text-ink-muted text-right leading-relaxed min-w-[2.5rem]"
        >
          {Array.from({ length: lineCount }, (_, idx) => (
            <div key={idx}>{idx + 1}</div>
          ))}
        </div>
        <textarea
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={Math.min(18, Math.max(10, lineCount))}
          spellCheck={false}
          aria-label="SQL Query Editor"
          className="flex-1 p-3 bg-base text-ink-primary font-mono text-xs sm:text-sm leading-relaxed resize-y focus:outline-none"
        />
      </div>

      {/* Execution Output */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-ink-secondary">Query Result</span>
          {result && (
            <span className="inline-flex items-center gap-2 text-ink-muted">
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  result.status === 'success' ? 'text-signal-primary' : 'text-signal-danger'
                }`}
              >
                {result.status === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                {result.status === 'success' ? 'SUCCESS' : 'SQL ERROR'}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {result.executionTimeMs} ms
              </span>
            </span>
          )}
        </div>

        <div className="min-h-[96px] max-h-60 overflow-auto p-3 bg-base border border-ink-muted/30 font-mono text-xs sm:text-sm space-y-2">
          {requestError ? (
            <div className="text-signal-danger">{requestError}</div>
          ) : !result ? (
            <div className="text-ink-muted">Click &quot;Run SQL&quot; to execute queries against the sandboxed SQLite database.</div>
          ) : result.error ? (
            <pre className="text-signal-danger whitespace-pre-wrap">{result.error}</pre>
          ) : result.columns.length > 0 ? (
            <div className="space-y-2">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-signal-secondary/35 text-signal-secondary">
                      {result.columns.map((col) => (
                        <th key={col} className="py-1.5 pr-4 font-semibold">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="border-b border-ink-muted/15 text-ink-primary">
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="py-1.5 pr-4">
                            {cell === null ? <span className="text-ink-muted">NULL</span> : String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-xs text-signal-primary">{result.stdout}</div>
            </div>
          ) : (
            <div className="text-signal-primary">{result.stdout}</div>
          )}
        </div>
      </div>
    </div>
  );
};
