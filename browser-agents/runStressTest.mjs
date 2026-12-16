import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createAdminClient } from './adminAgent.mjs';
import { createBoardClient } from './boardAgent.mjs';
import { createPlayerClient, testNegativeJoinChecks } from './playerAgent.mjs';
import {
  CHROME_EXECUTABLE_PATH,
  REPO_ROOT,
  attachOrStartServer,
  createTelemetryCollector,
  loadContentData,
  parseCliArgs
} from './serverLauncher.mjs';

const REQUIRED_ROUTES = [
  'GET /',
  'GET /board',
  'GET /api/health',
  'GET /api/public/info',
  'GET /api/board',
  'POST /api/team/join',
  'GET /api/team/snapshot',
  'POST /api/team/phases/:phaseId/answer',
  'POST /api/team/phases/:phaseId/hint',
  'POST /api/team/phases/:phaseId/investigation/open',
  'POST /api/team/phases/:phaseId/investigation/analyze',
  'POST /api/team/phases/:phaseId/investigation/submit',
  'POST /api/team/wildcard/open',
  'POST /api/team/wildcard/answer',
  'POST /api/team/wildcard/target',
  'POST /api/team/master-code',
  'POST /api/team/tab-violation',
  'POST /api/team/tab-unlock',
  'POST /api/admin/login',
  'POST /api/admin/logout',
  'GET /api/admin/overview',
  'GET /api/admin/audit',
  'GET /api/admin/export.csv',
  'GET /api/admin/qr',
  'POST /api/admin/event/start',
  'POST /api/admin/event/pause',
  'POST /api/admin/event/resume',
  'POST /api/admin/event/finish',
  'POST /api/admin/board/freeze',
  'POST /api/admin/phases/:phaseId/start',
  'POST /api/admin/teams/:teamId/score',
  'POST /api/admin/teams/:teamId/time',
  'POST /api/admin/teams/:teamId/tab-auth-code',
  'POST /api/admin/teams/:teamId/variant',
  'POST /api/admin/teams/:teamId/reset',
  'GET /api/admin/teams/:teamId/investigation',
  'POST /api/admin/teams/:teamId/investigation/reset',
  'POST /api/admin/content/reload'
];

async function runBatched(items, batchSize, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkRes = await Promise.all(chunk.map((item, idx) => fn(item, i + idx)));
    results.push(...chunkRes);
  }
  return results;
}

function log(msg) {
  console.log(`[StressRunner ${new Date().toISOString()}] ${msg}`);
}

