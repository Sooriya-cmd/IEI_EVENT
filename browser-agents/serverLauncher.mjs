import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdminApp, createServerApp } from '../dist-server/app.js';
import { ContentStore } from '../dist-server/content/loader.js';
import { openDatabase } from '../dist-server/db/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');
export const CHROME_EXECUTABLE_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

export function loadContentData(repoRoot = REPO_ROOT) {
  const config = JSON.parse(fs.readFileSync(path.join(repoRoot, 'content', 'config.json'), 'utf-8'));
  const questions = JSON.parse(fs.readFileSync(path.join(repoRoot, 'content', 'questions.json'), 'utf-8'));
  const investigation = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'content', 'investigations', 'think_before_you_trust.json'), 'utf-8')
  );
  return { config, questions, investigation };
}

export function buildExpectedMasterCode(questions, variant) {
  const byId = new Map(questions.phases.map((p) => [p.id, p]));
  return questions.masterCode.format.replace(/\{p(\d+)\}/g, (_m, idStr) => {
    const p = byId.get(Number(idStr));
    if (!p) return '';
    return p.clue.values?.[variant] ?? p.clue.value ?? '';
  });
}

export function normalizeApiRoute(method, rawUrl) {
  let pathname;
  try {
    pathname = new URL(rawUrl).pathname;
  } catch {
    pathname = rawUrl.split('?')[0];
  }

  let route = pathname
    .replace(/\/api\/team\/phases\/\d+\//, '/api/team/phases/:phaseId/')
    .replace(/\/api\/admin\/phases\/\d+\//, '/api/admin/phases/:phaseId/')
    .replace(/\/api\/admin\/teams\/[^/]+\//, '/api/admin/teams/:teamId/');

  return `${method.toUpperCase()} ${route}`;
}

export function createTelemetryCollector() {
  const routes = new Map();
  const unexpectedConsoleErrors = [];
  const expectedConsoleErrors = [];
  const pageErrors = [];
  const requestFailed = [];
  const unexpectedHttpErrors = [];
  const findings = [];
  const memorySamples = [];
  const socketMetrics = {
    teamUpdatesObserved: 0,
    boardUpdatesObserved: 0,
    adminUpdatesObserved: 0,
    syncLatenciesMs: []
  };

  let expectedStatusDepth = new Map();

  function pushExpectedStatus(status) {
    expectedStatusDepth.set(status, (expectedStatusDepth.get(status) || 0) + 1);
  }

  function popExpectedStatus(status) {
    const cur = expectedStatusDepth.get(status) || 0;
    if (cur <= 1) expectedStatusDepth.delete(status);
    else expectedStatusDepth.set(status, cur - 1);
  }

  async function withExpectedStatus(statuses, fn) {
    const arr = Array.isArray(statuses) ? statuses : [statuses];
    for (const s of arr) pushExpectedStatus(s);
    try {
      return await fn();
    } finally {
      for (const s of arr) popExpectedStatus(s);
    }
  }

  function isExpectedStatus(status) {
    return (expectedStatusDepth.get(status) || 0) > 0;
  }

  function recordRoute(method, urlOrPath, status, latencyMs = 0, via = 'ui', note = '') {
    const key = normalizeApiRoute(method, urlOrPath);
    let entry = routes.get(key);
    if (!entry) {
      entry = {
        route: key,
        count: 0,
        statuses: {},
        vias: new Set(),
        totalMs: 0,
        minMs: Number.POSITIVE_INFINITY,
        maxMs: 0,
        notes: []
      };
      routes.set(key, entry);
    }
    entry.count += 1;
    entry.statuses[status] = (entry.statuses[status] || 0) + 1;
    entry.vias.add(via);
    if (Number.isFinite(latencyMs) && latencyMs >= 0) {
      entry.totalMs += latencyMs;
      entry.minMs = Math.min(entry.minMs, latencyMs);
      entry.maxMs = Math.max(entry.maxMs, latencyMs);
    }
    if (note && entry.notes.length < 5 && !entry.notes.includes(note)) {
      entry.notes.push(note);
    }

    if (status >= 400 && !isExpectedStatus(status)) {
      unexpectedHttpErrors.push({ route: key, status, via, note, at: new Date().toISOString() });
    }
  }

  function attachPageListeners(page, label) {
    const reqTimes = new WeakMap();

    page.on('request', (req) => {
      reqTimes.set(req, performance.now());
    });

    page.on('response', (res) => {
      const url = res.url();
      const method = res.request().method();
      const pathname = (() => {
        try {
          return new URL(url).pathname;
        } catch {
          return url;
        }
      })();
      if (pathname.startsWith('/api/') || pathname === '/' || pathname === '/board') {
        const started = reqTimes.get(res.request());
        const latencyMs = started !== undefined ? performance.now() - started : 0;
        recordRoute(method, url, res.status(), latencyMs, 'ui');
      }
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const match = text.match(/status of (\d{3})/);
        if (match && isExpectedStatus(Number(match[1]))) {
          expectedConsoleErrors.push({ label, text });
          return;
        }
        unexpectedConsoleErrors.push({ label, text, at: new Date().toISOString() });
      }
    });

    page.on('pageerror', (err) => {
      pageErrors.push({ label, message: err.message, stack: err.stack, at: new Date().toISOString() });
    });

    page.on('requestfailed', (req) => {
      const failure = req.failure()?.errorText || 'unknown';
      // Ignore benign aborted requests during page reload/navigation/logout
      if (failure.includes('ERR_ABORTED')) return;
      requestFailed.push({ label, method: req.method(), url: req.url(), failure, at: new Date().toISOString() });
    });
  }

  function addFinding(severity, id, title, details, evidence) {
    findings.push({ severity, id, title, details, evidence });
  }

  function sampleMemory(label) {
    const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
    const freeRamMb = Math.round((os.freemem() / (1024 * 1024)) * 10) / 10;
    memorySamples.push({ label, rssMb, freeRamMb, at: new Date().toISOString() });
  }

  function recordSyncLatency(ms) {
    if (Number.isFinite(ms) && ms >= 0) {
      socketMetrics.syncLatenciesMs.push(ms);
    }
  }

  function summarize() {
    const routeSummary = Array.from(routes.values())
      .map((r) => ({
        route: r.route,
        count: r.count,
        statuses: r.statuses,
        vias: Array.from(r.vias),
        avgMs: r.count > 0 ? Math.round((r.totalMs / r.count) * 10) / 10 : 0,
        minMs: r.minMs === Number.POSITIVE_INFINITY ? 0 : Math.round(r.minMs * 10) / 10,
        maxMs: Math.round(r.maxMs * 10) / 10,
        notes: r.notes
      }))
      .sort((a, b) => a.route.localeCompare(b.route));

    const lats = socketMetrics.syncLatenciesMs;
    const avgSyncMs = lats.length > 0 ? Math.round((lats.reduce((a, b) => a + b, 0) / lats.length) * 10) / 10 : 0;
    const maxSyncMs = lats.length > 0 ? Math.round(Math.max(...lats) * 10) / 10 : 0;

    return {
      routes: routeSummary,
      unexpectedConsoleErrors,
      expectedConsoleErrorsCount: expectedConsoleErrors.length,
      pageErrors,
      requestFailed,
      unexpectedHttpErrors,
      findings,
      memorySamples,
      socketMetrics: {
        teamUpdatesObserved: socketMetrics.teamUpdatesObserved,
        boardUpdatesObserved: socketMetrics.boardUpdatesObserved,
        adminUpdatesObserved: socketMetrics.adminUpdatesObserved,
        syncSamples: lats.length,
        avgSyncMs,
        maxSyncMs
      }
    };
  }

  return {
    withExpectedStatus,
    recordRoute,
    attachPageListeners,
    addFinding,
    sampleMemory,
    recordSyncLatency,
    socketMetrics,
    summarize
  };
}

function listenAsync(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : port);
    });
  });
}

