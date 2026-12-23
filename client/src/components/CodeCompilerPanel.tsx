import React, { useEffect, useState } from 'react';
import { Code2, Play, RotateCcw, Trash2, Terminal } from 'lucide-react';

type CompilerLang = 'cpp' | 'java';

interface CompileRunResult {
  status: 'success' | 'compile_error' | 'runtime_error' | 'timeout' | 'unavailable';
  stdout: string;
  compileError: string;
  runtimeError: string;
  executionTimeMs: number | null;
}

const STARTER_CODE: Record<CompilerLang, string> = {
  cpp: `#include <iostream>
using namespace std;

int main() {
    int n;
    if (cin >> n) {
        cout << "Result: " << n * 2 << "\\n";
    } else {
        cout << "Hello from C++\\n";
    }
    return 0;
}`,
  java: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        if (sc.hasNextInt()) {
            int n = sc.nextInt();
            System.out.println("Result: " + (n * 2));
        } else {
            System.out.println("Hello from Java");
        }
    }
}`
};

interface CodeCompilerPanelProps {
  teamId: string;
  token: string;
  canAct: boolean;
}

export const CodeCompilerPanel: React.FC<CodeCompilerPanelProps> = ({ teamId, token, canAct }) => {
  const [language, setLanguage] = useState<CompilerLang>('java');
  const [codeByLang, setCodeByLang] = useState<Record<CompilerLang, string>>(() => ({
    cpp: localStorage.getItem(`ob_code_${teamId}_cpp`) ?? STARTER_CODE.cpp,
    java: localStorage.getItem(`ob_code_${teamId}_java`) ?? STARTER_CODE.java
  }));
  const [stdin, setStdin] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CompileRunResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currentCode = codeByLang[language];

  useEffect(() => {
    localStorage.setItem(`ob_code_${teamId}_${language}`, currentCode);
  }, [teamId, language, currentCode]);

  const updateCode = (next: string) => {
    setCodeByLang((prev) => ({ ...prev, [language]: next }));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = currentCode.slice(0, start) + '    ' + currentCode.slice(end);
      updateCode(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 4;
      });
    } else if (e.key === 'Enter') {
      const el = e.currentTarget;
      const start = el.selectionStart;
      const lineStart = currentCode.lastIndexOf('\n', start - 1) + 1;
      const currentLine = currentCode.slice(lineStart, start);
      const indentMatch = currentLine.match(/^\s*/);
      const baseIndent = indentMatch ? indentMatch[0] : '';
      const extra = currentLine.trimEnd().endsWith('{') ? '    ' : '';
      if (baseIndent || extra) {
        e.preventDefault();
        const insert = '\n' + baseIndent + extra;
        const next = currentCode.slice(0, start) + insert + currentCode.slice(el.selectionEnd);
        updateCode(next);
        requestAnimationFrame(() => {
          el.selectionStart = el.selectionEnd = start + insert.length;
        });
      }
    }
  };

  const handleRun = async () => {
    if (!canAct || running) return;
    setErrorMsg(null);
    setRunning(true);
    try {
      const res = await fetch('/api/team/compiler/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          language,
          code: currentCode,
          stdin
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Failed to execute code.');
        return;
      }
      setResult(data);
    } catch {
      setErrorMsg('Network error contacting code execution service.');
    } finally {
      setRunning(false);
    }
  };

  const lineCount = Math.max(12, currentCode.split('\n').length);

  return (
    <section className="border border-ink-muted/30 bg-void/90 p-4 space-y-3" aria-label="Integrated Code Compiler">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-muted/20 pb-3">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-signal-secondary" strokeWidth={1.5} />
          <h3 className="font-display text-sm font-semibold text-ink-primary">
            Code Sandbox (C++ / Java)
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select programming language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as CompilerLang)}
            className="px-3 py-1.5 bg-surface border border-ink-muted/30 text-xs text-ink-primary"
          >
            <option value="java">Java (OpenJDK)</option>
            <option value="cpp">C++ (C++17)</option>
          </select>

          <button
            type="button"
            onClick={() => updateCode(STARTER_CODE[language])}
            className="px-2.5 py-1.5 border border-ink-muted/30 text-xs text-ink-secondary hover:text-ink-primary inline-flex items-center gap-1"
            title="Reset to default starter code"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Starter</span>
          </button>

          <button
            type="button"
            onClick={() => {
              updateCode('');
              setResult(null);
            }}
            className="px-2.5 py-1.5 border border-ink-muted/30 text-xs text-ink-secondary hover:text-signal-danger inline-flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Clear</span>
          </button>

          <button
            type="button"
            disabled={!canAct || running}
            onClick={handleRun}
            className="btn-chamfer px-4 py-1.5 bg-signal-primary text-void font-display font-semibold text-xs uppercase tracking-wider disabled:opacity-40 inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{running ? 'Running' : 'Run Code'}</span>
          </button>
        </div>
      </div>

      {/* Editor with line numbers */}
      <div className="border border-ink-muted/30 bg-base flex overflow-hidden font-mono text-xs sm:text-sm">
        <div
          aria-hidden="true"
          className="py-3 px-2.5 bg-surface text-ink-muted text-right select-none border-r border-ink-muted/20 leading-relaxed"
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          aria-label="Code editor"
          spellCheck={false}
          value={currentCode}
          onChange={(e) => updateCode(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={14}
          className="flex-1 p-3 bg-base text-ink-primary font-mono text-xs sm:text-sm leading-relaxed resize-y focus:outline-none"
        />
      </div>

      {/* Input & Output Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor="compiler-stdin" className="block text-xs font-medium text-ink-secondary">
            Custom Input (stdin)
          </label>
          <textarea
            id="compiler-stdin"
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            rows={4}
            placeholder="Optional standard input"
            className="w-full p-2.5 bg-base border border-ink-muted/30 text-xs font-mono text-ink-primary"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-ink-secondary inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" strokeWidth={1.5} />
              Execution Output
            </span>
            {result && (
              <span
                className={
                  result.status === 'success'
                    ? 'text-signal-primary'
                    : result.status === 'timeout'
                    ? 'text-signal-warn'
                    : 'text-signal-danger'
                }
              >
                {result.status.toUpperCase()}
                {result.executionTimeMs !== null ? ` · ${result.executionTimeMs}ms` : ''}
              </span>
            )}
          </div>

          <div className="min-h-[96px] max-h-48 overflow-y-auto p-2.5 bg-base border border-ink-muted/30 font-mono text-xs space-y-2">
            {errorMsg && <div className="text-signal-danger">{errorMsg}</div>}
            {!result && !errorMsg && <div className="text-ink-muted">Click Run Code to compile and execute.</div>}
            {result?.compileError && (
              <div>
                <div className="text-signal-danger font-semibold mb-0.5">Compilation Error:</div>
                <pre className="text-signal-danger whitespace-pre-wrap">{result.compileError}</pre>
              </div>
            )}
            {result?.runtimeError && (
              <div>
                <div className="text-signal-warn font-semibold mb-0.5">Runtime Error:</div>
                <pre className="text-signal-warn whitespace-pre-wrap">{result.runtimeError}</pre>
              </div>
            )}
            {result && (result.stdout || (!result.compileError && !result.runtimeError)) && (
              <div>
                <div className="text-signal-secondary font-semibold mb-0.5">Output (stdout):</div>
                <pre className="text-ink-primary whitespace-pre-wrap">{result.stdout || '(empty output)'}</pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
