// The Initial statistics engine. Pure functions, no dependencies: runs on the server and in the browser.
//
// House rules (same as our test-analysis process):
//  - Bayesian: Beta(conversions + 1, visitors - conversions + 1) posterior per variation,
//    Monte Carlo P(variant > control). >= 80% = WIN, <= 20% = LOSS, in between = FLAT.
//  - Sample ratio mismatch: chi-square on visitors vs planned split, flag if p < 0.01.
//  - Runtime under 14 days (2 full weekly cycles) is flagged.
//  - A/A tests are expected to be FLAT; a WIN or LOSS on an A/A means a setup or tracking problem.

export const WIN_THRESHOLD = 0.8;
export const LOSS_THRESHOLD = 0.2;
export const SRM_ALPHA = 0.01;
export const MIN_RUNTIME_DAYS = 14;
export const LOW_CONVERSIONS = 100;

export type Arm = { name: string; visitors: number; conversions: number; weight?: number };
export type Verdict = 'win' | 'loss' | 'flat';

// ---------- random numbers ----------
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalSampler(rand: () => number) {
  let spare: number | null = null;
  return () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0, v = 0, s = 0;
    do { u = rand() * 2 - 1; v = rand() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * m;
    return u * m;
  };
}

// Marsaglia-Tsang gamma sampler (shape >= 1; shapes here are always >= 1 because of the +1 prior).
function gammaSampler(rand: () => number, normal: () => number) {
  return (shape: number) => {
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x: number, v: number;
      do { x = normal(); v = 1 + c * x; } while (v <= 0);
      v = v * v * v;
      const u = rand();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
}

// For large counts the Beta posterior is indistinguishable from a normal with the same mean/variance,
// and sampling it that way is ~10x faster. Exact gamma sampling is used for small counts.
function betaSampler(rand: () => number) {
  const normal = normalSampler(rand);
  const gamma = gammaSampler(rand, normal);
  return (a: number, b: number) => {
    if (a > 500 && b > 500) {
      const n = a + b;
      const mean = a / n;
      const sd = Math.sqrt((a * b) / (n * n * (n + 1)));
      return mean + sd * normal();
    }
    const x = gamma(a);
    const y = gamma(b);
    return x / (x + y);
  };
}

// ---------- Bayesian ----------
export type BayesArm = {
  name: string;
  visitors: number;
  conversions: number;
  cr: number;
  uplift: number | null;          // relative to control, e.g. 0.05 = +5%
  probBeatControl: number | null; // P(arm > control)
  probBest: number;               // P(arm is best of all arms)
  ci95: [number, number] | null;  // 95% credible interval of the relative uplift
  verdict: Verdict | null;
};

export function verdictFromProbability(p: number): Verdict {
  if (p >= WIN_THRESHOLD) return 'win';
  if (p <= LOSS_THRESHOLD) return 'loss';
  return 'flat';
}

/** arms[0] is the control. */
export function bayesian(arms: Arm[], draws = 200_000, seed = 42): BayesArm[] {
  const rand = mulberry32(seed);
  const beta = betaSampler(rand);
  const k = arms.length;
  const params = arms.map((a) => [a.conversions + 1, Math.max(a.visitors - a.conversions, 0) + 1]);
  const beatControl = new Array(k).fill(0);
  const best = new Array(k).fill(0);
  const rel: Float64Array[] = arms.map(() => new Float64Array(draws));
  const sample = new Float64Array(k);

  for (let i = 0; i < draws; i++) {
    let bestIdx = 0;
    for (let j = 0; j < k; j++) {
      sample[j] = beta(params[j][0], params[j][1]);
      if (sample[j] > sample[bestIdx]) bestIdx = j;
    }
    best[bestIdx]++;
    for (let j = 1; j < k; j++) {
      if (sample[j] > sample[0]) beatControl[j]++;
      rel[j][i] = sample[j] / sample[0] - 1;
    }
  }

  return arms.map((a, j) => {
    const cr = a.visitors ? a.conversions / a.visitors : 0;
    const crControl = arms[0].visitors ? arms[0].conversions / arms[0].visitors : 0;
    if (j === 0) {
      return { name: a.name, visitors: a.visitors, conversions: a.conversions, cr, uplift: null, probBeatControl: null, probBest: best[0] / draws, ci95: null, verdict: null };
    }
    const sorted = rel[j].sort();
    const p = beatControl[j] / draws;
    return {
      name: a.name, visitors: a.visitors, conversions: a.conversions, cr,
      uplift: crControl ? cr / crControl - 1 : null,
      probBeatControl: p,
      probBest: best[j] / draws,
      ci95: [sorted[Math.floor(draws * 0.025)], sorted[Math.floor(draws * 0.975)]],
      verdict: verdictFromProbability(p),
    };
  });
}

// ---------- normal distribution helpers ----------
export function normCdf(x: number): number {
  // Abramowitz-Stegun 7.1.26 via erf, accurate to ~1e-7
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Inverse standard normal CDF (Acklam's algorithm). */
export function normInv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ---------- Frequentist ----------
export type FreqArm = {
  name: string; visitors: number; conversions: number; cr: number;
  uplift: number | null; pValue: number | null; confidence: number | null;
  ci95: [number, number] | null; significant: boolean | null; verdict: Verdict | null;
};

/** Two-sided two-proportion z-test of every arm against arms[0]. */
export function frequentist(arms: Arm[], confidenceLevel = 0.95): FreqArm[] {
  const alpha = 1 - confidenceLevel;
  const c = arms[0];
  const pc = c.visitors ? c.conversions / c.visitors : 0;
  return arms.map((a, j) => {
    const cr = a.visitors ? a.conversions / a.visitors : 0;
    if (j === 0) return { name: a.name, visitors: a.visitors, conversions: a.conversions, cr, uplift: null, pValue: null, confidence: null, ci95: null, significant: null, verdict: null };
    const pooled = (a.conversions + c.conversions) / Math.max(a.visitors + c.visitors, 1);
    const se = Math.sqrt(pooled * (1 - pooled) * (1 / Math.max(a.visitors, 1) + 1 / Math.max(c.visitors, 1)));
    const z = se ? (cr - pc) / se : 0;
    const pValue = se ? 2 * (1 - normCdf(Math.abs(z))) : 1;
    const seDiff = Math.sqrt((cr * (1 - cr)) / Math.max(a.visitors, 1) + (pc * (1 - pc)) / Math.max(c.visitors, 1));
    const zc = normInv(1 - alpha / 2);
    const significant = pValue < alpha;
    return {
      name: a.name, visitors: a.visitors, conversions: a.conversions, cr,
      uplift: pc ? cr / pc - 1 : null,
      pValue, confidence: 1 - pValue,
      ci95: pc ? [(cr - pc - zc * seDiff) / pc, (cr - pc + zc * seDiff) / pc] : null,
      significant,
      verdict: significant ? (cr > pc ? 'win' : 'loss') : 'flat',
    };
  });
}

// ---------- chi-square / sample ratio mismatch ----------
function lnGamma(z: number): number {
  const g = 7;
  const coef = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  z -= 1;
  let x = coef[0];
  for (let i = 1; i < g + 2; i++) x += coef[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

/** Regularized upper incomplete gamma Q(s, x). */
function gammaQ(s: number, x: number): number {
  if (x <= 0) return 1;
  if (x < s + 1) {
    let sum = 1 / s, term = sum;
    for (let n = 1; n < 500; n++) { term *= x / (s + n); sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-15) break; }
    return 1 - sum * Math.exp(-x + s * Math.log(x) - lnGamma(s));
  }
  let b = x + 1 - s, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.exp(-x + s * Math.log(x) - lnGamma(s)) * h;
}

export function chiSquarePValue(stat: number, df: number): number {
  return gammaQ(df / 2, stat / 2);
}

/** Sample ratio mismatch: observed visitors vs the planned split (weights in any unit). */
export function srm(visitors: number[], weights: number[]) {
  const total = visitors.reduce((s, v) => s + v, 0);
  const wTotal = weights.reduce((s, w) => s + w, 0) || 1;
  let stat = 0;
  visitors.forEach((v, i) => {
    const expected = (total * weights[i]) / wTotal;
    if (expected > 0) stat += ((v - expected) ** 2) / expected;
  });
  const pValue = total > 0 && visitors.length > 1 ? chiSquarePValue(stat, visitors.length - 1) : 1;
  return { stat, pValue, mismatch: pValue < SRM_ALPHA };
}

// ---------- planning: sample size, duration, MDE, contribution ----------
/** Visitors needed per group to detect a relative lift (two-sided, Bonferroni-corrected for >1 variant). */
export function sampleSizePerGroup(baseline: number, relativeMde: number, confidenceLevel = 0.95, power = 0.8, variants = 1): number {
  const p1 = baseline;
  const p2 = baseline * (1 + relativeMde);
  if (p1 <= 0 || p1 >= 1 || p2 <= 0 || p2 >= 1 || p1 === p2) return Infinity;
  const alpha = (1 - confidenceLevel) / Math.max(variants, 1);
  const za = normInv(1 - alpha / 2);
  const zb = normInv(power);
  const pbar = (p1 + p2) / 2;
  const n = (za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p2 - p1) ** 2;
  return Math.ceil(n);
}

export function testDuration(baseline: number, relativeMde: number, dailyVisitors: number, variants = 1, confidenceLevel = 0.95, power = 0.8) {
  const perGroup = sampleSizePerGroup(baseline, relativeMde, confidenceLevel, power, variants);
  const total = perGroup * (variants + 1);
  const days = dailyVisitors > 0 ? Math.ceil(total / dailyVisitors) : Infinity;
  return { perGroup, total, days, weeks: Math.ceil(days / 7) };
}

/** Smallest relative lift detectable with n visitors per group (inverse of sampleSizePerGroup). */
export function mdeForSample(baseline: number, perGroup: number, confidenceLevel = 0.95, power = 0.8, variants = 1): number {
  if (perGroup <= 0) return Infinity;
  let lo = 1e-4, hi = Math.min(10, 1 / baseline - 1 - 1e-9);
  if (sampleSizePerGroup(baseline, hi, confidenceLevel, power, variants) > perGroup) return Infinity;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (sampleSizePerGroup(baseline, mid, confidenceLevel, power, variants) > perGroup) lo = mid; else hi = mid;
  }
  return hi;
}

export function mdeByWeek(baseline: number, dailyVisitors: number, variants = 1, confidenceLevel = 0.95, power = 0.8, weeks = 6) {
  return Array.from({ length: weeks }, (_, i) => {
    const perGroup = Math.floor((dailyVisitors * 7 * (i + 1)) / (variants + 1));
    return { week: i + 1, perGroup, mde: mdeForSample(baseline, perGroup, confidenceLevel, power, variants) };
  });
}

/** Extra yearly revenue if the measured uplift holds for all traffic. */
export function yearlyContribution(dailyVisitors: number, baseline: number, relativeUplift: number, averageOrderValue: number) {
  const extraConversions = dailyVisitors * 365 * baseline * relativeUplift;
  return { extraConversions, revenue: extraConversions * averageOrderValue };
}

// ---------- data quality ----------
export type QualityFlag = { level: 'warn' | 'error'; message: string };

export function qualityChecks(opts: {
  arms: Arm[]; runtimeDays: number | null; isAA: boolean; verdicts: (Verdict | null)[];
}): QualityFlag[] {
  const flags: QualityFlag[] = [];
  const { arms, runtimeDays, isAA, verdicts } = opts;
  const weights = arms.map((a) => a.weight ?? 1);
  const s = srm(arms.map((a) => a.visitors), weights);
  if (s.mismatch) flags.push({ level: 'error', message: `Sample ratio mismatch (chi-square p = ${s.pValue.toExponential(2)}). Visitors don't match the planned split; check the setup before trusting results.` });
  if (runtimeDays !== null && runtimeDays < MIN_RUNTIME_DAYS) flags.push({ level: 'warn', message: `Runtime is ${Math.floor(runtimeDays)} days; run at least ${MIN_RUNTIME_DAYS} days (2 full weekly cycles).` });
  const low = arms.filter((a) => a.conversions < LOW_CONVERSIONS);
  if (low.length) flags.push({ level: 'warn', message: `Low conversion counts (< ${LOW_CONVERSIONS}) in: ${low.map((a) => a.name).join(', ')}.` });
  if (isAA && verdicts.some((v) => v === 'win' || v === 'loss')) flags.push({ level: 'error', message: 'A/A test shows a WIN or LOSS. Expected FLAT: this points to a setup or tracking problem.' });
  return flags;
}