function closeServerAsync(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

export async function startIsolatedServer({
  port = 0,
  adminPort = 0,
  eventCode = 'BLACKOUT2026',
  adminPassword = 'stress-admin-password',
  timezone = 'Asia/Kolkata',
  boardPageSize = 10,
  boardPageDurationSec = 12,
  nodeEnv = 'production',
  repoRoot = REPO_ROOT
} = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ob-stress-'));
  const dbPath = path.join(tempDir, 'blackout-stress.db');
  const contentDir = path.join(repoRoot, 'content');
  const staticDir = path.join(repoRoot, 'dist');
  const adminStaticDir = path.join(repoRoot, 'dist-admin');

  const content = new ContentStore(contentDir);
  const db = openDatabase(dbPath);

  const cfg = {
    eventCode,
    adminPassword,
    timezone,
    boardPageSize,
    boardPageDurationSec,
    nodeEnv,
    staticDir,
    adminStaticDir
  };

  const playerApp = createServerApp(db, content, cfg);
  const adminApp = createAdminApp(
    db,
    content,
    playerApp.engine,
    playerApp.broadcastAll,
    playerApp.registerAdminListener,
    cfg
  );

  playerApp.startTicker();

  const boundPlayerPort = await listenAsync(playerApp.server, port, '0.0.0.0');
  const boundAdminPort = await listenAsync(adminApp.server, adminPort, '127.0.0.1');

  const playerUrl = `http://127.0.0.1:${boundPlayerPort}`;
  const adminUrl = `http://127.0.0.1:${boundAdminPort}`;

  const stop = async () => {
    playerApp.stopTicker();
    await new Promise((resolve) => playerApp.io.close(() => resolve()));
    await new Promise((resolve) => adminApp.io.close(() => resolve()));
    await closeServerAsync(playerApp.server);
    await closeServerAsync(adminApp.server);
    try {
      db.close();
    } catch {
      // ignore if already closed
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore Windows file lock cleanup race
    }
  };

  return {
    attached: false,
    playerUrl,
    adminUrl,
    port: boundPlayerPort,
    adminPort: boundAdminPort,
    eventCode,
    adminPassword,
    dbPath,
    tempDir,
    db,
    content,
    playerApp,
    adminApp,
    stop
  };
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--player-url' && argv[i + 1]) out.playerUrl = argv[++i];
    else if (arg === '--admin-url' && argv[i + 1]) out.adminUrl = argv[++i];
    else if (arg === '--event-code' && argv[i + 1]) out.eventCode = argv[++i];
    else if (arg === '--admin-password' && argv[i + 1]) out.adminPassword = argv[++i];
    else if (arg === '--teams' && argv[i + 1]) out.teamCount = Number(argv[++i]);
  }
  return out;
}

export async function attachOrStartServer(options = {}) {
  const cli = parseCliArgs();
  const playerUrl = options.playerUrl || cli.playerUrl || process.env.PLAYER_URL;
  const adminUrl = options.adminUrl || cli.adminUrl || process.env.ADMIN_URL;
  const eventCode = options.eventCode || cli.eventCode || process.env.EVENT_CODE || 'BLACKOUT2026';
  const adminPassword = options.adminPassword || cli.adminPassword || process.env.ADMIN_PASSWORD || 'stress-admin-password';

  if (playerUrl && adminUrl) {
    return {
      attached: true,
      playerUrl: playerUrl.replace(/\/$/, ''),
      adminUrl: adminUrl.replace(/\/$/, ''),
      eventCode,
      adminPassword,
      dbPath: '(attached external server)',
      stop: async () => {}
    };
  }

  return startIsolatedServer({
    eventCode,
    adminPassword,
    port: options.port ?? 0,
    adminPort: options.adminPort ?? 0
  });
}
