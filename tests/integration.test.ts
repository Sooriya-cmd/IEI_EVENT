import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { ContentStore } from '../server/content/loader.js';
import { openDatabase } from '../server/db/database.js';
import { createAdminApp, createServerApp, CreatedAdminApp, CreatedApp } from '../server/app.js';

describe('API, Separation & Socket Security Integration Tests', () => {
  let created: CreatedApp;
  let adminCreated: CreatedAdminApp;
  let baseUrl: string;
  let db: ReturnType<typeof openDatabase>;

  beforeAll(async () => {
    db = openDatabase(':memory:');
    const content = new ContentStore();
    const cfg = {
      eventCode: 'TESTCODE',
      adminPassword: 'secret-admin-password',
      timezone: 'UTC',
      boardPageSize: 10,
      boardPageDurationSec: 12,
      nodeEnv: 'test'
    };
    created = createServerApp(db, content, cfg, { rng: () => 0.1 });
    adminCreated = createAdminApp(
      db,
      content,
      created.engine,
      created.broadcastAll,
      created.registerAdminListener,
      cfg
    );

    await new Promise<void>((resolve) => {
      created.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = created.server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    created.engine.startEvent('test');
  });

  afterAll(async () => {
    created.stopTicker();
    created.io.close();
    adminCreated.io.close();
    await new Promise<void>((resolve) => created.server.close(() => resolve()));
    db.close();
  });

  it('never exposes answers, investigation answerKey, or master code in player/board payloads', async () => {
    const joinRes = await request(created.app)
      .post('/api/team/join')
      .send({ teamName: 'SecPlayer', eventCode: 'TESTCODE' });
    expect(joinRes.status).toBe(200);
    const token = joinRes.body.teamToken as string;

    const snapStr = JSON.stringify(joinRes.body.snapshot);
    expect(snapStr).not.toContain('443-0000-10-13-20');
    expect(snapStr).not.toContain('answerKey');
    expect(snapStr).not.toContain('expectedRootCauseId');

    const boardRes = await request(created.app).get('/api/board');
    expect(boardRes.status).toBe(200);
    const boardStr = JSON.stringify(boardRes.body);
    expect(boardStr).not.toContain('443-0000-10-13-20');
    expect(boardStr).not.toContain(token);
  });

  it('keeps admin routes off the player server and protects the localhost admin server', async () => {
    // Player server must NOT expose /api/admin/overview
    const playerAdminAttempt = await request(created.app).get('/api/admin/overview');
    expect(playerAdminAttempt.status).toBe(404);

    // Admin server requires auth
    const unauth = await request(adminCreated.app).get('/api/admin/overview');
    expect(unauth.status).toBe(401);

    // Player socket cannot join admin or emit admin commands
    const joinRes = await request(created.app)
      .post('/api/team/join')
      .send({ teamName: 'SocketPlayer', eventCode: 'TESTCODE' });
    const token = joinRes.body.teamToken as string;

    const socket = ioClient(baseUrl, { auth: { role: 'team', token } });
    const errMsg = await new Promise<string>((resolve) => {
      socket.on('error:auth', (d: { error: string }) => resolve(d.error));
      socket.on('connect', () => {
        socket.emit('admin:command', { action: 'pause' });
      });
    });
    expect(errMsg).toContain('not permitted');
    socket.disconnect();
  });

  it('enforces single-player unique names and supports admin login, time adjust, tab auth, and CSV export', async () => {
    const j1 = await request(created.app)
      .post('/api/team/join')
      .send({ teamName: 'SoloOne', eventCode: 'TESTCODE' });
    expect(j1.status).toBe(200);

    const dup = await request(created.app)
      .post('/api/team/join')
      .send({ teamName: 'SoloOne', eventCode: 'TESTCODE' });
    expect(dup.status).toBe(409);

    // Trigger tab violation
    const viol = await request(created.app)
      .post('/api/team/tab-violation')
      .set('Authorization', `Bearer ${j1.body.teamToken}`)
      .send({ eventType: 'visibilitychange' });
    expect(viol.status).toBe(200);
    expect(viol.body.locked).toBe(true);

    // Admin login on localhost admin app
    const agent = request.agent(adminCreated.app);
    const login = await agent.post('/api/admin/login').send({ password: 'secret-admin-password' });
    expect(login.status).toBe(200);

    const authCodeRes = await agent
      .post(`/api/admin/teams/${j1.body.teamId}/tab-auth-code`)
      .set('X-Requested-With', 'OperationBlackout');
    expect(authCodeRes.status).toBe(200);
    expect(authCodeRes.body.code).toBeTruthy();

    const unlock = await request(created.app)
      .post('/api/team/tab-unlock')
      .set('Authorization', `Bearer ${j1.body.teamToken}`)
      .send({ code: authCodeRes.body.code });
    expect(unlock.status).toBe(200);
    expect(unlock.body.unlocked).toBe(true);

    const timeAdj = await agent
      .post(`/api/admin/teams/${j1.body.teamId}/time`)
      .set('X-Requested-With', 'OperationBlackout')
      .send({ mode: 'add', durationSec: 120, reason: 'test extension' });
    expect(timeAdj.status).toBe(200);

    const csv = await agent.get('/api/admin/export.csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Rank,Player Name,Variant,Score');
  });
});
