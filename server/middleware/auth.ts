import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppDatabase } from '../db/database.js';
import { GameEngine, TeamRow, hashToken } from '../engine/gameEngine.js';

export interface AuthenticatedRequest extends Request {
  team?: TeamRow;
  adminId?: string;
}

export function verifyPasswordTimingSafe(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function extractTeamToken(req: Request): string {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookieToken = req.cookies?.team_token;
  if (typeof cookieToken === 'string') {
    return cookieToken.trim();
  }
  return '';
}

export function requireTeam(engine: GameEngine) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const token = extractTeamToken(req);
    const team = engine.getTeamByToken(token);
    if (!team) {
      res.status(401).json({ error: 'Unauthorized team session.', code: 'UNAUTHORIZED' });
      return;
    }
    req.team = team;
    next();
  };
}

export function createAdminSession(db: AppDatabase, adminId = 'admin', ttlMs = 12 * 60 * 60 * 1000): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  db.prepare('INSERT INTO admin_sessions (token_hash, admin_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    tokenHash,
    adminId,
    now,
    now + ttlMs
  );
  return rawToken;
}

export function getAdminFromToken(db: AppDatabase, rawToken: string): string | null {
  if (!rawToken) return null;
  const h = hashToken(rawToken);
  const row = db.prepare('SELECT admin_id, expires_at FROM admin_sessions WHERE token_hash = ?').get(h) as
    | { admin_id: string; expires_at: number }
    | undefined;
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(h);
    return null;
  }
  return row.admin_id;
}

export function requireAdmin(db: AppDatabase) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const rawToken = typeof req.cookies?.admin_token === 'string' ? req.cookies.admin_token : '';
    const adminId = getAdminFromToken(db, rawToken);
    if (!adminId) {
      res.status(401).json({ error: 'Admin authentication required.', code: 'ADMIN_UNAUTHORIZED' });
      return;
    }
    // Basic CSRF protection on state-changing requests: require custom header
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const xRequested = req.headers['x-requested-with'];
      if (xRequested !== 'XMLHttpRequest' && xRequested !== 'OperationBlackout') {
        res.status(403).json({ error: 'Missing CSRF protection header.', code: 'CSRF_FAILED' });
        return;
      }
    }
    req.adminId = adminId;
    next();
  };
}

export function requireLocalhost(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || req.socket.remoteAddress || '';
  const normalized = ip.replace(/^::ffff:/, '');
  if (normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost') {
    next();
    return;
  }
  res.status(403).json({ error: 'Admin access is restricted to localhost.', code: 'LOCALHOST_ONLY' });
}
