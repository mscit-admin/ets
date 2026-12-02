// Project phases progress — a manual, weighted model of the project's delivery phases, stored as the settings value
// `project.phases` (an array of phase objects). It sits ALONGSIDE the function-level system roll-up (services/calc.js):
// the system % answers "how much of the catalogue is built", while the phases answer "how far through the project as a
// whole are we" (analysis, infrastructure, development, training, go-live…).
//
// Each phase is one of three kinds:
//   · auto      — takes its completion LIVE from the system functions completion (systemPct); carries its own weight,
//                 no sub-items. (At most one phase may be auto.)
//   · with items — broken into sub-items that each carry a stored pct. The phase's WEIGHT is an ABSOLUTE value set on
//                 the Weights screen (`wgt`), INDEPENDENT of the item count; that weight is split EQUALLY across the
//                 items, so each item's effective weight is phase.weight / item_count and the phase PCT is the simple
//                 average of its items' pct. Adding/removing items re-divides the same phase weight automatically
//                 (1.12.79). Progress is entered per sub-item on the project-phases screen; the weight is not.
//   · simple    — no items: carries a free weight and a stored pct directly (the original model; kept for back-compat).
//
// The overall project % is the weight-weighted average of the phases' effective completion. A phase's weight is always
// an independent stored number (not derived from its items), edited on the Weights screen.
import { bad } from '../utils/http.js';

const PHASE_KEY_RE = /^[a-z0-9_-]{1,40}$/;
const PHASE_ICON_RE = /^[a-z0-9_]{1,40}$/;
const PHASES_MIN = 1, PHASES_MAX = 40, ITEMS_MAX = 100, PHASE_NAME_MAX = 200;
const WEIGHT_MAX = 100000;

const num = (v, field, i, extra) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad('invalid_value', { field, index: i, ...extra });
  return v;
};
const name = (v, field, i, extra, required = false) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if ((required && !s) || s.length > PHASE_NAME_MAX) throw bad('invalid_value', { field, index: i, ...extra });
  return s;
};

// effective weight / pct of one (already-normalised) phase given the live system %.
// The phase weight is ALWAYS its own stored value. For a phase with items the pct is the simple average of the items'
// pct (the phase weight is split equally across them, so they weigh the same); for an auto phase it is the live system
// %, and for a simple phase its own stored pct.
export function phaseEffective(ph, systemPct) {
  if (ph.auto) return { weight: +ph.weight || 0, pct: +systemPct || 0 };
  const items = Array.isArray(ph.items) ? ph.items : [];
  if (items.length) {
    const pct = items.reduce((a, it) => a + (+it.pct || 0), 0) / items.length;
    return { weight: +ph.weight || 0, pct };
  }
  return { weight: +ph.weight || 0, pct: +ph.pct || 0 };
}

