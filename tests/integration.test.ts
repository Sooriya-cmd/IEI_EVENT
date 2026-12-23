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
    const reg = created.engine.registerTeamWithPassword('SecPlayer');
    const joinRes = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'SecPlayer', password: reg.password });
    expect(joinRes.status).toBe(200);
    const token = joinRes.body.teamToken as string;

    const snapStr = JSON.stringify(joinRes.body.snapshot);
    expect(snapStr).not.toContain('443-0000-13-10-20');
    expect(snapStr).not.toContain('answerKey');
    expect(snapStr).not.toContain('expectedRootCauseId');

    const boardRes = await request(created.app).get('/api/board');
    expect(boardRes.status).toBe(200);
    const boardStr = JSON.stringify(boardRes.body);
    expect(boardStr).not.toContain('443-0000-13-10-20');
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
    const regSock = created.engine.registerTeamWithPassword('SocketPlayer');
    const joinRes = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'SocketPlayer', password: regSock.password });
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

  it('enforces unique team passwords, supports admin login, optional-reason adjustments, tab auth, and CSV export', async () => {
    const regSolo = created.engine.registerTeamWithPassword('SoloOne');
    const j1 = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'SoloOne', password: regSolo.password });
    expect(j1.status).toBe(200);

    // Reject common eventCode / wrong password
    const badOld = await request(created.app)
      .post('/api/team/join')
      .send({ teamName: 'SoloOne', eventCode: 'TESTCODE' });
    expect(badOld.status).toBe(400);

    const badPass = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'SoloOne', password: 'BLACKOUT2026' });
    expect(badPass.status).toBe(401);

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

    // Time and score adjustments work WITHOUT mandatory reason
    const timeAdj = await agent
      .post(`/api/admin/teams/${j1.body.teamId}/time`)
      .set('X-Requested-With', 'OperationBlackout')
      .send({ mode: 'add', durationSec: 120 });
    expect(timeAdj.status).toBe(200);

    const scoreAdj = await agent
      .post(`/api/admin/teams/${j1.body.teamId}/score`)
      .set('X-Requested-With', 'OperationBlackout')
      .send({ delta: 50 });
    expect(scoreAdj.status).toBe(200);

    const csv = await agent.get('/api/admin/export.csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Rank,Player Name,Variant,Score');
  });

  it('supports admin team creation, unique password enforcement, cross-device relogin, and completion lockout/reopen', async () => {
    const agent = request.agent(adminCreated.app);
    const login = await agent.post('/api/admin/login').send({ password: 'secret-admin-password' });
    expect(login.status).toBe(200);

    const createRes = await agent
      .post('/api/admin/teams')
      .set('X-Requested-With', 'OperationBlackout')
      .send({ teamName: 'AlphaTeam' });
    expect(createRes.status).toBe(200);
    const { teamId, password } = createRes.body;
    expect(password).toBeTruthy();

    // Duplicate password rejected across teams
    const dupPassRes = await agent
      .post('/api/admin/teams')
      .set('X-Requested-With', 'OperationBlackout')
      .send({ teamName: 'BetaTeam', password });
    expect(dupPassRes.status).toBe(409);

    // Team logs in, scores points, then logs in again (simulating another computer)
    const login1 = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'AlphaTeam', password });
    expect(login1.status).toBe(200);
    const ans = await request(created.app)
      .post('/api/team/phases/1/answer')
      .set('Authorization', `Bearer ${login1.body.teamToken}`)
      .send({ questionId: 'p1q1', answer: '443' });
    expect(ans.status).toBe(200);
    const scoreBefore = ans.body.score as number;

    const login2 = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'AlphaTeam', password });
    expect(login2.status).toBe(200);
    expect(login2.body.snapshot.team.score).toBe(scoreBefore);

    // Complete event via Master Code -> blocks subsequent login until admin reopens
    db.prepare('UPDATE teams SET phases_completed = 5 WHERE id = ?').run(teamId);
    const masterRes = await request(created.app)
      .post('/api/team/master-code')
      .set('Authorization', `Bearer ${login2.body.teamToken}`)
      .send({ code: '443-0000-13-10-20' });
    expect(masterRes.status).toBe(200);
    expect(masterRes.body.correct).toBe(true);

    const blockedLogin = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'AlphaTeam', password });
    expect(blockedLogin.status).toBe(403);

    const reopenRes = await agent
      .post(`/api/admin/teams/${teamId}/reopen`)
      .set('X-Requested-With', 'OperationBlackout')
      .send({});
    expect(reopenRes.status).toBe(200);

    const reopenedLogin = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'AlphaTeam', password });
    expect(reopenedLogin.status).toBe(200);

    // Reset password invalidates old password and allows new password
    const resetRes = await agent
      .post(`/api/admin/teams/${teamId}/password`)
      .set('X-Requested-With', 'OperationBlackout')
      .send({});
    expect(resetRes.status).toBe(200);
    const newPass = resetRes.body.password as string;
    expect(newPass).not.toBe(password);

    const oldPassLogin = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'AlphaTeam', password });
    expect(oldPassLogin.status).toBe(401);

    const newPassLogin = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'AlphaTeam', password: newPass });
    expect(newPassLogin.status).toBe(200);
  });

  it('supports player self-signup with password confirmation and uniqueness checks', async () => {
    const mismatch = await request(created.app)
      .post('/api/team/signup')
      .send({ teamName: 'SignupTeam', password: 'pass-one', confirmPassword: 'pass-two' });
    expect(mismatch.status).toBe(400);

    const okSignup = await request(created.app)
      .post('/api/team/signup')
      .send({ teamName: 'SignupTeam', password: 'unique-signup-pw', confirmPassword: 'unique-signup-pw' });
    expect(okSignup.status).toBe(200);
    expect(okSignup.body.teamToken).toBeTruthy();

    const dupName = await request(created.app)
      .post('/api/team/signup')
      .send({ teamName: 'SignupTeam', password: 'another-unique-pw', confirmPassword: 'another-unique-pw' });
    expect(dupName.status).toBe(409);

    const dupPassword = await request(created.app)
      .post('/api/team/signup')
      .send({ teamName: 'SignupTeamTwo', password: 'unique-signup-pw', confirmPassword: 'unique-signup-pw' });
    expect(dupPassword.status).toBe(409);
  });

  it('ranks admin player list by score DESC, completion duration ASC, completion timestamp ASC, enforces winner eligibility, and removes selected player', async () => {
    const agent = request.agent(adminCreated.app);
    const login = await agent.post('/api/admin/login').send({ password: 'secret-admin-password' });
    expect(login.status).toBe(200);

    const regSlowHigh = created.engine.registerTeamWithPassword('RankSlow');
    const regFastTie = created.engine.registerTeamWithPassword('RankFastTie');
    const regLaterTie = created.engine.registerTeamWithPassword('RankLaterTie');

    const fastLogin = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'RankFastTie', password: regFastTie.password });
    expect(fastLogin.status).toBe(200);

    // Give RankSlow 80 pts but incomplete phases (must NOT be declared final winner!)
    db.prepare('UPDATE teams SET score = 80, phases_completed = 2 WHERE id = ?').run(regSlowHigh.teamId);

    // RankFastTie & RankLaterTie tied at 50 pts & 4m duration, RankFastTie completed earlier
    db.prepare('UPDATE teams SET score = 50, phases_completed = 5 WHERE id IN (?, ?)').run(
      regFastTie.teamId,
      regLaterTie.teamId
    );
    db.prepare(
      `UPDATE team_phases SET status = 'completed', started_at = 1000, completed_at = 241000, completion_duration_ms = 240000, clue_awarded = 1 WHERE team_id = ? AND phase_id = 1`
    ).run(regFastTie.teamId);
    db.prepare(
      `UPDATE team_phases SET status = 'completed', started_at = 2000, completed_at = 242000, completion_duration_ms = 240000, clue_awarded = 1 WHERE team_id = ? AND phase_id = 1`
    ).run(regLaterTie.teamId);

    const overviewBefore = await agent.get('/api/admin/overview?limit=100');
    expect(overviewBefore.status).toBe(200);
    const teamsBefore = overviewBefore.body.teams as Array<{ name: string; rank: number }>;
    const namesBefore = teamsBefore.map((t) => t.name);
    expect(namesBefore.indexOf('RankSlow')).toBeLessThan(namesBefore.indexOf('RankFastTie'));
    expect(namesBefore.indexOf('RankFastTie')).toBeLessThan(namesBefore.indexOf('RankLaterTie'));
    expect(teamsBefore[0].rank).toBe(1);
    // Winner must be RankFastTie (50 pts, completed all phases), NOT RankSlow (80 pts, incomplete)
    expect(overviewBefore.body.winner.winner.teamName).toBe('RankFastTie');

    // Remove RankFastTie and verify session is invalidated while others remain
    const delRes = await agent
      .delete(`/api/admin/teams/${regFastTie.teamId}`)
      .set('X-Requested-With', 'OperationBlackout');
    expect(delRes.status).toBe(200);
    expect(delRes.body.ok).toBe(true);

    const staleSnap = await request(created.app)
      .get('/api/team/snapshot')
      .set('Authorization', `Bearer ${fastLogin.body.teamToken}`);
    expect(staleSnap.status).toBe(401);

    const overviewAfter = await agent.get('/api/admin/overview?limit=100');
    const namesAfter = (overviewAfter.body.teams as Array<{ name: string }>).map((t) => t.name);
    expect(namesAfter).toContain('RankSlow');
    expect(namesAfter).not.toContain('RankFastTie');
  });

  it('executes Java code in isolated compiler sandbox with stdin, compile errors, runtime errors, and timeouts', async () => {
    const reg = created.engine.registerTeamWithPassword('CompilerTester');
    const login = await request(created.app)
      .post('/api/team/login')
      .send({ teamName: 'CompilerTester', password: reg.password });
    expect(login.status).toBe(200);
    const token = login.body.teamToken as string;

    // 1. Empty code validation
    const emptyRes = await request(created.app)
      .post('/api/team/compiler/run')
      .set('Authorization', `Bearer ${token}`)
      .send({ language: 'java', code: '   ', stdin: '' });
    expect(emptyRes.status).toBe(400);

    // 2. Valid Java program with stdin
    const okRes = await request(created.app)
      .post('/api/team/compiler/run')
      .set('Authorization', `Bearer ${token}`)
      .send({
        language: 'java',
        code: `import java.util.*;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    int a = sc.nextInt();
    int b = sc.nextInt();
    System.out.println("SUM=" + (a + b));
  }
}`,
        stdin: '17 25\n'
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.status).toBe('success');
    expect(okRes.body.stdout.trim()).toBe('SUM=42');
    expect(okRes.body.compileError).toBe('');
    expect(okRes.body.runtimeError).toBe('');
    expect(typeof okRes.body.executionTimeMs).toBe('number');

    // 3. Java compile error
    const ceRes = await request(created.app)
      .post('/api/team/compiler/run')
      .set('Authorization', `Bearer ${token}`)
      .send({
        language: 'java',
        code: `public class Main { public static void main(String[] args) { int x = "bad"; } }`,
        stdin: ''
      });
    expect(ceRes.status).toBe(200);
    expect(ceRes.body.status).toBe('compile_error');
    expect(ceRes.body.compileError.length).toBeGreaterThan(0);

    // 4. Java runtime error
    const reRes = await request(created.app)
      .post('/api/team/compiler/run')
      .set('Authorization', `Bearer ${token}`)
      .send({
        language: 'java',
        code: `public class Main { public static void main(String[] args) { int x = 1 / 0; System.out.println(x); } }`,
        stdin: ''
      });
    expect(reRes.status).toBe(200);
    expect(reRes.body.status).toBe('runtime_error');
    expect(reRes.body.runtimeError).toContain('ArithmeticException');

    // 5. Java infinite loop timeout
    const toRes = await request(created.app)
      .post('/api/team/compiler/run')
      .set('Authorization', `Bearer ${token}`)
      .send({
        language: 'java',
        code: `public class Main { public static void main(String[] args) { while (true) {} } }`,
        stdin: ''
      });
    expect(toRes.status).toBe(200);
    expect(toRes.body.status).toBe('timeout');

    // 6. Phase 3 SQL Compiler (SELECT + syntax error + empty validation)
    const sqlEmpty = await request(created.app)
      .post('/api/team/compiler/sql')
      .set('Authorization', `Bearer ${token}`)
      .send({ sql: '   ' });
    expect(sqlEmpty.status).toBe(400);

    const sqlOk = await request(created.app)
      .post('/api/team/compiler/sql')
      .set('Authorization', `Bearer ${token}`)
      .send({ sql: "SELECT name FROM users WHERE role = 'admin';" });
    expect(sqlOk.status).toBe(200);
    expect(sqlOk.body.status).toBe('success');
    expect(sqlOk.body.columns).toEqual(['name']);
    expect(sqlOk.body.rows).toEqual([['Ravi']]);

    const sqlErr = await request(created.app)
      .post('/api/team/compiler/sql')
      .set('Authorization', `Bearer ${token}`)
      .send({ sql: 'SELEC * FROM missing_table;' });
    expect(sqlErr.status).toBe(200);
    expect(sqlErr.body.status).toBe('sql_error');
    expect(sqlErr.body.error.length).toBeGreaterThan(0);

    // 7. C++ compiler execution with stdin + compile error
    const cppOk = await request(created.app)
      .post('/api/team/compiler/run')
      .set('Authorization', `Bearer ${token}`)
      .send({
        language: 'cpp',
        code: `#include <iostream>\nusing namespace std;\nint main() { int a, b; cin >> a >> b; cout << "CPP=" << (a * b) << endl; return 0; }`,
        stdin: '6 7\n'
      });
    expect(cppOk.status).toBe(200);
    expect(cppOk.body.status).toBe('success');
    expect(cppOk.body.stdout.trim()).toBe('CPP=42');

    const cppErr = await request(created.app)
      .post('/api/team/compiler/run')
      .set('Authorization', `Bearer ${token}`)
      .send({
        language: 'cpp',
        code: `int main() { return undeclared_var; }`,
        stdin: ''
      });
    expect(cppErr.status).toBe(200);
    expect(cppErr.body.status).toBe('compile_error');
    expect(cppErr.body.compileError.length).toBeGreaterThan(0);
  }, 30000);
});
