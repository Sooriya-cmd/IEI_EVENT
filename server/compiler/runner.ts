import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type CompilerLanguage = 'cpp' | 'java';

export interface CompileRunResult {
  status: 'success' | 'compile_error' | 'runtime_error' | 'timeout' | 'unavailable';
  stdout: string;
  compileError: string;
  runtimeError: string;
  executionTimeMs: number | null;
}

const COMPILE_TIMEOUT_MS = Number(process.env.COMPILER_COMPILE_TIMEOUT_MS || 8000);
const RUN_TIMEOUT_MS = Number(process.env.COMPILER_RUN_TIMEOUT_MS || 4000);
const MAX_OUTPUT_BYTES = 256 * 1024;

function sanitizeOutput(raw: string, tempDir: string): string {
  if (!raw) return '';
  const escaped = tempDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return raw.replace(new RegExp(escaped + '[\\\\/]?', 'gi'), '').slice(0, 16_000);
}

async function findCppCompiler(): Promise<string | null> {
  if (process.env.CPP_COMPILER_PATH && fs.existsSync(process.env.CPP_COMPILER_PATH)) {
    return process.env.CPP_COMPILER_PATH;
  }
  for (const bin of ['g++', 'clang++']) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 2000, windowsHide: true });
      return bin;
    } catch {
      // not on PATH
    }
  }
  if (process.platform === 'win32') {
    const candidates: string[] = ['C:\\msys64\\mingw64\\bin\\g++.exe', 'C:\\mingw64\\bin\\g++.exe'];
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      const wingetDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
      if (fs.existsSync(wingetDir)) {
        for (const entry of fs.readdirSync(wingetDir)) {
          if (entry.toLowerCase().includes('winlibs') || entry.toLowerCase().includes('mingw')) {
            candidates.push(path.join(wingetDir, entry, 'mingw64', 'bin', 'g++.exe'));
          }
        }
      }
    }
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

async function runViaExternalApi(
  apiUrl: string,
  language: CompilerLanguage,
  code: string,
  stdin: string
): Promise<CompileRunResult> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COMPILE_TIMEOUT_MS + RUN_TIMEOUT_MS);

  try {
    const langMap = language === 'cpp' ? { language: 'c++', version: '*' } : { language: 'java', version: '*' };
    const filename = language === 'cpp' ? 'main.cpp' : 'Main.java';
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        language: langMap.language,
        version: langMap.version,
        files: [{ name: filename, content: code }],
        stdin,
        compile_timeout: COMPILE_TIMEOUT_MS,
        run_timeout: RUN_TIMEOUT_MS,
        run_memory_limit: 128 * 1024 * 1024
      })
    });

    if (!res.ok) {
      return {
        status: 'unavailable',
        stdout: '',
        compileError: '',
        runtimeError: `Execution sandbox returned HTTP ${res.status}.`,
        executionTimeMs: null
      };
    }

    const data = (await res.json()) as {
      compile?: { code?: number; stderr?: string; output?: string };
      run?: { code?: number; signal?: string | null; stdout?: string; stderr?: string };
    };

    if (data.compile && data.compile.code !== 0) {
      return {
        status: 'compile_error',
        stdout: '',
        compileError: (data.compile.stderr || data.compile.output || 'Compilation failed.').slice(0, 16_000),
        runtimeError: '',
        executionTimeMs: Math.round(performance.now() - started)
      };
    }

    const run = data.run;
    const elapsed = Math.round(performance.now() - started);
    if (run?.signal === 'SIGKILL' || run?.signal === 'SIGTERM') {
      return {
        status: 'timeout',
        stdout: (run.stdout || '').slice(0, 16_000),
        compileError: '',
        runtimeError: `Execution timed out (limit: ${RUN_TIMEOUT_MS}ms).`,
        executionTimeMs: elapsed
      };
    }
    if (run && run.code !== 0) {
      return {
        status: 'runtime_error',
        stdout: (run.stdout || '').slice(0, 16_000),
        compileError: '',
        runtimeError: (run.stderr || `Process exited with code ${run.code}.`).slice(0, 16_000),
        executionTimeMs: elapsed
      };
    }

    return {
      status: 'success',
      stdout: (run?.stdout || '').slice(0, 16_000),
      compileError: '',
      runtimeError: (run?.stderr || '').slice(0, 16_000),
      executionTimeMs: elapsed
    };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      status: isAbort ? 'timeout' : 'unavailable',
      stdout: '',
      compileError: '',
      runtimeError: isAbort ? `Execution timed out (limit: ${RUN_TIMEOUT_MS}ms).` : 'Execution service unavailable.',
      executionTimeMs: null
    };
  } finally {
    clearTimeout(timer);
  }
}

function runProcessWithStdin(
  cmd: string,
  args: string[],
  cwd: string,
  stdin: string,
  timeoutMs: number,
  extraBinDir?: string
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  const env = extraBinDir
    ? { ...process.env, PATH: `${extraBinDir}${path.delimiter}${process.env.PATH || ''}` }
    : process.env;
  return new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { cwd, timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, env },
      (err, stdout, stderr) => {
        if (err) {
          const e = err as Error & { killed?: boolean; code?: number | string; signal?: string };
          const timedOut = Boolean(e.killed || e.signal === 'SIGTERM' || e.signal === 'SIGKILL');
          const exitCode = typeof e.code === 'number' ? e.code : 1;
          resolve({ code: exitCode, stdout: stdout || '', stderr: stderr || e.message, timedOut });
          return;
        }
        resolve({ code: 0, stdout: stdout || '', stderr: stderr || '', timedOut: false });
      }
    );
    if (child.stdin) {
      child.stdin.write(stdin);
      child.stdin.end();
    }
  });
}

