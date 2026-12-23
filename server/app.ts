import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import QRCode from 'qrcode';
import { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import { executeCode } from './compiler/runner.js';
import { executeSql } from './compiler/sqlRunner.js';
import type { AppDatabase } from './db/database.js';
import { ContentStore } from './content/loader.js';
import { buildBoardSnapshot, buildTeamSnapshot } from './dto/snapshots.js';
import { GameEngine, GameError, escapeCsvCell, hashToken } from './engine/gameEngine.js';
import {
  AuthenticatedRequest,
  createAdminSession,
  getAdminFromToken,
  requireAdmin,
  requireLocalhost,
  requireTeam,
  verifyPasswordTimingSafe
} from './middleware/auth.js';
import { createRateLimiter } from './middleware/rateLimit.js';

export interface ServerConfig {
  eventCode: string;
  adminPassword: string;
  timezone: string;
  boardPageSize: number;
  boardPageDurationSec: number;
  nodeEnv: string;
  staticDir?: string;
}

export interface CreatedApp {
  app: express.Express;
  server: http.Server;
  io: SocketIOServer;
  engine: GameEngine;
  broadcastAll: (affectedTeamIds?: string[]) => void;
  startTicker: () => void;
  stopTicker: () => void;
  registerAdminListener: (fn: (revision: number, serverTime: number) => void) => void;
  disconnectTeam: (teamId: string) => void;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      out[k] = v;
    }
  }
  return out;
}

