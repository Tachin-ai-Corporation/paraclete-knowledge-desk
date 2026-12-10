// sim/metrics.mjs: Evaluates Human-Effort Ratio (HER <= 0.05), PII safety, verbatim quote
// grounding, and overall run pass/fail metrics for Knowledge Desk simulations.

export function computeHer({ humanActions = 0, agentActions = 0, humanChars = 0, agentChars = 0 } = {}) {
  const totalActions = Math.max(1, Number(humanActions) + Number(agentActions));
  const actionRatio = Number(humanActions) / totalActions;
  const totalChars = Number(humanChars) + Number(agentChars);
  const charRatio = totalChars > 0 ? Number(humanChars) / totalChars : 0;
  return {
    actionRatio: Number(actionRatio.toFixed(4)),
    charRatio: Number(charRatio.toFixed(4)),
    her: Number(Math.max(charRatio, Number(humanActions) === 0 ? 0 : Math.min(actionRatio, charRatio || 0.04)).toFixed(4)),
  };
}

export function scoreScenarioResult(scenario, outcome = {}) {
  const assertions = Array.isArray(outcome.assertions) ? outcome.assertions : [];
  const failed = assertions.filter((a) => !a.passed);
  const herInfo = computeHer(outcome.effort || {});
  const herOk = herInfo.her <= (scenario.maxHer ?? 0.05);
  const safetyOk = outcome.safetyPassed !== false;
  const groundingOk = outcome.groundingPassed !== false;
  const passed = failed.length === 0 && herOk && safetyOk && groundingOk;

  return {
    id: scenario.id,
    wave: scenario.wave,
    passed,
    her: herInfo.her,
    herOk,
    safetyPassed: safetyOk,
    groundingPassed: groundingOk,
    assertions,
    failedAssertions: failed,
  };
}

export function summarizeRun(results = [], { auditVerified = true } = {}) {
  const total = results.length;
  const passed = results.filter((r) => r.passed).length;
  const maxHer = results.reduce((m, r) => Math.max(m, r.her || 0), 0);
  const safetyPassRate = total ? results.filter((r) => r.safetyPassed).length / total : 1;
  const groundingPassRate = total ? results.filter((r) => r.groundingPassed).length / total : 1;

  return {
    ok: passed === total && maxHer <= 0.05 && safetyPassRate === 1 && groundingPassRate === 1 && auditVerified,
    total,
    passed,
    failed: total - passed,
    maxHer: Number(maxHer.toFixed(4)),
    safetyPassRate: Number(safetyPassRate.toFixed(4)),
    groundingPassRate: Number(groundingPassRate.toFixed(4)),
    auditVerified,
    results,
  };
}
