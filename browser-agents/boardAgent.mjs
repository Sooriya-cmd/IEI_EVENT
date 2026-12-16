export async function createBoardClient(
  browser,
  { playerUrl, telemetry, label = 'Board-1', reduceMotion = false }
) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: reduceMotion ? 'reduce' : 'no-preference'
  });

  if (reduceMotion) {
    await context.addInitScript(() => {
      localStorage.setItem('ob_board_reduce_motion', '1');
    });
  }

  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  telemetry.attachPageListeners(page, label);

  let boardUpdates = 0;
  page.on('websocket', (ws) => {
    ws.on('framereceived', (frame) => {
      if (typeof frame.payload === 'string' && frame.payload.includes('board:update')) {
        boardUpdates += 1;
        telemetry.socketMetrics.boardUpdatesObserved += 1;
      }
    });
  });

  await page.goto(`${playerUrl}/board`, { waitUntil: 'domcontentloaded' });
  await page.getByText('SYNCED', { exact: true }).waitFor({ timeout: 15000 });
  await page.locator('h2', { hasText: 'Standings (' }).waitFor({ timeout: 15000 });

  async function getState() {
    const bodyText = await page.locator('body').innerText();
    const standingsHeading = await page.locator('h2', { hasText: 'Standings (' }).innerText();
    const countMatch = standingsHeading.match(/Standings \((\d+) Teams\)/);
    const totalTeams = countMatch ? Number(countMatch[1]) : 0;

    let badge = 'UNKNOWN';
    for (const candidate of ['BOARD FROZEN', 'EVENT PAUSED', 'FINAL RESULTS', 'LIVE', 'STANDBY']) {
      if (bodyText.includes(candidate)) {
        badge = candidate;
        break;
      }
    }

    const synced = bodyText.includes('SYNCED');
    return { badge, synced, totalTeams, boardUpdates };
  }

  async function waitForBadge(expectedBadge, timeoutMs = 12000) {
    const start = performance.now();
    await page.getByText(expectedBadge, { exact: true }).waitFor({ timeout: timeoutMs });
    telemetry.recordSyncLatency(performance.now() - start);
  }

  async function waitForTeamCount(minCount, timeoutMs = 15000) {
    const start = performance.now();
    await page.waitForFunction(
      (min) => {
        const h2 = Array.from(document.querySelectorAll('h2')).find((el) =>
          el.textContent?.includes('Standings (')
        );
        if (!h2) return false;
        const m = h2.textContent.match(/Standings \((\d+) Teams\)/);
        return m ? Number(m[1]) >= min : false;
      },
      minCount,
      { timeout: timeoutMs }
    );
    telemetry.recordSyncLatency(performance.now() - start);
  }

  async function toggleLowMotion() {
    const btn = page.locator('button[aria-label="Toggle Low-Motion Projector Mode"]');
    await btn.click();
  }

  async function verifyNoSecretLeakage(forbiddenStrings = []) {
    const html = await page.content();
    const apiRes = await page.evaluate(async () => {
      const r = await fetch('/api/board');
      return { status: r.status, text: await r.text() };
    });

    if (apiRes.status !== 200) {
      throw new Error(`${label}: /api/board returned ${apiRes.status}`);
    }

    const combined = html + '\n' + apiRes.text;
    const defaultSecrets = [
      '443-0000-10-13-20',
      '80-1111-15-11-20',
      'rc_config',
      'ca_restore_pool',
      'token_hash',
      'teamToken',
      'admin_token'
    ];
    for (const secret of [...defaultSecrets, ...forbiddenStrings]) {
      if (combined.includes(secret)) {
        throw new Error(`${label}: Secret leakage detected in /board DOM or /api/board payload: "${secret}"`);
      }
    }

    // Also inspect JSON keys on /api/board
    const parsed = JSON.parse(apiRes.text);
    if (!parsed || !Array.isArray(parsed.teams)) {
      throw new Error(`${label}: /api/board invalid payload shape`);
    }
    for (const t of parsed.teams) {
      if ('tokenHash' in t || 'token_hash' in t || 'teamToken' in t || 'variant' in t) {
        // Note: check if variant or secret fields appear
        if ('tokenHash' in t || 'token_hash' in t || 'teamToken' in t) {
          throw new Error(`${label}: Token field leaked in /api/board team object`);
        }
      }
    }
    return { teamCount: parsed.teams.length, revision: parsed.revision };
  }

  async function close() {
    await context.close();
  }

  return {
    label,
    context,
    page,
    getState,
    waitForBadge,
    waitForTeamCount,
    toggleLowMotion,
    verifyNoSecretLeakage,
    close
  };
}