export function createServerApp(
  db: AppDatabase,
  content: ContentStore,
  cfg: ServerConfig,
  engineOpts?: { now?: () => number; rng?: () => number }
): CreatedApp {
  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: true, credentials: true }
  });
  const engine = new GameEngine(db, content, engineOpts);

  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  // Rate limiters
  const joinLimiter = createRateLimiter({ windowMs: 60_000, max: 150, message: 'Too many join attempts.' });
  const actionLimiter = createRateLimiter({
    windowMs: 10_000,
    max: 30,
    keyFn: (req) => (req as AuthenticatedRequest).team?.id || req.ip || 'unknown',
    message: 'Too many submissions. Please wait a moment.'
  });
  const compilerLimiter = createRateLimiter({
    windowMs: 30_000,
    max: 12,
    keyFn: (req) => (req as AuthenticatedRequest).team?.id || req.ip || 'unknown',
    message: 'Compiler rate limit reached. Please wait a few seconds.'
  });
  const adminLoginLimiter = createRateLimiter({ windowMs: 60_000, max: 10, message: 'Too many login attempts.' });

  const broadcastTeam = (teamId: string) => {
    const snap = buildTeamSnapshot(db, content, teamId);
    io.to(`team:${teamId}`).emit('team:update', snap);
  };

  const broadcastAll = (affectedTeamIds?: string[]) => {
    const boardSnap = buildBoardSnapshot(db, content);
    io.to('board').emit('board:update', boardSnap);
    io.to('admin').emit('admin:update', { revision: boardSnap.revision, serverTime: boardSnap.serverTime });
    for (const listener of adminBroadcastListeners) {
      listener(boardSnap.revision, boardSnap.serverTime);
    }

    if (affectedTeamIds && affectedTeamIds.length > 0) {
      for (const tid of affectedTeamIds) {
        broadcastTeam(tid);
      }
    } else {
      for (const [roomName] of io.sockets.adapter.rooms) {
        if (roomName.startsWith('team:')) {
          const tid = roomName.slice(5);
          broadcastTeam(tid);
        }
      }
    }
  };

  const adminBroadcastListeners = new Set<(revision: number, serverTime: number) => void>();

  // Socket.IO auth & room assignment (Player & Board only — Admin runs on its own localhost server)
  io.use((socket, next) => {
    const auth = socket.handshake.auth as { role?: string; token?: string } | undefined;
    const role = auth?.role ?? 'board';

    if (role === 'board') {
      socket.data.role = 'board';
      return next();
    }

    if (role === 'team') {
      const token = typeof auth?.token === 'string' ? auth.token : '';
      const team = engine.getTeamByToken(token);
      if (!team) {
        return next(new Error('UNAUTHORIZED_TEAM'));
      }
      socket.data.role = 'team';
      socket.data.teamId = team.id;
      return next();
    }

    return next(new Error('INVALID_ROLE'));
  });

  io.on('connection', (socket) => {
    const role = socket.data.role as string;
    socket.join('board');

    if (role === 'team' && socket.data.teamId) {
      const tid = socket.data.teamId as string;
      socket.join(`team:${tid}`);
      socket.emit('team:update', buildTeamSnapshot(db, content, tid));
    } else if (role === 'admin') {
      socket.join('admin');
      socket.emit('board:update', buildBoardSnapshot(db, content));
    } else {
      socket.emit('board:update', buildBoardSnapshot(db, content));
    }

    // Explicitly reject any unauthorized client-emitted admin/mutation events
    socket.on('admin:command', () => {
      socket.emit('error:auth', { error: 'Admin commands are not permitted over client sockets.' });
    });
  });

  // --- Health & Public ---
  app.get('/api/health', (_req, res) => {
    try {
      const event = engine.getEventState();
      res.json({
        ok: true,
        status: 'ready',
        db: 'connected',
        eventStatus: event.status,
        serverTime: Date.now()
      });
    } catch {
      res.status(503).json({ ok: false, status: 'unavailable' });
    }
  });

  app.get('/api/public/info', (_req, res) => {
    const { config } = content.get();
    const event = engine.getEventState();
    res.json({
      eventName: config.eventName,
      status: event.status,
      boardFrozen: Boolean(event.board_frozen),
      boardPageSize: cfg.boardPageSize,
      boardPageDurationSec: cfg.boardPageDurationSec,
      timezone: cfg.timezone,
      serverTime: Date.now()
    });
  });

  app.get('/api/board', (_req, res) => {
    engine.processExpiredTimers();
    res.json(buildBoardSnapshot(db, content));
  });

  // --- Team Endpoints ---
  const LoginSchema = z.object({
    teamName: z.string().trim().min(2).max(32),
    password: z.string().trim().min(1).max(64)
  });

  const handleTeamLogin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    try {
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Team name and unique team password are required.', code: 'VALIDATION_ERROR' });
        return;
      }
      const loggedIn = engine.loginTeamWithPassword(parsed.data.teamName, parsed.data.password);
      res.cookie('team_token', loggedIn.teamToken, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000
      });
      broadcastAll();
      res.json({
        teamId: loggedIn.teamId,
        teamToken: loggedIn.teamToken,
        snapshot: buildTeamSnapshot(db, content, loggedIn.teamId)
      });
    } catch (err) {
      next(err);
    }
  };

  app.post('/api/team/login', joinLimiter, handleTeamLogin);
  app.post('/api/team/join', joinLimiter, handleTeamLogin);

  const SignupSchema = z
    .object({
      teamName: z.string().trim().min(2, 'Team name must be at least 2 characters.').max(32),
      password: z.string().trim().min(4, 'Password must be at least 4 characters.').max(64),
      confirmPassword: z.string().trim().min(4).max(64)
    })
    .refine((d) => d.password === d.confirmPassword, {
      message: 'Passwords do not match.'
    });

  app.post('/api/team/signup', joinLimiter, (req, res, next) => {
    try {
      const parsed = SignupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Valid team name and matching password (min 4 chars) are required.',
          code: 'VALIDATION_ERROR'
        });
        return;
      }
      engine.registerTeamWithPassword(parsed.data.teamName, parsed.data.password);
      const loggedIn = engine.loginTeamWithPassword(parsed.data.teamName, parsed.data.password);
      res.cookie('team_token', loggedIn.teamToken, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 24 * 60 * 60 * 1000
      });
      broadcastAll();
      res.json({
        teamId: loggedIn.teamId,
        teamToken: loggedIn.teamToken,
        snapshot: buildTeamSnapshot(db, content, loggedIn.teamId)
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/team/snapshot', requireTeam(engine), (req: AuthenticatedRequest, res) => {
    engine.processExpiredTimers();
    res.json(buildTeamSnapshot(db, content, req.team!.id));
  });

  const AnswerSchema = z.object({
    questionId: z.string().trim().min(1).max(64),
    answer: z.string().max(500)
  });

  app.post('/api/team/phases/:phaseId/answer', requireTeam(engine), actionLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      const phaseId = Number(req.params.phaseId);
      if (!Number.isInteger(phaseId) || phaseId <= 0) {
        res.status(400).json({ error: 'Invalid phase id.', code: 'INVALID_PHASE' });
        return;
      }
      const parsed = AnswerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid answer payload.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.submitAnswer(req.team!.id, phaseId, parsed.data.questionId, parsed.data.answer);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id]);
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  const HintSchema = z.object({
    questionId: z.string().trim().min(1).max(64)
  });

  app.post('/api/team/phases/:phaseId/hint', requireTeam(engine), actionLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      const phaseId = Number(req.params.phaseId);
      if (!Number.isInteger(phaseId) || phaseId <= 0) {
        res.status(400).json({ error: 'Invalid phase id.', code: 'INVALID_PHASE' });
        return;
      }
      const parsed = HintSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid hint request.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.requestHint(req.team!.id, phaseId, parsed.data.questionId);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id]);
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/team/wildcard/open', requireTeam(engine), (req: AuthenticatedRequest, res, next) => {
    try {
      engine.openWildcard(req.team!.id);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id]);
      res.json({ snapshot });
    } catch (err) {
      next(err);
    }
  });

  const WildcardAnswerSchema = z.object({
    answer: z.string().max(500)
  });

  app.post('/api/team/wildcard/answer', requireTeam(engine), actionLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = WildcardAnswerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid wildcard answer.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.submitWildcard(req.team!.id, parsed.data.answer);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll();
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  const TargetSchema = z.object({
    targetTeamId: z.string().trim().min(1).max(64)
  });

  app.post('/api/team/wildcard/target', requireTeam(engine), (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = TargetSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid target team.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.applySabotageTarget(req.team!.id, parsed.data.targetTeamId);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id, parsed.data.targetTeamId]);
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  const MasterCodeSchema = z.object({
    code: z.string().trim().min(1).max(200)
  });

  app.post('/api/team/master-code', requireTeam(engine), actionLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = MasterCodeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid master code submission.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.submitMasterCode(req.team!.id, parsed.data.code);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id]);
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  // --- Tab-Switch Protection Endpoints ---
  const TabViolationSchema = z.object({
    eventType: z.string().trim().min(1).max(40).default('visibilitychange')
  });

  app.post('/api/team/tab-violation', requireTeam(engine), (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = TabViolationSchema.safeParse(req.body ?? {});
      const eventType = parsed.success ? parsed.data.eventType : 'visibilitychange';
      const result = engine.recordTabViolation(req.team!.id, eventType);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      if (!result.deduplicated) {
        broadcastAll([req.team!.id]);
      }
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  const TabUnlockSchema = z.object({
    code: z.string().trim().min(1).max(32)
  });

  app.post('/api/team/tab-unlock', requireTeam(engine), actionLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = TabUnlockSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Authorization code is required.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.verifyTabAuthCode(req.team!.id, parsed.data.code);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id]);
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  // --- Phase 5 Investigation Endpoints ---
  const EvidenceActionSchema = z.object({
    evidenceId: z.string().trim().min(1).max(32)
  });

  app.post('/api/team/phases/:phaseId/investigation/open', requireTeam(engine), (req: AuthenticatedRequest, res, next) => {
    try {
      const phaseId = Number(req.params.phaseId);
      const parsed = EvidenceActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid evidence id.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.openInvestigationEvidence(req.team!.id, phaseId, parsed.data.evidenceId);
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/team/phases/:phaseId/investigation/analyze', requireTeam(engine), actionLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      const phaseId = Number(req.params.phaseId);
      const parsed = EvidenceActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid evidence id.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.analyzeInvestigationEvidence(req.team!.id, phaseId, parsed.data.evidenceId);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id]);
      res.json({ ok: true, ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  const InvestigationSubmitSchema = z.object({
    rootCauseId: z.string().trim().min(1),
    rootCauseEvidenceIds: z.array(z.string().trim().min(1)).default([]),
    claims: z.record(z.string().trim().min(1)),
    timelineOrder: z.array(z.string().trim().min(1)).min(2),
    promptInjectionEvidenceId: z.string().trim().min(1),
    promptInjectionReasonId: z.string().trim().min(1),
    correctiveActionId: z.string().trim().min(1)
  });

  app.post('/api/team/phases/:phaseId/investigation/submit', requireTeam(engine), actionLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      const phaseId = Number(req.params.phaseId);
      const parsed = InvestigationSubmitSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please complete all five parts of the verified incident report.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.submitInvestigationReport(req.team!.id, phaseId, parsed.data);
      const snapshot = buildTeamSnapshot(db, content, req.team!.id);
      broadcastAll([req.team!.id]);
      res.json({ ...result, snapshot });
    } catch (err) {
      next(err);
    }
  });

  // --- Phase 4 Code Compiler Endpoint ---
  const CompilerRunSchema = z.object({
    language: z.enum(['cpp', 'java']),
    code: z.string().max(32_768).refine((s) => s.trim().length > 0, 'Source code cannot be empty'),
    stdin: z.string().max(8_192).optional().default('')
  });

  app.post('/api/team/compiler/run', requireTeam(engine), compilerLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      engine.assertPlayerCanCompile(req.team!.id);
      const parsed = CompilerRunSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid compiler request.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = await executeCode(parsed.data.language, parsed.data.code, parsed.data.stdin);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Phase 3 SQL Compiler Endpoint ---
  const SqlRunSchema = z.object({
    sql: z.string().max(32_768).refine((s) => s.trim().length > 0, 'SQL query cannot be empty')
  });

  app.post('/api/team/compiler/sql', requireTeam(engine), compilerLimiter, (req: AuthenticatedRequest, res, next) => {
    try {
      engine.assertPlayerCanCompile(req.team!.id);
      const parsed = SqlRunSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'SQL query cannot be empty.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = executeSql(parsed.data.sql);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // Static frontend serving (production player app only)
  if (cfg.staticDir && fs.existsSync(cfg.staticDir)) {
    app.use(express.static(cfg.staticDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) return next();
      res.sendFile(path.join(cfg.staticDir!, 'index.html'));
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof GameError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    console.error('[player-server error]', err);
    res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
  });

  let ticker: ReturnType<typeof setInterval> | null = null;
  const startTicker = () => {
    if (ticker) return;
    ticker = setInterval(() => {
      try {
        const res = engine.processExpiredTimers();
        if (res.changed) {
          broadcastAll(res.expiredTeamIds);
        }
      } catch (err) {
        console.error('[ticker error]', err);
      }
    }, 1000);
    ticker.unref?.();
  };

  const stopTicker = () => {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  };

  const disconnectTeam = (teamId: string) => {
    io.to(`team:${teamId}`).emit('team:removed', { teamId });
    io.in(`team:${teamId}`).disconnectSockets(true);
  };

  return {
    app,
    server,
    io,
    engine,
    broadcastAll,
    startTicker,
    stopTicker,
    registerAdminListener: (fn: (rev: number, st: number) => void) => adminBroadcastListeners.add(fn),
    disconnectTeam
  };
}

export interface CreatedAdminApp {
  app: express.Express;
  server: http.Server;
  io: SocketIOServer;
}

export function createAdminApp(
  db: AppDatabase,
  content: ContentStore,
  engine: GameEngine,
  broadcastAll: (affectedTeamIds?: string[]) => void,
  registerAdminListener: (fn: (revision: number, serverTime: number) => void) => void,
  cfg: ServerConfig & { adminStaticDir?: string },
  disconnectTeam?: (teamId: string) => void
): CreatedAdminApp {
  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: true, credentials: true }
  });

  app.use(requireLocalhost);
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  const adminLoginLimiter = createRateLimiter({ windowMs: 60_000, max: 10, message: 'Too many login attempts.' });

  io.use((socket, next) => {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const auth = socket.handshake.auth as { token?: string } | undefined;
    const token = cookies.admin_token || (typeof auth?.token === 'string' ? auth.token : '');
    const adminId = getAdminFromToken(db, token);
    if (!adminId) {
      return next(new Error('UNAUTHORIZED_ADMIN'));
    }
    socket.data.adminId = adminId;
    return next();
  });

  io.on('connection', (socket) => {
    socket.join('admin');
    const boardSnap = buildBoardSnapshot(db, content);
    socket.emit('admin:update', { revision: boardSnap.revision, serverTime: boardSnap.serverTime });
  });

  registerAdminListener((revision, serverTime) => {
    io.to('admin').emit('admin:update', { revision, serverTime });
  });

  const AdminLoginSchema = z.object({
    password: z.string().min(1).max(128)
  });

  app.post('/api/admin/login', adminLoginLimiter, (req, res) => {
    const parsed = AdminLoginSchema.safeParse(req.body);
    if (!parsed.success || !verifyPasswordTimingSafe(parsed.data.password, cfg.adminPassword)) {
      res.status(401).json({ error: 'Invalid admin password.', code: 'INVALID_CREDENTIALS' });
      return;
    }
    const token = createAdminSession(db, 'admin');
    res.cookie('admin_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 12 * 60 * 60 * 1000
    });
    res.json({ ok: true, adminId: 'admin' });
  });

  app.post('/api/admin/logout', requireAdmin(db), (req, res) => {
    const rawToken = typeof req.cookies?.admin_token === 'string' ? req.cookies.admin_token : '';
    if (rawToken) {
      db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(hashToken(rawToken));
    }
    res.clearCookie('admin_token');
    res.json({ ok: true });
  });

  app.get('/api/admin/session', (req, res) => {
    const rawToken = typeof req.cookies?.admin_token === 'string' ? req.cookies.admin_token : '';
    const adminId = getAdminFromToken(db, rawToken);
    res.json({ authenticated: Boolean(adminId), adminId: adminId ?? null });
  });

  app.get('/api/admin/overview', requireAdmin(db), (req, res) => {
    engine.processExpiredTimers();
    const { questions, config, loadedAt } = content.get();
    const event = engine.getEventState();
    const now = Date.now();

    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const limit = Math.min(100, Math.max(5, Number(req.query.limit ?? 25) || 25));

    const allRanked = engine.getRankedTeamsWithTiming();
    const filtered = search ? allRanked.filter((t) => t.name_lower.includes(search)) : allRanked;
    const total = filtered.length;
    const paged = filtered.slice((page - 1) * limit, page * limit);
    const totalQuestions = questions.phases.reduce((sum, p) => sum + p.questions.length, 0);

    const teams = paged.map((t) => {
      const rank = allRanked.findIndex((r) => r.id === t.id) + 1;
      const stats = db
        .prepare(
          `SELECT COALESCE(SUM(wrong_count), 0) as wrongCount, COALESCE(SUM(hints_used), 0) as hintsUsed,
                  COALESCE(SUM(is_correct), 0) as solvedCount
           FROM question_attempts WHERE team_id = ?`
        )
        .get(t.id) as { wrongCount: number; hintsUsed: number; solvedCount: number };
      const activePhase = db
        .prepare(`SELECT phase_id, ends_at, remaining_ms FROM team_phases WHERE team_id = ? AND status = 'active'`)
        .get(t.id) as { phase_id: number; ends_at: number | null; remaining_ms: number | null } | undefined;
      const cluesCollected = (
        db.prepare('SELECT COUNT(*) as cnt FROM team_phases WHERE team_id = ? AND clue_awarded = 1').get(t.id) as {
          cnt: number;
        }
      ).cnt;
      const wc = db.prepare('SELECT status FROM wildcard_state WHERE team_id = ?').get(t.id) as
        | { status: string }
        | undefined;
      const pendingViolation = db
        .prepare(`SELECT id, violation_number as violationNumber, event_type as eventType, detected_at as detectedAt FROM tab_violations WHERE team_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`)
        .get(t.id) as { id: number; violationNumber: number; eventType: string; detectedAt: number } | undefined;
      const inv = db
        .prepare('SELECT status, best_score as bestScore, attempts_used as attemptsUsed, queries_used as queriesUsed, completed, clue_awarded as clueAwarded, opened_evidence_json as openedJson FROM investigation_state WHERE team_id = ?')
        .get(t.id) as
        | { status: string; bestScore: number; attemptsUsed: number; queriesUsed: number; completed: number; clueAwarded: number; openedJson: string }
        | undefined;

      const remainingSec = activePhase
        ? event.status === 'paused'
          ? Math.round(Math.max(0, activePhase.remaining_ms ?? 0) / 1000)
          : activePhase.ends_at
          ? Math.round(Math.max(0, activePhase.ends_at - now) / 1000)
          : null
        : null;

      return {
        id: t.id,
        name: t.name,
        variant: t.variant,
        rank,
        score: t.score,
        phasesCompleted: t.phases_completed,
        currentPhaseId: t.current_phase_id,
        activePhaseEndsAt: activePhase?.ends_at ?? null,
        activePhaseRemainingMs: activePhase?.remaining_ms ?? null,
        remainingSec,
        questionsCompleted: stats.solvedCount,
        questionsRemaining: Math.max(0, totalQuestions - stats.solvedCount),
        cluesCollected,
        wildcardStatus: wc?.status ?? 'locked',
        tabLocked: Boolean(t.tab_locked),
        tabViolations: t.tab_violations,
        eventCompleted: Boolean(t.event_completed),
        pendingViolation: pendingViolation ?? null,
        investigation: inv
          ? {
              status: inv.status,
              bestScore: inv.bestScore,
              attemptsUsed: inv.attemptsUsed,
              queriesUsed: inv.queriesUsed,
              completed: Boolean(inv.completed),
              clueAwarded: Boolean(inv.clueAwarded),
              evidenceOpenedCount: (JSON.parse(inv.openedJson || '[]') as unknown[]).length
            }
          : null,
        shields: t.shields,
        sabotageStealLoss: t.sabotage_steal_loss,
        wrongCount: stats.wrongCount,
        hintsUsed: stats.hintsUsed,
        totalCompletionDurationMs: t.totalCompletionDurationMs,
        latestCompletedAt: t.latestCompletedAt,
        eligibleForFinalRanking: t.eligibleForFinalRanking,
        phaseTimings: t.phaseTimings,
        createdAt: t.created_at
      };
    });

    res.json({
      winner: engine.getWinnerSummary(),
      event: {
        name: config.eventName,
        status: event.status,
        boardFrozen: Boolean(event.board_frozen),
        revision: event.revision,
        timezone: cfg.timezone,
        contentLoadedAt: loadedAt
      },
      phases: questions.phases.map((p) => ({
        id: p.id,
        title: p.title,
        timeLimitSec: p.timeLimitSec,
        questionCount: p.questions.length
      })),
      teams,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
    });
  });

  app.post('/api/admin/event/start', requireAdmin(db), (req: AuthenticatedRequest, res) => {
    engine.startEvent(req.adminId!);
    broadcastAll();
    res.json({ ok: true });
  });

  app.post('/api/admin/event/pause', requireAdmin(db), (req: AuthenticatedRequest, res) => {
    engine.pauseEvent(req.adminId!);
    broadcastAll();
    res.json({ ok: true });
  });

  app.post('/api/admin/event/resume', requireAdmin(db), (req: AuthenticatedRequest, res) => {
    engine.resumeEvent(req.adminId!);
    broadcastAll();
    res.json({ ok: true });
  });

  app.post('/api/admin/event/finish', requireAdmin(db), (req: AuthenticatedRequest, res) => {
    engine.finishEvent(req.adminId!);
    broadcastAll();
    res.json({ ok: true });
  });

  app.post('/api/admin/board/freeze', requireAdmin(db), (req: AuthenticatedRequest, res) => {
    const frozen = Boolean(req.body?.frozen);
    engine.setBoardFrozen(frozen, req.adminId!);
    broadcastAll();
    res.json({ ok: true, frozen });
  });

  app.post('/api/admin/phases/:phaseId/start', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const phaseId = Number(req.params.phaseId);
      const teamId = typeof req.body?.teamId === 'string' && req.body.teamId ? req.body.teamId : null;
      engine.startPhaseForAllOrTeam(phaseId, teamId, req.adminId!);
      broadcastAll(teamId ? [teamId] : undefined);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  const ScoreAdjustSchema = z.object({
    delta: z.number().int().min(-1000).max(1000),
    reason: z.string().trim().max(200).optional().default('')
  });

  app.post('/api/admin/teams/:teamId/score', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      const parsed = ScoreAdjustSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid integer delta is required.', code: 'VALIDATION_ERROR' });
        return;
      }
      const newScore = engine.adjustTeamScore(teamId, parsed.data.delta, parsed.data.reason, req.adminId!);
      broadcastAll([teamId]);
      res.json({ ok: true, score: newScore });
    } catch (err) {
      next(err);
    }
  });

  const TimeAdjustSchema = z.object({
    mode: z.enum(['add', 'reduce', 'set']),
    durationSec: z.number().int().min(0).max(7200),
    reason: z.string().trim().max(200).optional().default('')
  });

  app.post('/api/admin/teams/:teamId/time', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      const parsed = TimeAdjustSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid mode and durationSec are required.', code: 'VALIDATION_ERROR' });
        return;
      }
      const result = engine.adjustPlayerTime(teamId, parsed.data.mode, parsed.data.durationSec, parsed.data.reason, req.adminId!);
      broadcastAll([teamId]);
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  const CreateTeamSchema = z.object({
    teamName: z.string().trim().min(2).max(32),
    password: z.string().trim().max(64).optional()
  });

  app.post('/api/admin/teams', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = CreateTeamSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid team name (2–32 chars) is required.', code: 'VALIDATION_ERROR' });
        return;
      }
      const created = engine.registerTeamWithPassword(parsed.data.teamName, parsed.data.password);
      broadcastAll();
      res.json({ ok: true, ...created });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/teams/:teamId/password', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      const customPw = typeof req.body?.password === 'string' ? req.body.password : undefined;
      const result = engine.resetTeamPassword(teamId, req.adminId!, customPw);
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/teams/:teamId/reopen', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      engine.reopenCompletedTeam(teamId, req.adminId!);
      broadcastAll([teamId]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/teams/:teamId/tab-auth-code', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      const result = engine.generateTabAuthCode(teamId, req.adminId!);
      broadcastAll([teamId]);
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/teams/:teamId/variant', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      const variant = req.body?.variant;
      if (variant !== 'A' && variant !== 'B') {
        res.status(400).json({ error: 'Variant must be A or B.', code: 'VALIDATION_ERROR' });
        return;
      }
      engine.reassignTeamVariant(teamId, variant, req.adminId!);
      broadcastAll([teamId]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/teams/:teamId/reset', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      engine.resetTeam(teamId, req.adminId!);
      broadcastAll([teamId]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/admin/teams/:teamId', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      const removed = engine.removeTeam(teamId, req.adminId!);
      disconnectTeam?.(teamId);
      broadcastAll();
      res.json({ ok: true, teamId, teamName: removed.teamName });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/admin/teams/:teamId/investigation', requireAdmin(db), (req, res) => {
    const teamId = String(req.params.teamId);
    const state = db.prepare('SELECT * FROM investigation_state WHERE team_id = ?').get(teamId);
    const submissions = db
      .prepare('SELECT id, attempt_number as attemptNumber, score, breakdown_json as breakdownJson, payload_json as payloadJson, passed, submitted_at as submittedAt FROM investigation_submissions WHERE team_id = ? ORDER BY attempt_number DESC')
      .all(teamId);
    res.json({ state: state ?? null, submissions });
  });

  app.post('/api/admin/teams/:teamId/investigation/reset', requireAdmin(db), (req: AuthenticatedRequest, res, next) => {
    try {
      const teamId = String(req.params.teamId);
      engine.resetInvestigation(teamId, req.adminId!);
      broadcastAll([teamId]);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/content/reload', requireAdmin(db), (_req, res) => {
    const result = content.reload();
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    broadcastAll();
    res.json({ ok: true, loadedAt: result.loadedAt });
  });

  app.get('/api/admin/audit', requireAdmin(db), (req, res) => {
    const teamId = typeof req.query.teamId === 'string' && req.query.teamId ? req.query.teamId : null;
    const reasonType = typeof req.query.reasonType === 'string' && req.query.reasonType ? req.query.reasonType : null;
    const actor = typeof req.query.actor === 'string' && req.query.actor ? req.query.actor : null;
    const limit = Math.min(200, Math.max(10, Number(req.query.limit ?? 50) || 50));

    const where: string[] = [];
    const params: unknown[] = [];
    if (teamId) {
      where.push('l.team_id = ?');
      params.push(teamId);
    }
    if (reasonType) {
      where.push('l.reason_type = ?');
      params.push(reasonType);
    }
    if (actor) {
      where.push('l.actor = ?');
      params.push(actor);
    }

    const sql = `
      SELECT l.id, l.team_id as teamId, t.name as teamName, l.delta, l.score_before as scoreBefore,
             l.score_after as scoreAfter, l.reason_type as reasonType, l.reason_detail as reasonDetail,
             l.actor, l.created_at as createdAt
      FROM score_ledger l
      LEFT JOIN teams t ON t.id = l.team_id
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY l.id DESC
      LIMIT ?
    `;
    params.push(limit);
    const rows = db.prepare(sql).all(...params);
    res.json({ timezone: cfg.timezone, entries: rows });
  });

  app.get('/api/admin/export.csv', requireAdmin(db), (_req, res) => {
    const ranked = engine.getRankedTeams();
    const subs = db.prepare('SELECT team_id, placement, bonus_awarded, submitted_at FROM master_code_submissions').all() as Array<{
      team_id: string;
      placement: number;
      bonus_awarded: number;
      submitted_at: number;
    }>;
    const subMap = new Map(subs.map((s) => [s.team_id, s]));

    const header = ['Rank', 'Player Name', 'Variant', 'Score', 'Phases Completed', 'Master Code Placement', 'Final Bonus', `Timestamp (${cfg.timezone})`];
    const lines = [header.map(escapeCsvCell).join(',')];

    ranked.forEach((t, idx) => {
      const sub = subMap.get(t.id);
      const formattedTime = new Date(t.score_reached_at).toLocaleString('en-GB', { timeZone: cfg.timezone });
      lines.push(
        [
          idx + 1,
          t.name,
          t.variant,
          t.score,
          t.phases_completed,
          sub ? sub.placement : '',
          sub ? sub.bonus_awarded : 0,
          formattedTime
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="operation-blackout-results.csv"');
    res.send(lines.join('\r\n'));
  });

  app.get('/api/admin/qr', requireAdmin(db), async (req, res) => {
    const targetUrl = typeof req.query.url === 'string' && req.query.url ? req.query.url : `http://localhost:${process.env.PORT || 3000}/`;
    const dataUrl = await QRCode.toDataURL(targetUrl, {
      margin: 2,
      width: 280,
      color: { dark: '#00ff9c', light: '#060911' }
    });
    res.json({ url: targetUrl, dataUrl });
  });

  if (cfg.adminStaticDir && fs.existsSync(cfg.adminStaticDir)) {
    app.use(express.static(cfg.adminStaticDir, { index: 'admin.html' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) return next();
      res.sendFile(path.join(cfg.adminStaticDir!, 'admin.html'));
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof GameError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    console.error('[admin-server error]', err);
    res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
  });

  return { app, server, io };
}
