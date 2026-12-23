import 'dotenv/config';
import path from 'node:path';
import { ContentStore } from '../content/loader.js';
import { openDatabase } from '../db/database.js';
import { GameEngine } from '../engine/gameEngine.js';

const databasePath = process.env.DATABASE_PATH || './data/blackout.db';
const db = openDatabase(path.resolve(process.cwd(), databasePath));
const content = new ContentStore();
const engine = new GameEngine(db, content);

const demoTeams = [
  'Team Nova',
  'Cipher Squad',
  'Root Access',
  'Packet Phantoms',
  'Null Pointers',
  'Grid Breakers'
];

engine.startEvent('seed-script');

const joined: Array<{ name: string; teamId: string }> = [];
for (const name of demoTeams) {
  try {
    const res = engine.registerTeamWithPassword(name);
    joined.push({ name, teamId: res.teamId });
    console.log(`Created ${name} (password: ${res.password}, variant: ${res.variant})`);
  } catch {
    const existing = db.prepare('SELECT id FROM teams WHERE name_lower = ?').get(name.toLowerCase()) as { id: string } | undefined;
    if (existing) {
      joined.push({ name, teamId: existing.id });
      console.log(`Skipped ${name} (already exists)`);
    }
  }
}

// Give realistic varied progress so the leaderboard looks alive
const { questions } = content.get();
if (joined[0]) {
  // Team Nova clears phase 1 & 2
  const t = db.prepare('SELECT variant FROM teams WHERE id = ?').get(joined[0].teamId) as { variant: 'A' | 'B' };
  for (const p of questions.phases.slice(0, 2)) {
    for (const q of p.questions) {
      try {
        engine.submitAnswer(joined[0].teamId, p.id, q.id, q.variants[t.variant].answer);
      } catch { /* ignore */ }
    }
  }
}
if (joined[1]) {
  // Cipher Squad clears phase 1 and uses a hint
  const t = db.prepare('SELECT variant FROM teams WHERE id = ?').get(joined[1].teamId) as { variant: 'A' | 'B' };
  const p1 = questions.phases[0];
  try {
    engine.requestHint(joined[1].teamId, p1.id, p1.questions[0].id);
    for (const q of p1.questions) {
      engine.submitAnswer(joined[1].teamId, p1.id, q.id, q.variants[t.variant].answer);
    }
  } catch { /* ignore */ }
}
if (joined[2]) {
  // Root Access solves p1q1
  const t = db.prepare('SELECT variant FROM teams WHERE id = ?').get(joined[2].teamId) as { variant: 'A' | 'B' };
  const p1 = questions.phases[0];
  try {
    engine.submitAnswer(joined[2].teamId, p1.id, p1.questions[0].id, p1.questions[0].variants[t.variant].answer);
  } catch { /* ignore */ }
}

console.log('\nSeed complete: 6 demo teams ready.');
db.close();