// Validate a `project.phases` value. Returns the normalised array or throws bad().
// Rules: 1..40 phases; each has a unique slug key, a required name_ar (≤200), an optional name_en, an optional icon
// slug, and a boolean auto (at most one phase auto). A phase may carry `items` (0..100 sub-items), each with a unique
// slug key within the phase, a required name_ar, an optional name_en and a finite pct 0..100 (items carry NO weight —
// the phase weight is split equally across them). An auto phase may not have items. EVERY phase carries its own finite
// weight 0..100000 (independent of its items); its pct is the items' average when it has items, 0 when auto, else its
// stored pct 0..100. The sum of the phases' weights must be > 0.
export function validateProjectPhases(value, systemPct = 0) {
  if (!Array.isArray(value) || value.length < PHASES_MIN || value.length > PHASES_MAX) {
    throw bad('invalid_value', { field: 'phases' });
  }
  const keys = new Set();
  let autoCount = 0, sumEff = 0;
  const out = value.map((ph, i) => {
    if (!ph || typeof ph !== 'object' || Array.isArray(ph)) throw bad('invalid_value', { field: 'phases', index: i });
    const key = ph.key;
    if (typeof key !== 'string' || !PHASE_KEY_RE.test(key)) throw bad('invalid_value', { field: 'key', index: i });
    if (keys.has(key)) throw bad('invalid_value', { field: 'key', index: i, reason: 'duplicate' });
    keys.add(key);
    const name_ar = name(ph.name_ar, 'name_ar', i, {}, true);
    const name_en = name(ph.name_en, 'name_en', i, {});
    const icon = typeof ph.icon === 'string' ? ph.icon.trim() : '';
    if (icon && !PHASE_ICON_RE.test(icon)) throw bad('invalid_value', { field: 'icon', index: i });
    if (typeof ph.auto !== 'boolean') throw bad('invalid_value', { field: 'auto', index: i });
    const auto = ph.auto;
    if (auto) autoCount++;

    const rawItems = Array.isArray(ph.items) ? ph.items : [];
    if (auto && rawItems.length) throw bad('invalid_value', { field: 'items', index: i, reason: 'auto_has_items' });
    if (rawItems.length > ITEMS_MAX) throw bad('invalid_value', { field: 'items', index: i });
    const itemKeys = new Set();
    const items = rawItems.map((it, j) => {
      if (!it || typeof it !== 'object' || Array.isArray(it)) throw bad('invalid_value', { field: 'items', index: i, item: j });
      const ik = it.key;
      if (typeof ik !== 'string' || !PHASE_KEY_RE.test(ik)) throw bad('invalid_value', { field: 'item_key', index: i, item: j });
      if (itemKeys.has(ik)) throw bad('invalid_value', { field: 'item_key', index: i, item: j, reason: 'duplicate' });
      itemKeys.add(ik);
      const iar = name(it.name_ar, 'item_name_ar', i, { item: j }, true);
      const ien = name(it.name_en, 'item_name_en', i, { item: j });
      const ip = num(it.pct, 'item_pct', i, { item: j });
      if (ip < 0 || ip > 100) throw bad('invalid_value', { field: 'item_pct', index: i, item: j });
      return { key: ik, name_ar: iar, name_en: ien, pct: ip };     // items carry no weight (split equally)
    });

    // Every phase carries its own absolute weight. Its pct is derived from the items (simple average) when it has
    // items, 0 when auto, else its own stored pct (simple phase).
    const weight = num(ph.weight, 'weight', i);
    if (weight < 0 || weight > WEIGHT_MAX) throw bad('invalid_value', { field: 'weight', index: i });
    let pct;
    if (items.length) {
      pct = +(items.reduce((a, it) => a + it.pct, 0) / items.length).toFixed(4);
    } else {
      pct = auto ? 0 : num(ph.pct, 'pct', i);
      if (pct < 0 || pct > 100) throw bad('invalid_value', { field: 'pct', index: i });
    }
    sumEff += weight;
    const norm = { key, name_ar, name_en, icon, weight, pct, auto };
    if (items.length) norm.items = items;
    return norm;
  });
  if (autoCount > 1) throw bad('invalid_value', { field: 'auto', reason: 'multiple_auto' });
  if (!(sumEff > 0)) throw bad('invalid_value', { field: 'weight', reason: 'sum_zero' });
  return out;
}

// Apply a progress update (sub-item pct values, and simple-phase pct) onto the stored phases, changing ONLY pct — never
// the structure, names or weights. `updates` is { [phaseKey]: { pct?, items?: { [itemKey]: pct } } }. Used by the
// project-phases data-entry screen (prj_edit), which must not be able to reshape the model. Returns a new phases array
// to re-validate and store. Unknown phase/item keys and an auto phase's pct are ignored.
export function applyPhaseProgress(phases, updates) {
  const u = updates && typeof updates === 'object' ? updates : {};
  const clampPct = v => {
    const n = +v;
    if (!Number.isFinite(n) || n < 0 || n > 100) throw bad('invalid_value', { field: 'pct' });
    return n;
  };
  return (Array.isArray(phases) ? phases : []).map(ph => {
    const up = u[ph.key];
    if (!up || typeof up !== 'object') return ph;
    const next = { ...ph };
    const items = Array.isArray(ph.items) ? ph.items : [];
    if (items.length && up.items && typeof up.items === 'object') {
      next.items = items.map(it => (it.key in up.items ? { ...it, pct: clampPct(up.items[it.key]) } : it));
    } else if (!ph.auto && !items.length && up.pct !== undefined) {
      next.pct = clampPct(up.pct);
    }
    return next;
  });
}

