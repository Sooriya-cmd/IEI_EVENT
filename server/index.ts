import dotenv from 'dotenv';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminApp, createServerApp } from './app.js';
import { ContentStore } from './content/loader.js';
import { openDatabase } from './db/database.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), override: true });

const args = new Set(process.argv.slice(2));
const nodeEnv = args.has('--prod')
  ? 'production'
  : args.has('--dev')
  ? 'development'
  : process.env.NODE_ENV || 'development';
const port = Number(process.env.PORT || 3000);
const adminPort = Number(process.env.ADMIN_PORT || 3001);
const host = process.env.HOST || '0.0.0.0';
const eventCode = process.env.EVENT_CODE || (nodeEnv === 'production' ? '' : 'BLACKOUT2026');
const adminPassword = process.env.ADMIN_PASSWORD || (nodeEnv === 'production' ? '' : 'admin123');
const databasePath = process.env.DATABASE_PATH || './data/blackout.db';
const timezone = process.env.TIMEZONE || 'Asia/Kolkata';
const boardPageSize = Number(process.env.BOARD_PAGE_SIZE || 10);
const boardPageDurationSec = Number(process.env.BOARD_PAGE_DURATION_SEC || 12);

if (nodeEnv === 'production') {
  const missing: string[] = [];
  if (!eventCode) missing.push('EVENT_CODE');
  if (!adminPassword || adminPassword === 'change-this-admin-password') missing.push('ADMIN_PASSWORD');
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET === 'change-this-long-random-session-secret') {
    missing.push('SESSION_SECRET');
  }
  if (missing.length > 0) {
    console.error(`[startup] Missing or insecure production environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }
}

const contentDir = path.resolve(process.cwd(), 'content');
const content = new ContentStore(contentDir);
const db = openDatabase(path.resolve(process.cwd(), databasePath));

const staticDir = nodeEnv === 'production' ? path.resolve(process.cwd(), 'dist') : undefined;
const adminStaticDir = nodeEnv === 'production' ? path.resolve(process.cwd(), 'dist-admin') : undefined;

const playerApp = createServerApp(db, content, {
  eventCode,
  adminPassword,
  timezone,
  boardPageSize,
  boardPageDurationSec,
  nodeEnv,
  staticDir
});

const adminApp = createAdminApp(
  db,
  content,
  playerApp.engine,
  playerApp.broadcastAll,
  playerApp.registerAdminListener,
  {
    eventCode,
    adminPassword,
    timezone,
    boardPageSize,
    boardPageDurationSec,
    nodeEnv,
    adminStaticDir
  },
  playerApp.disconnectTeam
);

// Hot-reload content in development mode
if (nodeEnv === 'development' && fs.existsSync(contentDir)) {
  let debounce: ReturnType<typeof setTimeout> | null = null;
  fs.watch(contentDir, { recursive: true }, (_eventType, filename) => {
    if (!filename || !filename.endsWith('.json')) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      const res = content.reload();
      if (res.ok) {
        console.log(`[content] Hot-reloaded content at ${res.loadedAt}`);
        playerApp.broadcastAll();
      } else {
        console.warn(`[content] Hot-reload ignored (validation failed):\n${res.error}`);
      }
    }, 250);
  });
}

playerApp.startTicker();

playerApp.server.listen(port, host, () => {
  const nets = os.networkInterfaces();
  const lanIps: string[] = [];
  for (const list of Object.values(nets)) {
    for (const iface of list ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        lanIps.push(iface.address);
      }
    }
  }
  if (nodeEnv === 'production') {
    console.log(`\nOperation Blackout Player & Board server running (production)`);
    console.log(`  Local:   http://localhost:${port}/`);
    for (const ip of lanIps) {
      console.log(`  LAN:     http://${ip}:${port}/`);
    }
    console.log(`  Board:   http://localhost:${port}/board`);
    for (const ip of lanIps) {
      console.log(`  Board LAN: http://${ip}:${port}/board`);
    }
  } else {
    console.log(`\nOperation Blackout API & Socket backend running (development)`);
    console.log(`  Backend: http://localhost:${port}`);
    console.log(`  Player (Vite):      http://localhost:5173/`);
    for (const ip of lanIps) {
      console.log(`  Player LAN (Vite):  http://${ip}:5173/`);
    }
    console.log(`  Leaderboard (Vite): http://localhost:5173/board`);
  }
});

adminApp.server.listen(adminPort, '127.0.0.1', () => {
  console.log(`Operation Blackout Admin API running (LOCALHOST ONLY)`);
  if (nodeEnv === 'production') {
    console.log(`  Admin Console: http://127.0.0.1:${adminPort}/\n`);
  } else {
    console.log(`  Admin API:     http://127.0.0.1:${adminPort}`);
    console.log(`  Admin (Vite):  http://127.0.0.1:4174/\n`);
  }
});

function shutdown(signal: string) {
  console.log(`\n[shutdown] Received ${signal}, closing gracefully...`);
  playerApp.stopTicker();
  playerApp.io.close();
  adminApp.io.close();
  adminApp.server.close();
  playerApp.server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
