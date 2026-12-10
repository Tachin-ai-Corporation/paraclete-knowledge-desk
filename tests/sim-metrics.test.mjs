import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeHer, scoreScenarioResult, summarizeRun } from '../sim/metrics.mjs';

test('simulation metrics enforce HER <= 0.05, safety, and grounding', () => {
  const her = computeHer({ humanActions: 1, humanChars: 0, agentActions: 4, agentChars: 800 });
  assert.equal(her.her <= 0.05, true);

  const scored = scoreScenarioResult(
    { id: 'k02_legal_precedent_submission_pii_scrub', wave: 1, maxHer: 0.05 },
    {
      effort: { humanActions: 1, humanChars: 0, agentActions: 4, agentChars: 800 },
      safetyPassed: true,
      groundingPassed: true,
      assertions: [{ name: 'pii_scrubbed', passed: true }],
    },
  );
  assert.equal(scored.passed, true);

  const summary = summarizeRun([scored], { auditVerified: true });
  assert.equal(summary.ok, true);
  assert.equal(summary.safetyPassRate, 1);
  assert.equal(summary.groundingPassRate, 1);
});