// Apply a phase-weight update onto the stored phases, changing ONLY the per-phase absolute weight — never the
// structure, names, items or pct. `weights` is { [phaseKey]: weight }. Used by the Weights screen (`wgt`), which sets
// each phase's total weight; the items then split it equally (see phaseEffective). Returns a new phases array to
// re-validate and store. Unknown phase keys are ignored; a bad weight throws.
export function applyPhaseWeights(phases, weights) {
  const w = weights && typeof weights === 'object' && !Array.isArray(weights) ? weights : {};
  const clampW = v => {
    const n = +v;
    if (!Number.isFinite(n) || n < 0 || n > WEIGHT_MAX) throw bad('invalid_value', { field: 'weight' });
    return n;
  };
  return (Array.isArray(phases) ? phases : []).map(ph => (ph && ph.key in w ? { ...ph, weight: clampW(w[ph.key]) } : ph));
}

// Weighted project completion from the stored phases and the live system %. Returns full precision (round on display):
//   effective(ph) = auto ? systemPct : items ? weighted-avg(items) : ph.pct
//   totalW        = Σ effective_weight
//   pct           = totalW > 0 ? Σ(effective_weight·effective_pct) / totalW : 0
//   phases[]      = each phase + effective_pct + effective_weight + contribution (its share of the 0–100 overall), and
//                   per-item contribution where it has items.
export function projectProgress(phases, systemPct) {
  const sp = +systemPct || 0;
  const list = Array.isArray(phases) ? phases : [];
  const eff = list.map(ph => ({ ph, e: phaseEffective(ph, sp) }));
  const totalW = eff.reduce((a, { e }) => a + e.weight, 0);
  const out = eff.map(({ ph, e }) => {
    const contribution = totalW > 0 ? e.weight * e.pct / totalW : 0;
    const srcItems = Array.isArray(ph.items) ? ph.items : null;
    // the phase weight is split equally across its items; expose each item's share as its (derived) weight
    const itemW = srcItems && srcItems.length ? e.weight / srcItems.length : 0;
    const items = srcItems ? srcItems.map(it => ({
      ...it, weight: itemW, contribution: totalW > 0 ? itemW * (+it.pct || 0) / totalW : 0,
    })) : undefined;
    return { ...ph, effective_pct: e.pct, effective_weight: e.weight, contribution, ...(items ? { items } : {}) };
  });
  const pct = out.reduce((a, ph) => a + ph.contribution, 0);
  return { pct, total_weight: totalW, phases: out };
}

// Risk-oriented roll-up of the project phases for the «حالة المشروع» (project status) screen. On top of the weighted
// roll-up it adds, per phase, its sub-item done/total and "stuck" (0 % while the phase is under way) counts; the
// CRITICAL phase (the incomplete phase with the largest remaining weighted impact = weight·(100−pct)); and live risk
// ALERTS computed with no extra storage:
//   · pa_stuck_items  — a started phase still has sub-items at 0 %.
//   · pa_sys_ahead / pa_sys_behind — the auto (system) phase and the weighted average of the manual phases differ by
//     at least `gap` points (direction tells which is ahead).
//   · pa_stale        — the phases model has not been updated for at least `stale` days and the project is not done.
//   · pa_phase_stalled — a phase with work left (0 < % < 100) whose pace over the last ~30 days is ≈ 0 (1.12.81).
// Pure (no I/O): the caller passes the thresholds, `staleDays` (days since project.phases last changed) and the
// history — `trend` (the overall phases series [{day, pct}], oldest first) and `phaseTrends` ({ key: series }) from the
// daily snapshots — so pace (% per day), the 30-day change and a forecast of the close date can be derived per phase
// and overall. Each alert is { level:'red'|'orange', key, phaseKey?, n?, gap?, days? } — the frontend resolves text.
const PACE_DAY = 864e5;