async function main() {
  const startedAt = Date.now();
  const cli = parseCliArgs();
  const totalMainTeams = cli.teamCount && cli.teamCount >= 32 ? cli.teamCount : 40;
  const wave1Count = 26; // +2 negative join probes = 28 <= 30 joinLimiter/60s
  const wave2Count = totalMainTeams - wave1Count + 1; // +1 ResetProbe-41

  const content = loadContentData(REPO_ROOT);
  const telemetry = createTelemetryCollector();
  telemetry.sampleMemory('startup');

  const server = await attachOrStartServer();
  log(`Target server ready | playerUrl=${server.playerUrl} | adminUrl=${server.adminUrl} | db=${server.dbPath}`);

  const browsers = [];
  try {
    for (let b = 0; b < 6; b++) {
      browsers.push(
        await chromium.launch({
          executablePath: CHROME_EXECUTABLE_PATH,
          headless: true,
          args: ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage']
        })
      );
    }
    log('Launched 6 headless Chrome browser instances.');

    const pickBrowser = (index) => browsers[index % browsers.length];

    // 1. Open 2 Projector Board clients
    const board1 = await createBoardClient(browsers[4], {
      playerUrl: server.playerUrl,
      telemetry,
      label: 'Board-1',
      reduceMotion: false
    });
    const board2 = await createBoardClient(browsers[1], {
      playerUrl: server.playerUrl,
      telemetry,
      label: 'Board-2',
      reduceMotion: true
    });
    await board2.toggleLowMotion();
    await board2.toggleLowMotion();
    log('2 Projector Board clients connected and SYNCED.');

    // 2. Open 2 Admin Console clients on 127.0.0.1
    const admin1 = await createAdminClient(browsers[2], {
      adminUrl: server.adminUrl,
      playerUrl: server.playerUrl,
      adminPassword: server.adminPassword,
      telemetry,
      label: 'Admin-1',
      reduceMotion: true
    });
    await admin1.testNegativeLogin();
    await admin1.login();
    await admin1.openAndCloseTeamQR();
    await admin1.checkBrokenBoardLinkDiagnostic();

    const admin2 = await createAdminClient(browsers[3], {
      adminUrl: server.adminUrl,
      playerUrl: server.playerUrl,
      adminPassword: server.adminPassword,
      telemetry,
      label: 'Admin-2',
      reduceMotion: true
    });
    await admin2.login();
    log('2 Admin Console clients authenticated on localhost.');

    // 3. Wave 1 Joins (26 teams)
    const wave1StartMs = Date.now();
    const wave1Names = Array.from({ length: wave1Count }, (_, i) => `Team-${String(i + 1).padStart(2, '0')}`);

    const wave1Players = await runBatched(wave1Names, 6, async (name, idx) => {
      // Keep Team-06 (browsers[5]) and Board-1 (browsers[4]) with full animations so Canvas/SVG/Framer-Motion are exercised without saturating SwiftShader
      const fullMotion = idx === 5;
      const p = await createPlayerClient(pickBrowser(idx), {
        playerUrl: server.playerUrl,
        teamName: name,
        eventCode: server.eventCode,
        telemetry,
        reduceMotion: !fullMotion,
        muted: !fullMotion
      });
      await p.join();
      return p;
    });
    log(`Wave 1 joined: ${wave1Players.length} teams.`);

    // Negative Join checks (403 bad event code + 409 duplicate team name) -> total Wave 1 join hits = 28 <= 30
    await testNegativeJoinChecks(browsers[1], {
      playerUrl: server.playerUrl,
      eventCode: server.eventCode,
      existingTeamName: 'Team-01',
      telemetry
    });
    log('Negative join checks passed (403 INVALID_EVENT_CODE, 409 PLAYER_EXISTS).');

    // Verify standby banner, variant reassignment on fresh team, and session reload restore
    await wave1Players[0].waitForEventBanner('STANDBY');
    const varRes = await admin1.switchVariant('Team-01');
    if (varRes.afterVar !== varRes.expectedVar) {
      throw new Error(`Variant switch failed: before=${varRes.beforeVar}, after=${varRes.afterVar}`);
    }

    await runBatched(wave1Players.slice(0, 5), 5, (p) => p.testSessionRestore());
    log('Session restore via page.reload() + GET /api/team/snapshot verified.');

    // Open secondary tabs for Teams 1..20 (20 secondary tabs)
    await runBatched(wave1Players.slice(0, 20), 5, (p) => p.openSecondaryTab());
    log('Opened 20 secondary reconnect tabs for Wave 1 teams.');
    telemetry.sampleMemory('wave1-and-secondary-tabs');

    // 4. Admin Event Lifecycle: Start -> Global Phase 1 -> Pause -> Resume -> Freeze -> Unfreeze -> Reload Content
    await admin1.startEvent();
    await board1.waitForBadge('LIVE');
    await board2.waitForBadge('LIVE');
    await wave1Players[0].waitForPhaseActive(1);

    await admin1.startPhaseGlobal(1, content.questions.phases[0].title);
    await admin1.pauseEvent();
    await board1.waitForBadge('EVENT PAUSED');
    await wave1Players[0].waitForEventBanner('OPERATION PAUSED');

    await admin1.resumeEvent();
    await board1.waitForBadge('LIVE');

    await admin1.toggleFreeze(true);
    await board1.waitForBadge('BOARD FROZEN');
    await wave1Players[0].verifyFrozenBlocksSubmission();
    await admin1.toggleFreeze(false);
    await board1.waitForBadge('LIVE');

    await admin1.reloadContent();
    log('Admin lifecycle verified (Start, Global L1 Start, Pause/Resume, Kill Switch Freeze/Release, Content Reload).');

    // 5. Wave 1 plays Phases 1 & 2 (Team-01 tests wrong answer cooldown + hint; Team-03 tests Tab Violation + Unlock)
    await wave1Players[2].triggerTabViolation();
    const tabCode = await admin1.generateTabAuthCode('Team-03');
    await wave1Players[2].unlockTabViolation(tabCode);
    log(`Tab violation & Admin one-time auth code unlock verified on Team-03 (code=${tabCode}).`);

    await runBatched(wave1Players, 6, async (p, idx) => {
      await p.solveStandardPhase(1, content, {
        wrongAnswerFirst: idx === 0,
        useHint: idx === 0 || idx === 1
      });
      await p.solveStandardPhase(2, content, { useHint: idx === 1 });
    });
    log('Wave 1 teams completed Phases 1 & 2.');

    // Wave 1 plays Wildcard (Team-26 tests wrong wildcard answer; Teams 1..25 solve wildcard & target opponent if sabotage drawn)
    const wildcardStats = { total: 0, cards: {}, sabotagesTargeted: 0 };
    const w1WcResults = await runBatched(wave1Players, 6, async (p, idx) => {
      return p.playWildcard(content, { wrongAnswer: idx === wave1Players.length - 1, targetOpponent: true });
    });
    for (const r of w1WcResults) {
      wildcardStats.total += 1;
      if (r.drawnCard) {
        wildcardStats.cards[r.drawnCard.id] = (wildcardStats.cards[r.drawnCard.id] || 0) + 1;
      }
      if (r.targetedOpponent) wildcardStats.sabotagesTargeted += 1;
    }

    // 6. Wait for 60s joinLimiter window reset before Wave 2
    const elapsedSinceW1 = Date.now() - wave1StartMs;
    const waitMs = Math.max(0, 62_500 - elapsedSinceW1);
    if (waitMs > 0) {
      log(`Pacing ${Math.ceil(waitMs / 1000)}s for joinLimiter 60s window reset before Wave 2...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }

    // Wave 2 Joins (14 main teams + 1 ResetProbe-41 = 15 teams -> 41 total teams!)
    const wave2Names = Array.from({ length: totalMainTeams - wave1Count }, (_, i) =>
      `Team-${String(wave1Count + i + 1).padStart(2, '0')}`
    );
    wave2Names.push('ResetProbe-41');

    const wave2Players = await runBatched(wave2Names, 5, async (name, idx) => {
      const p = await createPlayerClient(pickBrowser(wave1Count + idx), {
        playerUrl: server.playerUrl,
        teamName: name,
        eventCode: server.eventCode,
        telemetry,
        reduceMotion: true,
        muted: true
      });
      await p.join();
      return p;
    });
    log(`Wave 2 joined: ${wave2Players.length} teams (total=${wave1Players.length + wave2Players.length} teams).`);

    const mainWave2 = wave2Players.slice(0, wave2Players.length - 1);
    const resetProbePlayer = wave2Players[wave2Players.length - 1];
    const allMainPlayers = [...wave1Players, ...mainWave2];

    // Open 10 more secondary tabs on Wave 2 teams -> 30 secondary tabs + 41 primary + 2 board + 2 admin = 75 concurrent pages!
    await runBatched(mainWave2.slice(0, 10), 5, (p) => p.openSecondaryTab());
    const activePageCount = allMainPlayers.length + 1 + 30 + 2 + 2;
    log(`Active concurrent real browser pages: ${activePageCount}`);
    telemetry.sampleMemory('peak-75-pages');

    // Verify Board reflects all 41 teams and Admin pagination gap
    await board1.waitForTeamCount(allMainPlayers.length + 1);
    await admin1.checkPaginationGap(allMainPlayers.length + 1);

    // 7. Explicitly verify joinLimiter 429 RATE_LIMITED without adding junk teams (34 rapid bad-code requests guarantee >30 hits within 60s regardless of Wave 2 duration)
    let rateLimited429Count = 0;
    await telemetry.withExpectedStatus([403, 429], async () => {
      const burst = await Promise.all(
        Array.from({ length: 34 }, (_, i) =>
          fetch(`${server.playerUrl}/api/team/join`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ teamName: `RateLimitProbe${i}`, eventCode: 'WRONG_EVENT_CODE' })
          }).then(async (r) => {
            telemetry.recordRoute('POST', '/api/team/join', r.status, 0, 'api-probe', 'joinLimiter burst probe');
            return r.status;
          })
        )
      );
      rateLimited429Count = burst.filter((s) => s === 429).length;
    });
    if (rateLimited429Count === 0) {
      throw new Error('Expected joinLimiter to trigger 429 RATE_LIMITED after >30 joins in 60s');
    }
    telemetry.addFinding(
      'HIGH',
      'OPS-JOIN-RATE-LIMIT-NAT',
      'joinLimiter caps /api/team/join at 30 req / 60s per IP without trust proxy',
      `Confirmed via burst probe (${rateLimited429Count} requests rejected with HTTP 429 RATE_LIMITED after exceeding 30 requests in 60s from 127.0.0.1). In a real campus/venue event where 40+ players share one Wi-Fi NAT public IP or reverse proxy, simultaneous joins at event kickoff will fail with 429.`,
      `Observed ${rateLimited429Count} HTTP 429 responses during single-IP burst.`
    );
    log(`joinLimiter 429 verification passed (${rateLimited429Count} burst requests rejected with 429).`);

    // 8. Wave 2 plays Phases 1 & 2 + Wildcard (ResetProbe-41 also clears Phase 1 promptly before its 480s timer expires)
    await resetProbePlayer.solveStandardPhase(1, content);
    await runBatched(mainWave2, 6, async (p, idx) => {
      await p.solveStandardPhase(1, content, { wrongAnswerFirst: idx === 0, useHint: idx === 0 });
      await p.solveStandardPhase(2, content);
    });
    const w2WcResults = await runBatched(mainWave2, 6, (p) => p.playWildcard(content, { targetOpponent: true }));
    for (const r of w2WcResults) {
      wildcardStats.total += 1;
      if (r.drawnCard) {
        wildcardStats.cards[r.drawnCard.id] = (wildcardStats.cards[r.drawnCard.id] || 0) + 1;
      }
      if (r.targetedOpponent) wildcardStats.sabotagesTargeted += 1;
    }
    log(`Wildcards completed across 40 teams: ${JSON.stringify(wildcardStats)}`);

    await runBatched(allMainPlayers, 6, async (p) => {
      await p.solveStandardPhase(3, content);
      await p.solveStandardPhase(4, content);
    });
    log('All 40 main teams completed Phases 1–4.');

    // 9. Phase 5 Investigation: Team-04 fails first -> Admin Reset Inv -> Team-04 passes; all 40 teams complete Phase 5!
    const team04 = allMainPlayers[3];
    await team04.completeInvestigation(content.investigation, { wrongFirst: true, openAllEvidence: true });
    await admin1.resetInvestigation('Team-04');
    // Wait briefly for socket team:update to refresh investigation state in Team-04 UI
    await team04.page.waitForTimeout(400);
    await team04.completeInvestigation(content.investigation, { wrongFirst: false, openAllEvidence: false });
    log('Team-04 failed investigation -> Admin Reset Inv -> passed investigation verified.');

    const remainingForInv = allMainPlayers.filter((_, idx) => idx !== 3);
    await runBatched(remainingForInv, 6, async (p, idx) => {
      await p.completeInvestigation(content.investigation, { openAllEvidence: idx === 0 });
    });
    log('All 40 main teams completed Phase 5 Investigation.');

    // 10. Master Code submissions (Team-01 tests wrong code first, then Teams 1..40 submit valid Master Code)
    const masterResults = [];
    masterResults.push(await allMainPlayers[0].submitMasterCode(content, { testWrongFirst: true }));
    const restMaster = await runBatched(allMainPlayers.slice(1), 6, (p) => p.submitMasterCode(content));
    masterResults.push(...restMaster);
    const bonuses = masterResults.map((r) => r.bonus).filter((b) => b > 0).sort((a, b) => b - a);
    log(`All 40 main teams submitted Master Code. Placement bonuses awarded: ${JSON.stringify(bonuses)}`);

    // 11. Admin Search (rank > 20), Adjust Score, Audit Log
    await admin1.adjustScore('Team-35', 15, 'Stress test bonus verification');
    await admin1.verifyAuditLogHas('Stress test bonus verification');
    log('Admin Search (>20 rank), Adjust Score, and Audit Log verified.');

    // 12. ResetProbe-41: per-team start Phase 5, Adjust Time, open EV1, trigger tab-violation, then test Admin Reset + unexposed probes
    await admin1.page.evaluate(async (tid) => {
      await fetch('/api/admin/phases/5/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'OperationBlackout' },
        body: JSON.stringify({ teamId: tid })
      });
    }, resetProbePlayer.state.teamId);
    await admin1.adjustTime('ResetProbe-41', 'add', 1, 30, 'Stress test time add');
    log('Admin Adjust Time verified on ResetProbe-41.');
    await resetProbePlayer.page.evaluate(async () => {
      const token = localStorage.getItem('ob_team_token');
      await fetch('/api/team/phases/5/investigation/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ evidenceId: 'ev1' })
      });
    });
    await resetProbePlayer.triggerTabViolation();

    const probes = await admin1.runApiProbesAndSecurityChecks({
      sampleTeamId: team04.state.teamId,
      resetProbeTeamId: resetProbePlayer.state.teamId,
      resetProbeTeamName: 'ResetProbe-41'
    });
    log(`Admin API & Security probes completed: ${JSON.stringify(probes)}`);

    // Test Disconnect button on Team-40 (clears client session token without removing team from DB)
    await allMainPlayers[allMainPlayers.length - 1].disconnect();
    log('Player Disconnect button verified on Team-40.');

    // 13. Board Secret Leakage check, Export CSV, Finish Event, Admin Logout
    const boardLeakCheck1 = await board1.verifyNoSecretLeakage([server.adminPassword, server.eventCode]);
    const boardLeakCheck2 = await board2.verifyNoSecretLeakage([server.adminPassword, server.eventCode]);
    log(`Board secret-leakage checks passed (Board-1 teams=${boardLeakCheck1.teamCount}, Board-2 rev=${boardLeakCheck2.revision}).`);

    const csvResult = await admin1.exportCsv();
    log(`Export CSV verified: ${csvResult.rows} data rows.`);

    await admin1.finishEvent();
    await board1.waitForBadge('FINAL RESULTS');
    await board2.waitForBadge('FINAL RESULTS');
    log('Event finished; Board-1 & Board-2 both transitioned to FINAL RESULTS.');

    const admin2Updates = admin2.getAdminUpdatesCount();
    if (admin2Updates < 5) {
      throw new Error(`Expected Admin-2 to receive live admin:update events, got ${admin2Updates}`);
    }

    await admin1.logout();
    await admin2.logout();
    log('Admin-1 & Admin-2 logged out.');

    telemetry.sampleMemory('final');

    // Check route coverage
    const summary = telemetry.summarize();
    const coveredSet = new Set(summary.routes.map((r) => r.route));
    const missingRoutes = REQUIRED_ROUTES.filter((r) => !coveredSet.has(r));

    const durationSec = Math.round(((Date.now() - startedAt) / 1000) * 10) / 10;

    const report = {
      timestamp: new Date().toISOString(),
      durationSec,
      scale: {
        mainTeams: allMainPlayers.length,
        totalTeamsIncludingResetProbe: allMainPlayers.length + 1,
        primaryTeamPages: allMainPlayers.length + 1,
        secondaryTeamPages: 30,
        boardPages: 2,
        adminPages: 2,
        peakConcurrentBrowserPages: activePageCount,
        chromeInstances: browsers.length
      },
      wildcardStats,
      placementBonusesAwarded: bonuses,
      rateLimited429Count,
      probes,
      csvResult,
      admin2SocketUpdates: admin2Updates,
      requiredRoutesCount: REQUIRED_ROUTES.length,
      missingRoutes,
      ...summary
    };

    const reportJsonPath = path.join(REPO_ROOT, 'browser-agents', 'stress-report.json');
    fs.writeFileSync(reportJsonPath, JSON.stringify(report, null, 2), 'utf-8');
    log(`Saved machine-readable report to ${reportJsonPath}`);

    log(`Route coverage: ${REQUIRED_ROUTES.length - missingRoutes.length}/${REQUIRED_ROUTES.length} required routes covered.`);
    log(
      `Errors: unexpectedConsole=${summary.unexpectedConsoleErrors.length}, pageErrors=${summary.pageErrors.length}, requestFailed=${summary.requestFailed.length}, unexpectedHttp=${summary.unexpectedHttpErrors.length}`
    );

    if (
      missingRoutes.length > 0 ||
      summary.unexpectedConsoleErrors.length > 0 ||
      summary.pageErrors.length > 0 ||
      summary.requestFailed.length > 0 ||
      summary.unexpectedHttpErrors.length > 0
    ) {
      console.error('Failures detected! See browser-agents/stress-report.json for details.');
      process.exitCode = 1;
    } else {
      log('ALL BROWSER STRESS CHECKS PASSED CLEANLY!');
    }
  } finally {
    await Promise.allSettled(browsers.map((b) => b.close()));
    await server.stop();
  }
}

main().catch((err) => {
  console.error('[StressRunner FATAL]', err);
  process.exit(1);
});
