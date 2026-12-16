import fs from 'node:fs';
import { io as ioClient } from 'socket.io-client';

export async function createAdminClient(
  browser,
  { adminUrl, playerUrl, adminPassword, telemetry, label = 'Admin-1', reduceMotion = true }
) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    reducedMotion: reduceMotion ? 'reduce' : 'no-preference'
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  telemetry.attachPageListeners(page, label);

  let adminUpdates = 0;
  page.on('websocket', (ws) => {
    ws.on('framereceived', (frame) => {
      if (typeof frame.payload === 'string' && frame.payload.includes('admin:update')) {
        adminUpdates += 1;
        telemetry.socketMetrics.adminUpdatesObserved += 1;
      }
    });
  });

  await telemetry.withExpectedStatus([401], async () => {
    await page.goto(`${adminUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('#admin-pw').waitFor({ timeout: 15000 });
  });

  async function testNegativeLogin() {
    await telemetry.withExpectedStatus([401], async () => {
      await page.locator('#admin-pw').fill('wrong-password-probe');
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/admin/login') && r.request().method() === 'POST'),
        page.getByRole('button', { name: 'Authenticate' }).click()
      ]);
      if (res.status() !== 401) {
        throw new Error(`${label}: Expected 401 on wrong admin password, got ${res.status()}`);
      }
      await page.locator('[role="alert"]').waitFor({ timeout: 5000 });
    });
  }

  async function login() {
    await page.locator('#admin-pw').fill(adminPassword);
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/login') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Authenticate' }).click()
    ]);
    if (res.status() !== 200) {
      throw new Error(`${label}: Admin login failed with status ${res.status()}`);
    }
    await page.getByRole('button', { name: 'Start Event' }).waitFor({ timeout: 15000 });
  }

  async function dismissBannerIfPresent() {
    const dismissBtn = page.getByRole('button', { name: 'Dismiss' });
    if (await dismissBtn.isVisible().catch(() => false)) {
      await dismissBtn.click();
    }
  }

  async function openAndCloseTeamQR() {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/qr')),
      page.getByRole('button', { name: 'Team QR' }).click()
    ]);
    if (res.status() !== 200) {
      throw new Error(`${label}: GET /api/admin/qr returned ${res.status()}`);
    }
    const img = page.locator('img[alt="Team Join QR Code"]');
    await img.waitFor({ timeout: 10000 });
    const src = await img.getAttribute('src');
    if (!src || !src.startsWith('data:image/png;base64,')) {
      throw new Error(`${label}: QR modal image missing base64 PNG dataUrl`);
    }
    await page.getByRole('button', { name: 'Close' }).click();
  }

  async function checkBrokenBoardLinkDiagnostic() {
    const href = await page.locator('header a', { hasText: 'Open Projector Board' }).getAttribute('href');
    const probeRes = await page.evaluate(async (targetHref) => {
      const r = await fetch(targetHref);
      const text = await r.text();
      return { status: r.status, text };
    }, href);
    const servesAdminHtml = probeRes.text.includes('adminMain') || probeRes.text.includes('Admin');
    if (href === '/board' && servesAdminHtml) {
      telemetry.addFinding(
        'LOW',
        'UI-ADMIN-BOARD-LINK',
        'Admin header "Open Projector Board" links to /board on the Admin origin instead of Player/Board server',
        `AdminPage.tsx renders <a href="/board" target="_blank"> on ${adminUrl}, whose SPA fallback serves admin.html instead of BoardPage.`,
        `GET ${adminUrl}${href} returned HTTP ${probeRes.status} serving admin SPA shell.`
      );
    }
  }

  async function startEvent() {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/event/start') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Start Event' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: startEvent failed (${res.status()})`);
  }

  async function pauseEvent() {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/event/pause') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Pause Event' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: pauseEvent failed (${res.status()})`);
  }

  async function resumeEvent() {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/event/resume') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Resume Event' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: resumeEvent failed (${res.status()})`);
  }

  async function toggleFreeze(freeze) {
    const btnText = freeze ? 'Kill Switch (Freeze)' : 'Release Kill Switch';
    await page.getByRole('button', { name: btnText }).click();
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/board/freeze') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Confirm' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: toggleFreeze(${freeze}) failed (${res.status()})`);
  }

  async function finishEvent() {
    await page.getByRole('button', { name: 'Finish Event' }).click();
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/event/finish') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Confirm' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: finishEvent failed (${res.status()})`);
  }

  async function reloadContent() {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/admin/content/reload') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Reload Content' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: reloadContent failed (${res.status()})`);
  }

  async function startPhaseGlobal(phaseId, phaseTitle) {
    await page.getByRole('button', { name: `L${phaseId}: ${phaseTitle}` }).click();
    const [res] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes(`/api/admin/phases/${phaseId}/start`) && r.request().method() === 'POST'
      ),
      page.getByRole('button', { name: 'Confirm' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: startPhaseGlobal(${phaseId}) failed (${res.status()})`);
  }

  async function searchTeam(teamName) {
    const searchInput = page.locator('input[placeholder="Search"]');
    const [res] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/admin/overview') && r.url().includes(encodeURIComponent(teamName))
      ),
      searchInput.fill(teamName)
    ]);
    if (res.status() !== 200) throw new Error(`${label}: searchTeam overview failed (${res.status()})`);
    const row = page.locator('table tbody tr', { hasText: teamName }).first();
    await row.waitFor({ timeout: 10000 });
    return row;
  }

  async function clearSearch() {
    const searchInput = page.locator('input[placeholder="Search"]');
    if ((await searchInput.inputValue()) !== '') {
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/admin/overview')),
        searchInput.fill('')
      ]);
      if (res.status() !== 200) throw new Error(`${label}: clearSearch overview failed (${res.status()})`);
    }
  }

  async function checkPaginationGap(totalTeamsExpected) {
    const heading = await page.locator('h2', { hasText: 'Players (' }).innerText();
    const rowCount = await page.locator('table tbody tr').count();
    const hasPaginationControls =
      (await page.getByRole('button', { name: /next/i }).count()) > 0 ||
      (await page.getByRole('button', { name: /prev/i }).count()) > 0;
    if (totalTeamsExpected > 20 && rowCount === 20 && !hasPaginationControls) {
      telemetry.addFinding(
        'MEDIUM',
        'UI-ADMIN-NO-PAGINATION',
        'Admin Players table fetches limit=20 with no Next/Prev pagination controls',
        `When ${totalTeamsExpected} teams are registered (${heading}), only the top 20 ranked teams render in the table and Progress cards. Operators must use Search to find teams ranked #21+.`,
        `Rendered ${rowCount} rows with total=${totalTeamsExpected} and 0 Next/Prev buttons in AdminPage.tsx.`
      );
    }
  }

  async function switchVariant(teamName) {
    const row = await searchTeam(teamName);
    const varCellBtn = row.locator('td').nth(2).locator('button');
    const beforeVar = (await varCellBtn.innerText()).trim();
    await varCellBtn.click();
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/variant') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Confirm' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: switchVariant failed (${res.status()})`);
    const expectedVar = beforeVar === 'A' ? 'B' : 'A';
    await page.waitForTimeout(200);
    const afterVar = (await row.locator('td').nth(2).locator('button').innerText()).trim();
    await clearSearch();
    return { beforeVar, afterVar, expectedVar };
  }

  async function adjustScore(teamName, delta, reason) {
    const row = await searchTeam(teamName);
    await row.getByRole('button', { name: 'Adjust Score' }).click();
    const modal = page.locator('form', { hasText: `Adjust Score: ${teamName}` });
    await modal.waitFor({ timeout: 5000 });
    await modal.locator('input[type="number"]').fill(String(delta));
    await modal.locator('input[type="text"]').fill(reason);
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/score') && r.request().method() === 'POST'),
      modal.getByRole('button', { name: 'Apply' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: adjustScore failed (${res.status()})`);
    await clearSearch();
  }

  async function adjustTime(teamName, mode, mins, secs, reason) {
    const row = await searchTeam(teamName);
    await row.getByRole('button', { name: 'ADJUST TIME' }).click();
    const modal = page.locator('form', { hasText: `ADJUST TIME: ${teamName}` });
    await modal.waitFor({ timeout: 5000 });
    await modal.locator('select').selectOption(mode);
    const numInputs = modal.locator('input[type="number"]');
    await numInputs.nth(0).fill(String(mins));
    await numInputs.nth(1).fill(String(secs));
    await modal.locator('input[type="text"]').fill(reason);
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/time') && r.request().method() === 'POST'),
      modal.getByRole('button', { name: 'Apply Time' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: adjustTime failed (${res.status()})`);
    await clearSearch();
  }

  async function generateTabAuthCode(teamName) {
    const row = await searchTeam(teamName);
    const genBtn = row.locator('button', { hasText: 'GEN CODE' });
    await genBtn.waitFor({ timeout: 10000 });
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/tab-auth-code') && r.request().method() === 'POST'),
      genBtn.click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: generateTabAuthCode failed (${res.status()})`);
    const modal = page.locator('div', { hasText: 'One-Time Authorization Code' }).last();
    await page.getByText('One-Time Authorization Code', { exact: true }).waitFor({ timeout: 5000 });
    const codeText = (
      await page.locator('div.font-display.text-2xl.font-bold').first().innerText()
    ).trim();
    await page.getByRole('button', { name: 'Done' }).click();
    await clearSearch();
    return codeText;
  }

  async function resetInvestigation(teamName) {
    await searchTeam(teamName);
    const card = page.locator('section[aria-label="Player Progress"] > div > div', { hasText: teamName }).first();
    await card.waitFor({ timeout: 10000 });
    await card.getByRole('button', { name: 'Reset Inv' }).click();
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/investigation/reset') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Confirm' }).click()
    ]);
    if (res.status() !== 200) throw new Error(`${label}: resetInvestigation failed (${res.status()})`);
    await clearSearch();
  }

  async function verifyAuditLogHas(substring) {
    const auditSection = page.locator('section[aria-label="Audit Log"]');
    await auditSection.waitFor({ timeout: 10000 });
    const text = await auditSection.innerText();
    if (!text.includes(substring)) {
      throw new Error(`${label}: Audit Log missing expected entry substring "${substring}"`);
    }
  }

  async function exportCsv() {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Export CSV' }).click()
    ]);
    const filePath = await download.path();
    const csvText = fs.readFileSync(filePath, 'utf-8');
    telemetry.recordRoute('GET', '/api/admin/export.csv', 200, 0, 'ui', 'download verified');
    const lines = csvText.trim().split(/\r?\n/);
    if (lines.length < 2 || !lines[0].startsWith('Rank,Player Name,Variant,Score')) {
      throw new Error(`${label}: Export CSV header/content invalid (${lines[0]})`);
    }
    return { rows: lines.length - 1, header: lines[0] };
  }

  async function logout() {
    let postLogoutOverview401 = false;
    const onResp = (r) => {
      if (r.url().includes('/api/admin/overview') && r.status() === 401) {
        postLogoutOverview401 = true;
      }
    };
    page.on('response', onResp);
    try {
      await telemetry.withExpectedStatus([401], async () => {
        const [res] = await Promise.all([
          page.waitForResponse((r) => r.url().includes('/api/admin/logout') && r.request().method() === 'POST'),
          page.getByRole('button', { name: 'Logout' }).click()
        ]);
        if (res.status() !== 200) throw new Error(`${label}: logout failed (${res.status()})`);
        await page.locator('#admin-pw').waitFor({ timeout: 10000 });
        await page.waitForTimeout(150);
      });
    } finally {
      page.off('response', onResp);
    }
    if (postLogoutOverview401 && label === 'Admin-1') {
      telemetry.addFinding(
        'LOW',
        'UI-ADMIN-LOGOUT-POLL-401',
        'Admin Logout button triggers post-logout GET /api/admin/overview -> HTTP 401',
        'AdminPage.tsx calls postAdmin("/api/admin/logout"), which invokes loadData() after the server clears the admin_token cookie, causing an avoidable 401 console error on logout.',
        `Observed GET /api/admin/overview returning HTTP 401 right after POST /api/admin/logout on ${label}.`
      );
    }
  }

  async function runApiProbesAndSecurityChecks({ sampleTeamId, resetProbeTeamId, resetProbeTeamName }) {
    const results = {};

    // 1. GET /api/health on playerUrl (no UI caller)
    const t0 = performance.now();
    const healthRes = await fetch(`${playerUrl}/api/health`);
    const healthJson = await healthRes.json();
    telemetry.recordRoute('GET', '/api/health', healthRes.status, performance.now() - t0, 'api-probe', 'UI has no /api/health caller');
    if (healthRes.status !== 200 || !healthJson.ok || healthJson.db !== 'connected') {
      throw new Error(`/api/health check failed: ${healthRes.status} ${JSON.stringify(healthJson)}`);
    }
    results.health = healthJson;

    // 2. GET /api/admin/teams/:teamId/investigation (UI-unexposed route)
    const invProbe = await page.evaluate(async (tid) => {
      const s = performance.now();
      const r = await fetch(`/api/admin/teams/${tid}/investigation`);
      return { status: r.status, ms: performance.now() - s, data: await r.json() };
    }, sampleTeamId);
    telemetry.recordRoute(
      'GET',
      `/api/admin/teams/${sampleTeamId}/investigation`,
      invProbe.status,
      invProbe.ms,
      'api-probe',
      'UI-unexposed route'
    );
    if (invProbe.status !== 200 || !Array.isArray(invProbe.data.submissions)) {
      throw new Error(`GET /api/admin/teams/:teamId/investigation failed: ${invProbe.status}`);
    }
    results.investigationProbe = { status: invProbe.status, submissionsCount: invProbe.data.submissions.length };

    // 3. Per-team POST /api/admin/phases/:phaseId/start with { teamId } (UI only sends {})
    const perTeamStart = await page.evaluate(async (tid) => {
      const s = performance.now();
      const r = await fetch('/api/admin/phases/1/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OperationBlackout' },
        body: JSON.stringify({ teamId: tid })
      });
      return { status: r.status, ms: performance.now() - s, data: await r.json() };
    }, resetProbeTeamId);
    telemetry.recordRoute(
      'POST',
      '/api/admin/phases/1/start',
      perTeamStart.status,
      perTeamStart.ms,
      'api-probe',
      'per-team {teamId} body (UI only sends global {})'
    );
    if (perTeamStart.status !== 200 || !perTeamStart.data.ok) {
      throw new Error(`Per-team phases/1/start failed: ${perTeamStart.status}`);
    }
    results.perTeamPhaseStart = perTeamStart.data;

    // 4. POST /api/admin/teams/:teamId/reset (UI-unexposed route) + check investigation/tabLocked bug!
    const preResetInv = await page.evaluate(async (tid) => {
      const r = await fetch(`/api/admin/teams/${tid}/investigation`);
      return r.json();
    }, resetProbeTeamId);

    const resetProbe = await page.evaluate(async (tid) => {
      const s = performance.now();
      const r = await fetch(`/api/admin/teams/${tid}/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OperationBlackout' },
        body: JSON.stringify({})
      });
      return { status: r.status, ms: performance.now() - s, data: await r.json() };
    }, resetProbeTeamId);
    telemetry.recordRoute(
      'POST',
      `/api/admin/teams/${resetProbeTeamId}/reset`,
      resetProbe.status,
      resetProbe.ms,
      'api-probe',
      'UI-unexposed route'
    );
    if (resetProbe.status !== 200 || !resetProbe.data.ok) {
      throw new Error(`POST /api/admin/teams/:teamId/reset failed: ${resetProbe.status}`);
    }

    const postResetInv = await page.evaluate(async (tid) => {
      const r = await fetch(`/api/admin/teams/${tid}/investigation`);
      const ov = await fetch(`/api/admin/overview?search=${encodeURIComponent(tid)}`);
      return { inv: await r.json(), ov: await ov.json() };
    }, resetProbeTeamId);

    const ovSearchByName = await page.evaluate(async (tName) => {
      const r = await fetch(`/api/admin/overview?search=${encodeURIComponent(tName)}`);
      return r.json();
    }, resetProbeTeamName);
    const postResetTeam = ovSearchByName.teams.find((t) => t.id === resetProbeTeamId);

    if (postResetInv.inv.state !== null || postResetTeam?.tabLocked === true) {
      telemetry.addFinding(
        'MEDIUM',
        'BUG-RESET-TEAM-INCOMPLETE',
        'POST /api/admin/teams/:teamId/reset does not clear investigation_state, investigation_submissions, or tab_locked/tab_violations',
        `Tested reset on ${resetProbeTeamName} (${resetProbeTeamId}) after investigation activity and tab-lock violation. Score/phases reset to 0, but investigation_state remained non-null (${Boolean(postResetInv.inv.state)}) and tabLocked remained ${postResetTeam?.tabLocked}.`,
        `Pre-reset inv state=${Boolean(preResetInv.state)}; Post-reset inv state=${Boolean(postResetInv.inv.state)}, submissions=${postResetInv.inv.submissions?.length}, tabLocked=${postResetTeam?.tabLocked}.`
      );
    }
    results.resetProbe = {
      status: resetProbe.status,
      postResetInvStatePresent: Boolean(postResetInv.inv.state),
      postResetTabLocked: postResetTeam?.tabLocked
    };

    // 5. Security probes: CSRF header missing -> 403 CSRF_FAILED; unauthenticated -> 401
    const csrfProbe = await telemetry.withExpectedStatus([403], async () => {
      return page.evaluate(async () => {
        const s = performance.now();
        const r = await fetch('/api/admin/content/reload', { method: 'POST' });
        return { status: r.status, ms: performance.now() - s, data: await r.json() };
      });
    });
    if (csrfProbe.status !== 403 || csrfProbe.data.code !== 'CSRF_FAILED') {
      throw new Error(`Expected 403 CSRF_FAILED when X-Requested-With omitted, got ${csrfProbe.status} ${JSON.stringify(csrfProbe.data)}`);
    }
    results.csrfBlocked = true;

    const unauthAdminRes = await fetch(`${adminUrl}/api/admin/overview`);
    if (unauthAdminRes.status !== 401) {
      throw new Error(`Expected 401 on unauthenticated GET /api/admin/overview, got ${unauthAdminRes.status}`);
    }
    results.unauthAdminBlocked = true;

    // 6. Socket.IO security rejection probes
    const rejectPlayerAdminRole = await new Promise((resolve) => {
      const s = ioClient(playerUrl, { auth: { role: 'admin' }, reconnection: false, transports: ['websocket'] });
      s.on('connect_error', (err) => {
        s.close();
        resolve(err.message);
      });
      s.on('connect', () => {
        s.close();
        resolve('UNEXPECTED_CONNECT');
      });
    });
    const rejectPlayerBadToken = await new Promise((resolve) => {
      const s = ioClient(playerUrl, { auth: { role: 'team', token: 'invalid-token' }, reconnection: false, transports: ['websocket'] });
      s.on('connect_error', (err) => {
        s.close();
        resolve(err.message);
      });
      s.on('connect', () => {
        s.close();
        resolve('UNEXPECTED_CONNECT');
      });
    });
    const rejectAdminSocket = await new Promise((resolve) => {
      const s = ioClient(adminUrl, { auth: { token: 'bad-admin-token' }, reconnection: false, transports: ['websocket'] });
      s.on('connect_error', (err) => {
        s.close();
        resolve(err.message);
      });
      s.on('connect', () => {
        s.close();
        resolve('UNEXPECTED_CONNECT');
      });
    });

    if (
      rejectPlayerAdminRole !== 'INVALID_ROLE' ||
      rejectPlayerBadToken !== 'UNAUTHORIZED_TEAM' ||
      rejectAdminSocket !== 'UNAUTHORIZED_ADMIN'
    ) {
      throw new Error(
        `Socket auth probe mismatch: playerAdmin=${rejectPlayerAdminRole}, playerBad=${rejectPlayerBadToken}, adminBad=${rejectAdminSocket}`
      );
    }
    results.socketAuthProbes = { rejectPlayerAdminRole, rejectPlayerBadToken, rejectAdminSocket };

    telemetry.addFinding(
      'INFO',
      'UI-ADMIN-UNEXPOSED-ROUTES',
      '4 backend routes have no Admin/Client UI controls',
      'AdminPage.tsx does not expose controls for POST /api/admin/teams/:teamId/reset, GET /api/admin/teams/:teamId/investigation, per-team POST /api/admin/phases/:phaseId/start ({ teamId }), or GET /api/health. All 4 were verified via authenticated probes and returned HTTP 200.',
      'Verified by adminAgent.runApiProbesAndSecurityChecks().'
    );

    return results;
  }

  async function close() {
    await context.close();
  }

  return {
    label,
    context,
    page,
    getAdminUpdatesCount: () => adminUpdates,
    testNegativeLogin,
    login,
    dismissBannerIfPresent,
    openAndCloseTeamQR,
    checkBrokenBoardLinkDiagnostic,
    startEvent,
    pauseEvent,
    resumeEvent,
    toggleFreeze,
    finishEvent,
    reloadContent,
    startPhaseGlobal,
    searchTeam,
    clearSearch,
    checkPaginationGap,
    switchVariant,
    adjustScore,
    adjustTime,
    generateTabAuthCode,
    resetInvestigation,
    verifyAuditLogHas,
    exportCsv,
    logout,
    runApiProbesAndSecurityChecks,
    close
  };
}
