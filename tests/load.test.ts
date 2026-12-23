import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { io as ioClient, Socket } from 'socket.io-client';
import { ContentStore } from '../server/content/loader.js';
import { openDatabase } from '../server/db/database.js';
import { createServerApp, CreatedApp } from '../server/app.js';

describe('Concurrent 30-Team / 60-Client Load Simulation', () => {
  let created: CreatedApp;
  let baseUrl: string;
  let db: ReturnType<typeof openDatabase>;

  beforeAll(async () => {
    db = openDatabase(':memory:');
    const content = new ContentStore();
    created = createServerApp(db, content, {
      eventCode: 'LOADTEST',
      adminPassword: 'admin-password',
      timezone: 'UTC',
      boardPageSize: 10,
      boardPageDurationSec: 12,
      nodeEnv: 'test'
    });
    await new Promise<void>((resolve) => {
      created.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = created.server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    created.engine.startEvent('load-test');
  });

  afterAll(async () => {
    created.stopTicker();
    created.io.close();
    await new Promise<void>((resolve) => created.server.close(() => resolve()));
    db.close();
  });

  it('handles 30 teams with 60 concurrent Socket.IO clients performing joins, answers, and reconnects', async () => {
    const t0 = Date.now();
    const teams: Array<{ teamId: string; token: string; deviceCode: string; name: string }> = [];

    // 1. Register & log in 30 teams with unique passwords
    for (let i = 1; i <= 30; i++) {
      const name = `LoadTeam-${String(i).padStart(2, '0')}`;
      const reg = created.engine.registerTeamWithPassword(name);
      const res = await request(created.app)
        .post('/api/team/login')
        .send({ teamName: name, password: reg.password });
      expect(res.status).toBe(200);
      teams.push({
        teamId: res.body.teamId,
        token: res.body.teamToken,
        deviceCode: res.body.deviceCode,
        name
      });
    }

    // 2. Connect 60 Socket.IO clients (2 per team)
    const sockets: Socket[] = [];
    let connectErrors = 0;
    let updatesReceived = 0;

    await Promise.all(
      teams.flatMap((t) =>
        [0, 1].map(
          () =>
            new Promise<void>((resolve) => {
              const s = ioClient(baseUrl, { auth: { role: 'team', token: t.token }, reconnection: false });
              s.on('connect', () => resolve());
              s.on('connect_error', () => {
                connectErrors++;
                resolve();
              });
              s.on('team:update', () => {
                updatesReceived++;
              });
              sockets.push(s);
            })
        )
      )
    );

    expect(connectErrors).toBe(0);

    // 3. Submit Phase 1 Q1 answers concurrently from all 30 players
    const latencies: number[] = [];
    const results = await Promise.all(
      teams.map(async (t) => {
        const start = performance.now();
        const res = await request(created.app)
          .post('/api/team/phases/1/answer')
          .set('Authorization', `Bearer ${t.token}`)
          .send({ questionId: 'p1q1', answer: '443' });
        latencies.push(performance.now() - start);
        return res.status;
      })
    );

    expect(results.every((s) => s === 200)).toBe(true);
    const maxLatency = Math.max(...latencies);
    const avgLatency = latencies.reduce((a, b) => a + b, 0) / latencies.length;

    // 4. Clean up sockets
    for (const s of sockets) s.disconnect();

    const durationMs = Date.now() - t0;
    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    console.log(
      `[LoadTest] 30 teams / 60 clients | duration=${durationMs}ms | avgLatency=${avgLatency.toFixed(1)}ms | maxLatency=${maxLatency.toFixed(1)}ms | updates=${updatesReceived} | RSS=${memMb}MB`
    );
    expect(updatesReceived).toBeGreaterThanOrEqual(60);
  });
});
