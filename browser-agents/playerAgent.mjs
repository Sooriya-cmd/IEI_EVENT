import { buildExpectedMasterCode } from './serverLauncher.mjs';

export async function testNegativeJoinChecks(browser, { playerUrl, eventCode, existingTeamName, telemetry }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  telemetry.attachPageListeners(page, 'NegJoinProbe');

  await page.goto(`${playerUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#player-name').waitFor({ timeout: 15000 });

  // 1. Invalid event code -> 403
  await telemetry.withExpectedStatus([403], async () => {
    await page.locator('#player-name').fill('InvalidCodeProbe');
    await page.locator('#event-code').fill('INVALID_CODE_999');
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/join') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Begin operation' }).click()
    ]);
    if (res.status() !== 403) {
      throw new Error(`Expected 403 on invalid event code, got ${res.status()}`);
    }
    await page.locator('[role="alert"]').waitFor({ timeout: 5000 });
  });

  // 2. Duplicate team name -> 409
  await telemetry.withExpectedStatus([409], async () => {
    await page.locator('#player-name').fill(existingTeamName);
    await page.locator('#event-code').fill(eventCode);
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/join') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Begin operation' }).click()
    ]);
    if (res.status() !== 409) {
      throw new Error(`Expected 409 on duplicate team name "${existingTeamName}", got ${res.status()}`);
    }
    await page.locator('[role="alert"]').waitFor({ timeout: 5000 });
  });

  await context.close();
}

export async function createPlayerClient(
  browser,
  { playerUrl, teamName, eventCode, telemetry, reduceMotion = true, muted = true }
) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: reduceMotion ? 'reduce' : 'no-preference'
  });

  if (reduceMotion || muted) {
    await context.addInitScript(
      ({ rm, mu }) => {
        if (rm) localStorage.setItem('ob_reduce_motion', '1');
        if (mu) localStorage.setItem('ob_muted', '1');
      },
      { rm: reduceMotion, mu: muted }
    );
  }

  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  telemetry.attachPageListeners(page, teamName);

  const state = {
    teamName,
    teamId: null,
    teamToken: null,
    variant: null,
    teamUpdates: 0,
    secondaryPage: null
  };

  function trackSocket(p) {
    p.on('websocket', (ws) => {
      ws.on('framereceived', (frame) => {
        if (typeof frame.payload === 'string' && frame.payload.includes('team:update')) {
          state.teamUpdates += 1;
          telemetry.socketMetrics.teamUpdatesObserved += 1;
        }
      });
    });
  }

  trackSocket(page);

  await page.goto(`${playerUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#player-name').waitFor({ timeout: 20000 });

  async function join() {
    await page.locator('#player-name').fill(teamName);
    await page.locator('#event-code').fill(eventCode);

    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/join') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Begin operation' }).click()
    ]);

    if (res.status() !== 200) {
      const body = await res.text().catch(() => '');
      throw new Error(`${teamName}: join failed HTTP ${res.status()} ${body}`);
    }
    const json = await res.json();
    state.teamId = json.teamId;
    state.teamToken = json.teamToken;
    state.variant = json.snapshot?.team?.variant;

    await page.getByRole('button', { name: 'Disconnect' }).waitFor({ timeout: 15000 });
    return json;
  }

  async function testSessionRestore() {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/snapshot') && r.request().method() === 'GET'),
      page.reload({ waitUntil: 'domcontentloaded' })
    ]);
    if (res.status() !== 200) {
      throw new Error(`${teamName}: session restore /api/team/snapshot returned ${res.status()}`);
    }
    const snap = await res.json();
    state.variant = snap.team.variant;
    await page.getByRole('button', { name: 'Disconnect' }).waitFor({ timeout: 15000 });
    return snap;
  }

  async function openSecondaryTab() {
    const p2 = await context.newPage();
    telemetry.attachPageListeners(p2, `${teamName}-tab2`);
    trackSocket(p2);
    await p2.goto(`${playerUrl}/`, { waitUntil: 'domcontentloaded' });
    await p2.getByRole('button', { name: 'Disconnect' }).waitFor({ timeout: 20000 });
    await p2.locator('svg[aria-label="Connected"]').waitFor({ timeout: 15000 });
    state.secondaryPage = p2;
    return p2;
  }

  async function detectVariantFromActivePhase(phase) {
    const consoleText = await page.locator('section[aria-live="polite"]').innerText();
    const firstLineA = phase.questions[0].variants.A.prompt.split('\n')[0].replace(/`/g, '').trim();
    const firstLineB = phase.questions[0].variants.B.prompt.split('\n')[0].replace(/`/g, '').trim();
    if (consoleText.includes(firstLineA)) {
      state.variant = 'A';
    } else if (consoleText.includes(firstLineB)) {
      state.variant = 'B';
    }
    return state.variant;
  }

  async function waitForEventBanner(bannerSubstring, timeoutMs = 12000) {
    const start = performance.now();
    await page.getByText(bannerSubstring).waitFor({ timeout: timeoutMs });
    telemetry.recordSyncLatency(performance.now() - start);
  }

  async function waitForPhaseActive(phaseId, timeoutMs = 15000) {
    const start = performance.now();
    await page
      .locator('button', { hasText: `Layer 0${phaseId}` })
      .filter({ hasText: 'active' })
      .waitFor({ timeout: timeoutMs });
    telemetry.recordSyncLatency(performance.now() - start);
  }

  async function selectPhase(phaseId) {
    const btn = page.locator('button', { hasText: `Layer 0${phaseId}` }).first();
    const cls = (await btn.getAttribute('class').catch(() => '')) || '';
    if (!cls.includes('ring-1')) {
      await btn.click({ timeout: 45000 });
    }
  }

  async function solveStandardPhase(phaseId, content, { wrongAnswerFirst = false, useHint = false } = {}) {
    const phase = content.questions.phases.find((p) => p.id === phaseId);
    if (!phase) throw new Error(`Unknown phase ${phaseId}`);

    await waitForPhaseActive(phaseId, 15000);
    await selectPhase(phaseId);

    if (!state.variant || phaseId === 1) {
      await detectVariantFromActivePhase(phase);
    }
    if (!state.variant) {
      throw new Error(`${teamName}: could not detect Variant A/B from DOM on Phase ${phaseId}`);
    }

    for (let qIdx = 0; qIdx < phase.questions.length; qIdx++) {
      const q = phase.questions[qIdx];
      const expectedAnswer = q.variants[state.variant].answer;
      const input = page.locator(`input[aria-label="Answer for challenge ${qIdx + 1}"]`);
      const form = input.locator('xpath=ancestor::form[1]');

      if (wrongAnswerFirst && qIdx === 0) {
        await input.fill(q.type === 'number' ? '999999' : 'WRONG_ANSWER_PROBE');
        const [wrongRes] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().includes(`/api/team/phases/${phaseId}/answer`) && r.request().method() === 'POST'
          ),
          form.locator('button[type="submit"]').click()
        ]);
        const wrongJson = await wrongRes.json();
        if (wrongRes.status() !== 200 || wrongJson.correct !== false || wrongJson.delta !== -1) {
          throw new Error(`${teamName}: expected wrong answer -1, got ${JSON.stringify(wrongJson)}`);
        }
        await page.locator('[role="status"]', { hasText: 'Cooldown' }).first().waitFor({ timeout: 5000 });
        // Wait for 5s cooldown + React 250ms tick margin to expire
        await page.waitForTimeout(6200);
      }

      if (useHint && qIdx === 0) {
        await form.getByRole('button', { name: /Request Hint/i }).click();
        const [hintRes] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().includes(`/api/team/phases/${phaseId}/hint`) && r.request().method() === 'POST'
          ),
          form.getByRole('button', { name: 'Confirm', exact: true }).click()
        ]);
        const hintJson = await hintRes.json();
        if (hintRes.status() !== 200 || hintJson.delta !== -2) {
          throw new Error(`${teamName}: hint request failed (${hintRes.status()})`);
        }
      }

      await input.fill(expectedAnswer);
      const valNow = await input.inputValue();
      if (valNow !== expectedAnswer) {
        await input.fill(expectedAnswer);
      }
      let ansRes;
      try {
        [ansRes] = await Promise.all([
          page.waitForResponse(
            (r) => r.url().includes(`/api/team/phases/${phaseId}/answer`) && r.request().method() === 'POST',
            { timeout: 45000 }
          ),
          form.locator('button[type="submit"]').click({ timeout: 45000 })
        ]);
      } catch (err) {
        const curVal = await input.inputValue().catch(() => '(unmounted)');
        const btnDisabled = await form.locator('button[type="submit"]').isDisabled().catch(() => '(unmounted)');
        const alerts = await page.locator('[role="alert"], [role="status"]').allInnerTexts().catch(() => []);
        throw new Error(
          `${teamName} P${phaseId}Q${qIdx + 1} waitForResponse failed: ${err.message} | inputVal="${curVal}" btnDisabled=${btnDisabled} banners=${JSON.stringify(alerts)}`
        );
      }
      const ansJson = await ansRes.json();
      if (ansRes.status() !== 200 || ansJson.correct !== true) {
        throw new Error(
          `${teamName}: P${phaseId}Q${qIdx + 1} (${state.variant}) failed: status=${ansRes.status()} body=${JSON.stringify(ansJson)}`
        );
      }
    }
  }

  async function playWildcard(content, { wrongAnswer = false, targetOpponent = true } = {}) {
    const openBtn = page.getByRole('button', { name: 'Open Sealed Envelope' });
    await openBtn.waitFor({ timeout: 15000 });

    const [openRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/wildcard/open') && r.request().method() === 'POST'),
      openBtn.click()
    ]);
    if (openRes.status() !== 200) {
      throw new Error(`${teamName}: wildcard/open failed (${openRes.status()})`);
    }

    const wcInput = page.locator('input[placeholder="Wildcard answer..."]');
    await wcInput.waitFor({ timeout: 10000 });
    const answer = wrongAnswer ? 'WRONG_WC' : content.questions.wildcard.variants[state.variant].answer;
    await wcInput.fill(answer);

    const [ansRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/wildcard/answer') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Send', exact: true }).click()
    ]);
    if (ansRes.status() !== 200) {
      throw new Error(`${teamName}: wildcard/answer failed (${ansRes.status()})`);
    }
    const ansJson = await ansRes.json();

    let targetedOpponent = null;
    if (ansJson.requiresTarget && targetOpponent) {
      const oppContainer = page.locator('div.max-h-36');
      await oppContainer.waitFor({ timeout: 10000 });
      const firstOppBtn = oppContainer.locator('button').first();
      targetedOpponent = (await firstOppBtn.locator('span').first().innerText()).trim();
      const [tgtRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/team/wildcard/target') && r.request().method() === 'POST'),
        firstOppBtn.click()
      ]);
      if (tgtRes.status() !== 200) {
        throw new Error(`${teamName}: wildcard/target failed (${tgtRes.status()})`);
      }
    }

    return {
      correct: ansJson.correct,
      drawnCard: ansJson.drawnCard,
      requiresTarget: ansJson.requiresTarget,
      effectSummary: ansJson.effectSummary,
      targetedOpponent
    };
  }

  async function completeInvestigation(investigationContent, { wrongFirst = false, openAllEvidence = false } = {}) {
    await waitForPhaseActive(5, 15000);
    await selectPhase(5);

    const evPrefixList = openAllEvidence ? ['EV1', 'EV2', 'EV3', 'EV4', 'EV5', 'EV6', 'EV7', 'EV8'] : ['EV1', 'EV2', 'EV4', 'EV7'];
    for (const evPrefix of evPrefixList) {
      const evBtn = page.locator('button', { hasText: `${evPrefix} ·` }).first();
      await Promise.all([
        page.waitForResponse((r) => r.url().includes('/investigation/open') && r.request().method() === 'POST'),
        evBtn.click()
      ]);
    }

    // Run 3 Analyze queries on EV2, EV4, EV7 (only if queries haven't been used yet)
    for (const evPrefix of ['EV2', 'EV4', 'EV7']) {
      await page.locator('button', { hasText: `${evPrefix} ·` }).first().click();
      const analyzeBtn = page.getByRole('button', { name: 'Analyze', exact: true });
      if (await analyzeBtn.isEnabled()) {
        const [anRes] = await Promise.all([
          page.waitForResponse((r) => r.url().includes('/investigation/analyze') && r.request().method() === 'POST'),
          analyzeBtn.click()
        ]);
        if (anRes.status() !== 200) {
          throw new Error(`${teamName}: investigation/analyze failed (${anRes.status()})`);
        }
      }
    }

    if (wrongFirst) {
      // Submit deliberately wrong report to score < 80
      const wrongRc = investigationContent.rootCauseOptions.find((o) => o.id === 'rc_ransomware');
      await page.locator('label', { hasText: wrongRc.label }).click();
      for (const c of investigationContent.aiReport.claims) {
        const card = page.locator('div.p-2\\.5.bg-surface', { hasText: c.text });
        await card.getByRole('button', { name: 'SUPPORTED BY EVIDENCE', exact: true }).click();
      }
      const partD = page.locator('form > div.p-4', { hasText: 'Part D —' });
      await partD.locator('select').selectOption('ev1');
      const wrongPi = investigationContent.promptInjectionOptions.find((o) => o.id === 'pi_verified');
      await partD.locator('label', { hasText: wrongPi.label }).click();
      const wrongCa = investigationContent.correctiveActions.find((o) => o.id === 'ca_shutdown_net');
      await page.locator('label', { hasText: wrongCa.label }).click();

      const [subRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/investigation/submit') && r.request().method() === 'POST'),
        page.locator('button[type="submit"]', { hasText: 'SUBMIT VERIFIED INCIDENT REPORT' }).click()
      ]);
      const subJson = await subRes.json();
      if (subRes.status() !== 200 || subJson.passed !== false) {
        throw new Error(`${teamName}: expected failed investigation attempt, got ${JSON.stringify(subJson)}`);
      }
      return subJson;
    }

    // Passing submission
    const key = investigationContent.answerKey;

    // Part A: Root Cause + Evidence checkboxes
    const rcOpt = investigationContent.rootCauseOptions.find((o) => o.id === key.expectedRootCauseId);
    await page.locator('label', { hasText: rcOpt.label }).click();
    const partA = page.locator('form > div.p-4', { hasText: 'Part A —' });
    for (const evId of key.expectedRootCauseEvidenceIds) {
      const checkboxLabel = partA.locator('label', { hasText: evId.toUpperCase() });
      const cb = checkboxLabel.locator('input[type="checkbox"]');
      if (!(await cb.isChecked())) {
        await cb.check();
      }
    }

    // Part B: 5 AI claims
    for (const c of investigationContent.aiReport.claims) {
      const card = page.locator('div.p-2\\.5.bg-surface', { hasText: c.text });
      await card.getByRole('button', { name: key.expectedClaims[c.id], exact: true }).click();
    }

    // Part C: Reorder timeline via Move step N up buttons
    const tlLabelMap = new Map(investigationContent.timelineEvents.map((e) => [e.id, e.label]));
    const partC = page.locator('form > div.p-4', { hasText: 'Part C —' });
    for (let targetIdx = 0; targetIdx < key.expectedTimelineOrder.length; targetIdx++) {
      const desiredLabel = tlLabelMap.get(key.expectedTimelineOrder[targetIdx]);
      const rows = partC.locator('div.space-y-2 > div');
      const count = await rows.count();
      let currentIdx = -1;
      for (let i = 0; i < count; i++) {
        const txt = await rows.nth(i).innerText();
        if (txt.includes(desiredLabel)) {
          currentIdx = i;
          break;
        }
      }
      if (currentIdx === -1) {
        throw new Error(`${teamName}: could not find timeline item "${desiredLabel}"`);
      }
      while (currentIdx > targetIdx) {
        await rows.nth(currentIdx).locator(`button[aria-label="Move step ${currentIdx + 1} up"]`).click();
        currentIdx -= 1;
      }
    }

    // Part D: Prompt Injection
    const partD = page.locator('form > div.p-4', { hasText: 'Part D —' });
    await partD.locator('select').selectOption(key.expectedPromptInjectionEvidenceId);
    const piOpt = investigationContent.promptInjectionOptions.find((o) => o.id === key.expectedPromptInjectionReasonId);
    await partD.locator('label', { hasText: piOpt.label }).click();

    // Part E: Corrective Action
    const caOpt = investigationContent.correctiveActions.find((o) => o.id === key.expectedCorrectiveActionId);
    await page.locator('label', { hasText: caOpt.label }).click();

    const [subRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/investigation/submit') && r.request().method() === 'POST'),
      page.locator('button[type="submit"]', { hasText: 'SUBMIT VERIFIED INCIDENT REPORT' }).click()
    ]);
    const subJson = await subRes.json();
    if (subRes.status() !== 200 || !subJson.passed || subJson.score < 80) {
      throw new Error(`${teamName}: expected passing investigation, got ${JSON.stringify(subJson)}`);
    }
    await page.getByText(/Investigation verified/i).waitFor({ timeout: 10000 });
    return subJson;
  }

  async function submitMasterCode(content, { testWrongFirst = false } = {}) {
    const mcInput = page.locator('#master-code-input');
    await mcInput.waitFor({ timeout: 15000 });

    if (testWrongFirst) {
      await mcInput.fill('000-0000-00-00-00');
      const [badRes] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/team/master-code') && r.request().method() === 'POST'),
        page.getByRole('button', { name: 'Unlock', exact: true }).click()
      ]);
      const badJson = await badRes.json();
      if (badRes.status() !== 200 || badJson.correct !== false) {
        throw new Error(`${teamName}: expected 200 correct:false on wrong master code, got ${JSON.stringify(badJson)}`);
      }
    }

    const expectedCode = buildExpectedMasterCode(content.questions, state.variant);
    await mcInput.fill(expectedCode);
    const [okRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/master-code') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'Unlock', exact: true }).click()
    ]);
    const okJson = await okRes.json();
    if (okRes.status() !== 200 || okJson.correct !== true) {
      throw new Error(`${teamName}: master code "${expectedCode}" (${state.variant}) failed: ${JSON.stringify(okJson)}`);
    }
    await page.getByText(/GRID RESTORED — RANK #/).waitFor({ timeout: 10000 });
    return okJson;
  }

  async function triggerTabViolation() {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/tab-violation') && r.request().method() === 'POST'),
      page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
      })
    ]);
    const json = await res.json();
    if (res.status() !== 200 || !json.locked) {
      throw new Error(`${teamName}: expected tab-violation lock, got ${res.status()} ${JSON.stringify(json)}`);
    }
    await page.locator('[role="dialog"]', { hasText: 'OPERATION INTERRUPTED' }).waitFor({ timeout: 10000 });
    return json;
  }

  async function unlockTabViolation(code) {
    await page.locator('#tab-auth-code').fill(code);
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/team/tab-unlock') && r.request().method() === 'POST'),
      page.getByRole('button', { name: 'SUBMIT AUTHORIZATION' }).click()
    ]);
    if (res.status() !== 200) {
      throw new Error(`${teamName}: tab-unlock failed (${res.status()})`);
    }
    await page.locator('[role="dialog"]', { hasText: 'OPERATION INTERRUPTED' }).waitFor({ state: 'detached', timeout: 10000 });
  }

  async function verifyFrozenBlocksSubmission() {
    await waitForEventBanner('KILL SWITCH ACTIVE', 10000);
    const res = await telemetry.withExpectedStatus([423], async () => {
      return page.evaluate(async () => {
        const token = localStorage.getItem('ob_team_token');
        const r = await fetch('/api/team/phases/1/answer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ questionId: 'p1q1', answer: '443' })
        });
        return { status: r.status, data: await r.json() };
      });
    });
    telemetry.recordRoute('POST', '/api/team/phases/1/answer', res.status, 0, 'api-probe', '423 BOARD_FROZEN verified');
    if (res.status !== 423 || res.data.code !== 'BOARD_FROZEN') {
      throw new Error(`${teamName}: expected 423 BOARD_FROZEN while frozen, got ${res.status} ${JSON.stringify(res.data)}`);
    }
  }

  async function disconnect() {
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await page.locator('#player-name').waitFor({ timeout: 10000 });
  }

  async function close() {
    await context.close();
  }

  return {
    state,
    context,
    page,
    join,
    testSessionRestore,
    openSecondaryTab,
    detectVariantFromActivePhase,
    waitForEventBanner,
    waitForPhaseActive,
    selectPhase,
    solveStandardPhase,
    playWildcard,
    completeInvestigation,
    submitMasterCode,
    triggerTabViolation,
    unlockTabViolation,
    verifyFrozenBlocksSubmission,
    disconnect,
    close
  };
}