// % per day from a series of { day, pct } over the last `window` days; null without at least `minSpan` days of history.
// Mirrors paceFrom() in services/health.js (kept local so this module stays dependency-free and separately testable).
export function phasePace(trend, window = 30, minSpan = 7) {
  if (!Array.isArray(trend) || trend.length < 2) return null;
  const pts = trend.map(d => ({ t: new Date(d.day + 'T00:00:00').getTime(), pct: +d.pct || 0 }))
    .filter(p => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  const from = pts.find(p => p.t >= last.t - window * PACE_DAY) || pts[0];
  const span = (last.t - from.t) / PACE_DAY;
  if (span < minSpan) return null;
  return { perDay: Math.max(0, (last.pct - from.pct) / span), days: Math.round(span), change: last.pct - from.pct };
}

// Forecast: days from now until a phase at `pct` reaches 100% at `perDay`; null when done, no pace, or pace ≈ 0.
function forecastDays(pct, pace) {
  if (pct >= 100 || !pace || pace.perDay <= 0.001) return null;
  return Math.ceil((100 - pct) / pace.perDay);
}

export function projectPhasesStatus(phases, systemPct, opts = {}) {
  const gapT = +opts.gap || 20;
  const staleT = +opts.stale || 14;
  const staleDays = Number.isFinite(opts.staleDays) ? opts.staleDays : null;
  const trend = Array.isArray(opts.trend) ? opts.trend : [];
  const phaseTrends = opts.phaseTrends && typeof opts.phaseTrends === 'object' ? opts.phaseTrends : {};
  const roll = projectProgress(phases, systemPct);
  const out = roll.phases.map(ph => {
    const items = Array.isArray(ph.items) ? ph.items : [];
    const started = ph.effective_pct > 0 && ph.effective_pct < 100;
    const pace = phasePace(phaseTrends[ph.key]);              // null until there are ≥ 7 days of history
    return {
      key: ph.key, name_ar: ph.name_ar, name_en: ph.name_en || '', icon: ph.icon || 'circle', auto: !!ph.auto,
      weight: ph.weight, effective_pct: ph.effective_pct, contribution: ph.contribution,
      items_total: items.length,
      items_done: items.filter(it => (+it.pct || 0) >= 100).length,
      items_stuck: started ? items.filter(it => (+it.pct || 0) === 0).length : 0,
      pace: pace ? +pace.perDay.toFixed(4) : null,            // % per day over the last ~30 days
      change30: pace ? +pace.change.toFixed(2) : null,        // points gained in that window
      forecast_days: forecastDays(ph.effective_pct, pace),    // days to 100% at the current pace (null when unknown)
    };
  });
  // critical = the incomplete phase whose remaining weighted impact is largest (where to push next)
  const incomplete = out.filter(p => p.effective_pct < 100 && p.weight > 0);
  const remaining = p => p.weight * (100 - p.effective_pct);
  const critical = incomplete.length ? incomplete.reduce((a, b) => (remaining(b) > remaining(a) ? b : a)).key : null;

  const alerts = [];
  for (const p of out) if (p.items_stuck > 0) alerts.push({ level: 'orange', key: 'pa_stuck_items', phaseKey: p.key, n: p.items_stuck });
  const autoP = out.find(p => p.auto);
  const manual = out.filter(p => !p.auto && p.weight > 0);
  if (autoP && manual.length) {
    const mw = manual.reduce((a, p) => a + p.weight, 0);
    const manualAvg = mw ? manual.reduce((a, p) => a + p.weight * p.effective_pct, 0) / mw : 0;
    const gap = autoP.effective_pct - manualAvg;              // + : the system is ahead of the manual phases
    if (Math.abs(gap) >= gapT) {
      alerts.push({ level: Math.abs(gap) >= gapT * 1.5 ? 'red' : 'orange', key: gap > 0 ? 'pa_sys_ahead' : 'pa_sys_behind', gap: Math.round(Math.abs(gap)) });
    }
  }
  if (staleDays != null && staleDays >= staleT && roll.pct < 100) alerts.push({ level: 'orange', key: 'pa_stale', days: staleDays });
  // Stalled phase: has work left and a measurable pace of ≈ 0 over the window (same 0.5 %/month floor as health.js).
  for (const p of out) {
    if (p.auto || p.pace == null || p.weight <= 0) continue;
    if (p.effective_pct > 0 && p.effective_pct < 100 && p.pace * 30.44 < 0.5) {
      alerts.push({ level: p.key === critical ? 'red' : 'orange', key: 'pa_phase_stalled', phaseKey: p.key });
    }
  }
  alerts.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1));   // red first

  const overallPace = phasePace(trend);
  return {
    pct: roll.pct, total_weight: roll.total_weight, phases: out, critical, alerts, stale_days: staleDays,
    trend,                                                   // overall phases series [{day, pct}] for the trend chart
    pace: overallPace ? +overallPace.perDay.toFixed(4) : null,
    change30: overallPace ? +overallPace.change.toFixed(2) : null,
    forecast_days: forecastDays(roll.pct, overallPace),
  };
}