export async function executeCode(
  language: CompilerLanguage,
  code: string,
  stdin: string
): Promise<CompileRunResult> {
  if (!code.trim()) {
    return {
      status: 'compile_error',
      stdout: '',
      compileError: 'Code editor is empty. Enter a valid C++ or Java program.',
      runtimeError: '',
      executionTimeMs: null
    };
  }

  const externalApi = process.env.COMPILER_API_URL?.trim();
  if (externalApi) {
    return runViaExternalApi(externalApi, language, code, stdin);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ob-code-'));
  try {
    if (language === 'java') {
      const srcFile = path.join(tempDir, 'Main.java');
      fs.writeFileSync(srcFile, code, 'utf-8');

      const compileRes = await runProcessWithStdin('javac', ['Main.java'], tempDir, '', COMPILE_TIMEOUT_MS);
      if (compileRes.timedOut) {
        return {
          status: 'timeout',
          stdout: '',
          compileError: 'Java compilation timed out.',
          runtimeError: '',
          executionTimeMs: null
        };
      }
      if (compileRes.code !== 0) {
        return {
          status: 'compile_error',
          stdout: '',
          compileError: sanitizeOutput(compileRes.stderr || compileRes.stdout, tempDir),
          runtimeError: '',
          executionTimeMs: null
        };
      }

      const started = performance.now();
      const runRes = await runProcessWithStdin(
        'java',
        ['-Xmx128m', '-XX:+ExitOnOutOfMemoryError', 'Main'],
        tempDir,
        stdin,
        RUN_TIMEOUT_MS
      );
      const elapsed = Math.round(performance.now() - started);

      if (runRes.timedOut) {
        return {
          status: 'timeout',
          stdout: sanitizeOutput(runRes.stdout, tempDir),
          compileError: '',
          runtimeError: `Execution timed out (limit: ${RUN_TIMEOUT_MS}ms). Check for infinite loops.`,
          executionTimeMs: elapsed
        };
      }
      if (runRes.code !== 0) {
        return {
          status: 'runtime_error',
          stdout: sanitizeOutput(runRes.stdout, tempDir),
          compileError: '',
          runtimeError: sanitizeOutput(runRes.stderr || `Exited with code ${runRes.code}.`, tempDir),
          executionTimeMs: elapsed
        };
      }
      return {
        status: 'success',
        stdout: sanitizeOutput(runRes.stdout, tempDir),
        compileError: '',
        runtimeError: sanitizeOutput(runRes.stderr, tempDir),
        executionTimeMs: elapsed
      };
    }

    // C++
    const cppBin = await findCppCompiler();
    if (!cppBin) {
      return {
        status: 'unavailable',
        stdout: '',
        compileError: 'C++ compiler (g++/clang++) is not installed on this host and COMPILER_API_URL is not configured.',
        runtimeError: '',
        executionTimeMs: null
      };
    }

    const cppBinDir = path.isAbsolute(cppBin) ? path.dirname(cppBin) : undefined;
    const srcFile = path.join(tempDir, 'main.cpp');
    const outExe = path.join(tempDir, process.platform === 'win32' ? 'main.exe' : 'main');
    fs.writeFileSync(srcFile, code, 'utf-8');

    const compileRes = await runProcessWithStdin(
      cppBin,
      ['-std=c++17', '-O2', 'main.cpp', '-o', outExe],
      tempDir,
      '',
      COMPILE_TIMEOUT_MS,
      cppBinDir
    );
    if (compileRes.timedOut) {
      return {
        status: 'timeout',
        stdout: '',
        compileError: 'C++ compilation timed out.',
        runtimeError: '',
        executionTimeMs: null
      };
    }
    if (compileRes.code !== 0) {
      return {
        status: 'compile_error',
        stdout: '',
        compileError: sanitizeOutput(compileRes.stderr || compileRes.stdout, tempDir),
        runtimeError: '',
        executionTimeMs: null
      };
    }

    const started = performance.now();
    const runRes = await runProcessWithStdin(outExe, [], tempDir, stdin, RUN_TIMEOUT_MS, cppBinDir);
    const elapsed = Math.round(performance.now() - started);

    if (runRes.timedOut) {
      return {
        status: 'timeout',
        stdout: sanitizeOutput(runRes.stdout, tempDir),
        compileError: '',
        runtimeError: `Execution timed out (limit: ${RUN_TIMEOUT_MS}ms). Check for infinite loops.`,
        executionTimeMs: elapsed
      };
    }
    if (runRes.code !== 0) {
      return {
        status: 'runtime_error',
        stdout: sanitizeOutput(runRes.stdout, tempDir),
        compileError: '',
        runtimeError: sanitizeOutput(runRes.stderr || `Exited with code ${runRes.code}.`, tempDir),
        executionTimeMs: elapsed
      };
    }
    return {
      status: 'success',
      stdout: sanitizeOutput(runRes.stdout, tempDir),
      compileError: '',
      runtimeError: sanitizeOutput(runRes.stderr, tempDir),
      executionTimeMs: elapsed
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}
