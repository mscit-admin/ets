// Project phases progress — a manual, weighted model of the project's delivery phases, stored as the settings value
// `project.phases` (an array of phase objects). It sits ALONGSIDE the function-level system roll-up (services/calc.js):
// the system % answers "how much of the catalogue is built", while the phases answer "how far through the project as a
// whole are we" (analysis, infrastructure, development, training, go-live…).
//
// Each phase is one of three kinds:
//   · auto      — takes its completion LIVE from the system functions completion (systemPct); carries its own weight,
//                 no sub-items. (At most one phase may be auto.)
//   · with items — broken into sub-items, each with its own weight and stored pct. The phase's WEIGHT is the SUM of its
//                 items' weights and its PCT is the items' weighted average, so adding/removing items reshapes the
//                 whole model automatically (1.12.x). Progress is entered per sub-item on the project-phases screen.
//   · simple    — no items: carries a free weight and a stored pct directly (the original model; kept for back-compat).
//
// The overall project % is the weight-weighted average of the phases' effective completion.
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
export function phaseEffective(ph, systemPct) {
  if (ph.auto) return { weight: +ph.weight || 0, pct: +systemPct || 0 };
  const items = Array.isArray(ph.items) ? ph.items : [];
  if (items.length) {
    const w = items.reduce((a, it) => a + (+it.weight || 0), 0);
    const pct = w > 0 ? items.reduce((a, it) => a + (+it.weight || 0) * (+it.pct || 0), 0) / w : 0;
    return { weight: w, pct };
  }
  return { weight: +ph.weight || 0, pct: +ph.pct || 0 };
}

// Validate a `project.phases` value. Returns the normalised array or throws bad().
// Rules: 1..40 phases; each has a unique slug key, a required name_ar (≤200), an optional name_en, an optional icon
// slug, and a boolean auto (at most one phase auto). A phase may carry `items` (0..100 sub-items), each with a unique
// slug key within the phase, a required name_ar, an optional name_en, a finite weight 0..100000 and a finite pct
// 0..100. An auto phase may not have items. For a phase WITH items the phase weight/pct are derived from the items
// (and normalised onto the phase); for a simple/auto phase they come from weight (0..100000) and pct (0..100). The sum
// of the phases' effective weights must be > 0.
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
      const iw = num(it.weight, 'item_weight', i, { item: j });
      if (iw < 0 || iw > WEIGHT_MAX) throw bad('invalid_value', { field: 'item_weight', index: i, item: j });
      const ip = num(it.pct, 'item_pct', i, { item: j });
      if (ip < 0 || ip > 100) throw bad('invalid_value', { field: 'item_pct', index: i, item: j });
      return { key: ik, name_ar: iar, name_en: ien, weight: iw, pct: ip };
    });

    // weight / pct: derived from items when present, else read from the phase (simple/auto).
    let weight, pct;
    if (items.length) {
      const eff = phaseEffective({ auto: false, items }, 0);
      weight = eff.weight; pct = +eff.pct.toFixed(4);
    } else {
      weight = num(ph.weight, 'weight', i);
      if (weight < 0 || weight > WEIGHT_MAX) throw bad('invalid_value', { field: 'weight', index: i });
      pct = auto ? 0 : num(ph.pct, 'pct', i);
      if (pct < 0 || pct > 100) throw bad('invalid_value', { field: 'pct', index: i });
    }
    sumEff += phaseEffective({ auto, weight, items }, systemPct).weight;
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
    const items = Array.isArray(ph.items) ? ph.items.map(it => ({
      ...it, contribution: totalW > 0 ? (+it.weight || 0) * (+it.pct || 0) / totalW : 0,
    })) : undefined;
    return { ...ph, effective_pct: e.pct, effective_weight: e.weight, contribution, ...(items ? { items } : {}) };
  });
  const pct = out.reduce((a, ph) => a + ph.contribution, 0);
  return { pct, total_weight: totalW, phases: out };
}
