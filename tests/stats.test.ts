import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bayesian, frequentist, srm, sampleSizePerGroup, mdeForSample, normInv, normCdf, chiSquarePValue, verdictFromProbability } from '../lib/stats.ts';

test('normal helpers', () => {
  assert.ok(Math.abs(normInv(0.975) - 1.959964) < 1e-5);
  assert.ok(Math.abs(normCdf(1.959964) - 0.975) < 1e-6);
});
test('chi-square p-value', () => {
  assert.ok(Math.abs(chiSquarePValue(3.841459, 1) - 0.05) < 1e-5);
  assert.ok(Math.abs(chiSquarePValue(9.21034, 2) - 0.01) < 1e-5);
});
test('verdict thresholds 80/20', () => {
  assert.equal(verdictFromProbability(0.8), 'win');
  assert.equal(verdictFromProbability(0.2), 'loss');
  assert.equal(verdictFromProbability(0.5), 'flat');
});
test('bayesian: identical arms ~50%, clear winner ~100%', () => {
  const r = bayesian([{ name: 'C', visitors: 10000, conversions: 500 }, { name: 'V', visitors: 10000, conversions: 500 }]);
  assert.ok(Math.abs(r[1].probBeatControl! - 0.5) < 0.01, String(r[1].probBeatControl));
  const w = bayesian([{ name: 'C', visitors: 10000, conversions: 500 }, { name: 'V', visitors: 10000, conversions: 650 }]);
  assert.ok(w[1].probBeatControl! > 0.999);
  assert.equal(w[1].verdict, 'win');
});
test('bayesian matches analytic normal approximation', () => {
  // C 1000/20000 vs V 1080/20000
  const r = bayesian([{ name: 'C', visitors: 20000, conversions: 1000 }, { name: 'V', visitors: 20000, conversions: 1080 }]);
  const p1 = 1001 / 20002, p2 = 1081 / 20002;
  const sd = Math.sqrt(p1 * (1 - p1) / 20003 + p2 * (1 - p2) / 20003);
  const expected = normCdf((p2 - p1) / sd);
  assert.ok(Math.abs(r[1].probBeatControl! - expected) < 0.005, `${r[1].probBeatControl} vs ${expected}`);
});
test('bayesian small counts (exact gamma path)', () => {
  const r = bayesian([{ name: 'C', visitors: 100, conversions: 10 }, { name: 'V', visitors: 100, conversions: 10 }]);
  assert.ok(Math.abs(r[1].probBeatControl! - 0.5) < 0.01);
  const sum = r.reduce((s, a) => s + a.probBest, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});
test('frequentist z-test', () => {
  const r = frequentist([{ name: 'C', visitors: 10000, conversions: 500 }, { name: 'V', visitors: 10000, conversions: 580 }]);
  // z ≈ 2.53 -> p ≈ 0.0114
  assert.ok(Math.abs(r[1].pValue! - 0.0114) < 0.001, String(r[1].pValue));
  assert.equal(r[1].verdict, 'win');
});
test('SRM', () => {
  assert.equal(srm([5000, 5000], [50, 50]).mismatch, false);
  assert.equal(srm([5000, 5300], [50, 50]).mismatch, true);
});
test('sample size vs known reference (5% baseline, 10% MDE, 95%, 80%) ≈ 31k', () => {
  const n = sampleSizePerGroup(0.05, 0.1);
  assert.ok(n > 31000 && n < 31500, String(n));
  const mde = mdeForSample(0.05, n);
  assert.ok(Math.abs(mde - 0.1) < 0.001, String(mde));
});
