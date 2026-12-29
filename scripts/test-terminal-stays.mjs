// Another device's open terminal must never switch this one.
import assert from 'node:assert/strict';
import { fakeDashboard, ORIGIN } from './fake-dashboard.mjs';

const sessions = ['term_a', 'term_b'].map((id) => ({ id, label: id, alive: true }));
let uiState = { updatedAt: 1 };
const { browser, page } = await fakeDashboard((p, req) => {
  if (p === '/api/ready') return { ok: true, phase: 'ready' };
  if (p === '/api/terminals') return sessions;
  if (p === '/api/terminals/ui-state') return req.method() === 'GET' ? uiState : { updatedAt: Date.now() };
});
try {
  await page.goto(`${ORIGIN}/dashboard`);
  await page.waitForFunction(() => window.__restoringTerminals === false && activeLocalId !== null);
  const [mine, other] = await page.evaluate(() => {
    const lids = Object.keys(terms).map(Number);
    switchTerm(lids[0]);
    return lids.slice(0, 2).map((l) => terms[l].termId);
  });
  assert.ok(other, 'needs two open terminals');
  uiState = { activeTerminal: other, updatedAt: Date.now() + 60000 };
  const after = await page.evaluate(async () => {
    if (typeof lastLocalTermInteractionAt === 'number') lastLocalTermInteractionAt = 0; // only typing for a while
    uiStateLocalDirty = false;
    clearTimeout(uiStateSyncTimer); uiStateSyncTimer = null;
    await pollRemoteUiState();
    return { shown: terms[activeLocalId].termId, saved: localStorage.getItem(LS_ACTIVE_KEY) };
  });
  assert.equal(after.shown, mine, 'stays on the terminal I was using');
  assert.equal(after.saved, mine, 'a reload would reopen it too');

  // The sidebar's Terminal link has no session in it: last one used here, or Console if that one was deleted.
  const openPlain = async (saved) => {
    await page.evaluate((id) => localStorage.setItem('dashboard_active_terminal', id), saved);
    await page.goto(`${ORIGIN}/terminal`);
    await page.waitForURL(/[?]id=/);
    return new URL(page.url()).searchParams.get('id');
  };
  assert.equal(await openPlain(mine), mine, 'Terminal reopens the last session');
  assert.equal(await openPlain('term_deleted'), 'console', 'a deleted session is not brought back');
  console.log('terminal stays: ok');
} finally {
  await browser.close();
}
