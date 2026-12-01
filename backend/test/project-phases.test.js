// Project phases progress (manual weighted model). Pure maths/validator tests always run; the HTTP permission tests
// use the same disposable database as api.test.js (TEST_DATABASE_URL), whose public schema is dropped and recreated.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { projectProgress, validateProjectPhases } from '../src/services/project-phases.js';

// ---------------------------------------------------------------------------
// projectProgress() maths
// ---------------------------------------------------------------------------
test('projectProgress weights the phases and resolves the auto phase from the system %', () => {
  const phases = [
    { key: 'a', name_ar: 'أ', name_en: '', weight: 2, pct: 92, auto: false },
    { key: 'b', name_ar: 'ب', name_en: '', weight: 1, pct: 65, auto: false },
    { key: 'c', name_ar: 'ج', name_en: '', weight: 3, pct: 0, auto: true },   // auto → takes 41
    { key: 'd', name_ar: 'د', name_en: '', weight: 3, pct: 65, auto: false },
    { key: 'e', name_ar: 'هـ', name_en: '', weight: 1, pct: 0, auto: false },
  ];
  const r = projectProgress(phases, 41);
  assert.equal(r.total_weight, 10);
  // the auto phase uses 41, not its stored 0
  assert.equal(r.phases.find(p => p.key === 'c').effective_pct, 41);
  // Σ(w·eff)/Σw = (2·92 + 1·65 + 3·41 + 3·65 + 1·0)/10 = (184+65+123+195+0)/10 = 56.7
  assert.ok(Math.abs(r.pct - 56.7) < 1e-9, `pct=${r.pct}`);
  // contribution is the phase's share of the 0–100 overall; they sum to pct
  const sum = r.phases.reduce((a, p) => a + p.contribution, 0);
  assert.ok(Math.abs(sum - r.pct) < 1e-9);
  assert.ok(Math.abs(r.phases.find(p => p.key === 'a').contribution - 18.4) < 1e-9);
});

test('projectProgress with zero total weight is 0 (no division by zero)', () => {
  const r = projectProgress([{ key: 'a', name_ar: 'أ', name_en: '', weight: 0, pct: 80, auto: false }], 50);
  assert.equal(r.total_weight, 0);
  assert.equal(r.pct, 0);
  assert.equal(r.phases[0].contribution, 0);
  assert.equal(r.phases[0].effective_pct, 80);
});

// ---------------------------------------------------------------------------
// validateProjectPhases()
// ---------------------------------------------------------------------------
const okPhase = (o = {}) => ({ key: 'k', name_ar: 'اسم', name_en: 'Name', weight: 1, pct: 50, auto: false, ...o });

test('validateProjectPhases accepts a well-formed array and normalises names', () => {
  const out = validateProjectPhases([okPhase({ key: 'a', name_ar: '  التحليل  ', name_en: '  Analysis  ' }), okPhase({ key: 'b', auto: true, pct: 0 })]);
  assert.equal(out.length, 2);
  assert.equal(out[0].name_ar, 'التحليل');       // trimmed
  assert.equal(out[0].name_en, 'Analysis');
  assert.equal(out[1].auto, true);
});

test('validateProjectPhases rejects bad input', () => {
  const reject = v => assert.throws(() => validateProjectPhases(v), e => e.status === 400 && e.code === 'invalid_value');
  reject('nope');                                              // not an array
  reject([]);                                                  // empty
  reject([okPhase({ key: 'a' }), okPhase({ key: 'a' })]);      // duplicate keys
  reject([okPhase({ key: 'Bad Key' })]);                       // key not a slug
  reject([okPhase({ auto: true }), okPhase({ key: 'b', auto: true })]); // two auto
  reject([okPhase({ weight: -1 })]);                           // negative weight
  reject([okPhase({ name_ar: '   ' })]);                       // empty name_ar
  reject([okPhase({ pct: 150 })]);                             // pct out of range
  reject([okPhase({ weight: 0 })]);                            // sum of weights is 0
  reject([okPhase({ auto: 'yes' })]);                          // auto not a boolean
});

// ---------------------------------------------------------------------------
// sub-items: derived phase weight / weighted-average pct, validation, progress apply
// ---------------------------------------------------------------------------
import { applyPhaseProgress, phaseEffective } from '../src/services/project-phases.js';

test('a phase with items derives its weight (Σ) and weighted-average pct', () => {
  const phases = validateProjectPhases([
    { key: 'a', name_ar: 'أ', auto: false, items: [
      { key: 'i1', name_ar: 'x', weight: 1, pct: 100 },
      { key: 'i2', name_ar: 'y', weight: 2, pct: 40 }] },
    { key: 'dev', name_ar: 'تطوير', auto: true, weight: 3 },
    { key: 's', name_ar: 'بسيط', auto: false, weight: 1, pct: 50 },
  ]);
  assert.equal(phases[0].weight, 3);                           // 1 + 2
  assert.equal(phases[0].items.length, 2);
  const r = projectProgress(phases, 80);
  assert.ok(Math.abs(r.phases[0].effective_pct - 60) < 1e-9); // (1·100 + 2·40)/3
  assert.equal(r.phases[1].effective_pct, 80);                // auto → system %
  assert.equal(r.total_weight, 7);                            // 3 + 3 + 1
  assert.ok(Math.abs(r.pct - (3 * 60 + 3 * 80 + 1 * 50) / 7) < 1e-9);
  // per-item contribution sums to the phase contribution
  const a = r.phases[0];
  assert.ok(Math.abs(a.items.reduce((s, it) => s + it.contribution, 0) - a.contribution) < 1e-9);
});

test('validateProjectPhases validates and rejects bad sub-items', () => {
  const reject = v => assert.throws(() => validateProjectPhases(v), e => e.status === 400 && e.code === 'invalid_value');
  const withItems = items => [{ key: 'a', name_ar: 'أ', auto: false, items }];
  // valid
  assert.doesNotThrow(() => validateProjectPhases(withItems([{ key: 'i1', name_ar: 'x', weight: 1, pct: 50 }])));
  reject(withItems([{ key: 'i1', name_ar: 'x', weight: 1, pct: 50 }, { key: 'i1', name_ar: 'y', weight: 1, pct: 0 }])); // dup item key
  reject(withItems([{ key: 'Bad Key', name_ar: 'x', weight: 1, pct: 0 }]));   // item key not a slug
  reject(withItems([{ key: 'i1', name_ar: '   ', weight: 1, pct: 0 }]));      // empty item name_ar
  reject(withItems([{ key: 'i1', name_ar: 'x', weight: -1, pct: 0 }]));       // negative item weight
  reject(withItems([{ key: 'i1', name_ar: 'x', weight: 1, pct: 150 }]));      // item pct out of range
  reject([{ key: 'a', name_ar: 'أ', auto: true, weight: 1, items: [{ key: 'i', name_ar: 'x', weight: 1, pct: 0 }] }]); // auto may not have items
  reject(withItems([{ key: 'i', name_ar: 'x', weight: 0, pct: 0 }]));         // Σ effective weight 0
});

test('applyPhaseProgress changes only pct, never structure/weights/names', () => {
  const phases = validateProjectPhases([
    { key: 'a', name_ar: 'أ', auto: false, items: [{ key: 'i1', name_ar: 'x', weight: 2, pct: 0 }] },
    { key: 's', name_ar: 'بسيط', auto: false, weight: 1, pct: 0 },
    { key: 'dev', name_ar: 'ت', auto: true, weight: 1 },
  ]);
  const next = applyPhaseProgress(phases, { a: { items: { i1: 75 } }, s: { pct: 30 }, dev: { pct: 99 }, ghost: { pct: 10 } });
  assert.equal(next[0].items[0].pct, 75);
  assert.equal(next[0].items[0].name_ar, 'x');     // name kept
  assert.equal(next[0].items[0].weight, 2);        // weight kept
  assert.equal(next[1].pct, 30);                   // simple phase pct updated
  assert.equal(next[2].pct, 0);                    // auto phase pct NOT changed by progress
  assert.throws(() => applyPhaseProgress(phases, { a: { items: { i1: 150 } } }), e => e.code === 'invalid_value'); // clamp
  assert.equal(phaseEffective(next[0]).weight, 2); // helper sanity
});

// ---------------------------------------------------------------------------
// HTTP: permission guard + summary gating (needs the test database)
// ---------------------------------------------------------------------------
const url = process.env.TEST_DATABASE_URL;
const skip = !url && 'TEST_DATABASE_URL not set';

let server, base, pool;
const ids = {};
// [username, role, scopes]
const USERS = [
  ['root', 'admin'],                         // cfg + prj_view + erp_view
  ['pmu', 'pm'],                             // apv_final + prj_view + erp_view
  ['obsu', 'obs', [['department', 'hr']]],   // erp_view only: no cfg / apv_final / prj_view
];

before(async () => {
  if (skip) return;
  Object.assign(process.env, {
    DATABASE_URL: url, APP_SECRET: 'test-secret-'.padEnd(48, 'x'), NODE_ENV: 'test', COOKIE_SECURE: 'false',
    LOG_DIR: new URL('../logs-test', import.meta.url).pathname, LOG_LEVEL: 'warn', BCRYPT_ROUNDS: '4',
    MAX_FAILED_LOGINS: '50', LOGIN_RATE_LIMIT: '1000', ETS_ENV_FILE: 'none',
  });
  ({ pool } = await import('../src/db/pool.js'));
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await (await import('../src/db/migrate.js')).migrate({ log: () => {} });
  await (await import('../src/db/seed.js')).seed({ log: () => {} });
  const { hashPassword } = await import('../src/services/passwords.js');
  const h = await hashPassword('Passw0rd-123');
  for (const [u, role, scopes = []] of USERS) {
    const id = (await pool.query(`INSERT INTO users(username,full_name,password_hash,role_id,must_change_password) VALUES ($1,$2,$3,$4,false) RETURNING id`,
      [u, u, h, role])).rows[0].id;
    ids[u] = id;
    for (const [k, r] of scopes) await pool.query('INSERT INTO user_scopes(user_id,kind,ref_id) VALUES ($1,$2,$3)', [id, k, r]);
  }
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  if (skip) return;
  server.close();
  await new Promise(r => setTimeout(r, 200));
  await pool.end();
});

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method, headers: { 'x-requested-with': 'ets', 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  };
  return { get: p => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b),
    login: (u, pw = 'Passw0rd-123') => call('POST', '/auth/login', { username: u, password: pw }) };
}
const as = async u => { const c = client(); const r = await c.login(u); assert.equal(r.data.stage, 'done', u); return c; };

test('GET/PUT project-phases: cfg OR apv_final allowed, neither gets 403', { skip }, async () => {
  for (const u of ['root', 'pmu']) {
    const c = await as(u);
    const g = await c.get('/tracker/project-phases');
    assert.equal(g.status, 200, u);
    assert.ok(Array.isArray(g.data.phases) && g.data.phases.length === 6, u);     // the seeded default
    assert.equal(typeof g.data.system_pct, 'number', u);
    assert.equal(typeof g.data.pct, 'number', u);
    assert.equal(typeof g.data.total_weight, 'number', u);
  }
  // a reader with neither cfg nor apv_final is refused both verbs
  const obs = await as('obsu');
  assert.equal((await obs.get('/tracker/project-phases')).status, 403);
  assert.equal((await obs.put('/tracker/project-phases', { phases: [] })).status, 403);

  // a valid save round-trips and recomputes
  const root = await as('root');
  const phases = [
    { key: 'a', name_ar: 'التحليل', name_en: 'Analysis', weight: 2, pct: 100, auto: false },
    { key: 'dev', name_ar: 'التطوير', name_en: 'Dev', weight: 2, pct: 0, auto: true },
  ];
  const put = await root.put('/tracker/project-phases', { phases });
  assert.equal(put.status, 200);
  assert.equal(put.data.phases.length, 2);
  assert.equal(put.data.total_weight, 4);
  // invalid payloads are rejected
  assert.equal((await root.put('/tracker/project-phases', { phases: [{ key: 'a', name_ar: 'x', name_en: '', weight: -1, pct: 0, auto: false }] })).status, 400);
  assert.equal((await root.put('/tracker/project-phases', { phases: [] })).status, 400);
});

test('summary includes `project` only with prj_view', { skip }, async () => {
  const root = await as('root');
  const rs = await root.get('/tracker/summary');
  assert.equal(rs.status, 200);
  assert.equal(rs.data.can.prj_view, true);
  assert.equal(rs.data.can.erp_view, true);
  assert.ok(rs.data.project && typeof rs.data.project.pct === 'number');

  const obs = await as('obsu');
  const os = await obs.get('/tracker/summary');
  assert.equal(os.status, 200);
  assert.equal(os.data.can.prj_view, false);
  assert.equal(os.data.can.erp_view, true);          // every role keeps the system wheel
  assert.equal(os.data.project, undefined);          // project data withheld server-side
});

test('F3: without erp_view the system-wheel figures are withheld, structure kept', { skip }, async () => {
  // revoke erp_view from obsu via a per-user override
  await pool.query(`INSERT INTO user_permissions(user_id, permission, granted) VALUES ($1,'erp_view',false)
    ON CONFLICT (user_id, permission) DO UPDATE SET granted=false`, [ids.obsu]);
  try {
    const obs = await as('obsu');
    const s = (await obs.get('/tracker/summary')).data;
    assert.equal(s.can.erp_view, false);
    assert.equal(s.total.pct, null);                 // overall progress withheld
    assert.equal(s.total.fnPct, null);
    assert.ok(Array.isArray(s.total.tests));         // non-wheel test counts kept
    assert.ok(s.departments.length > 0);
    for (const d of s.departments) {
      assert.equal(d.pct, null);                     // per-department progress withheld
      assert.equal(d.fnPct, null);
      assert.ok(d.id && (d.name_ar || d.name_en));   // structural fields kept for the sidebar
    }
  } finally {
    await pool.query(`DELETE FROM user_permissions WHERE user_id=$1 AND permission='erp_view'`, [ids.obsu]);
  }
});

// ---------------------------------------------------------------------------
// HTTP: the project-phases data-entry screen (/phases) — prj_view to read, prj_edit to enter sub-item progress
// ---------------------------------------------------------------------------
const struct = () => ({ phases: [
  { key: 'a', name_ar: 'أ', name_en: '', icon: '', auto: false, items: [
    { key: 'i1', name_ar: 'x', name_en: '', weight: 1, pct: 0 },
    { key: 'i2', name_ar: 'y', name_en: '', weight: 1, pct: 0 }] },
  { key: 'dev', name_ar: 'ت', name_en: '', icon: '', auto: true, weight: 1, pct: 0 },
] });

test('GET /tracker/phases requires prj_view and reports the edit flag', { skip }, async () => {
  const root = await as('root');
  assert.equal((await root.put('/tracker/project-phases', struct())).status, 200);
  const g = await root.get('/tracker/phases');
  assert.equal(g.status, 200);
  assert.deepEqual(g.data.can, { view: true, edit: true });
  assert.ok(g.data.phases.find(p => p.key === 'a').items.length === 2);
  // obsu has neither prj_view nor prj_edit
  const obs = await as('obsu');
  assert.equal((await obs.get('/tracker/phases')).status, 403);
  assert.equal((await obs.put('/tracker/phases/progress', { progress: {} })).status, 403);
});

test('PUT /tracker/phases/progress sets sub-item pct only (prj_edit), recomputes, keeps structure', { skip }, async () => {
  const root = await as('root');
  assert.equal((await root.put('/tracker/project-phases', struct())).status, 200);
  const r = await root.put('/tracker/phases/progress', { progress: { a: { items: { i1: 100 } } } });
  assert.equal(r.status, 200);
  const a = r.data.phases.find(p => p.key === 'a');
  assert.equal(a.items.find(x => x.key === 'i1').pct, 100);
  assert.equal(a.items.find(x => x.key === 'i2').pct, 0);
  assert.equal(a.effective_pct, 50);                       // (1·100 + 1·0)/2
  assert.equal(a.items.find(x => x.key === 'i1').name_ar, 'x');   // names/weights untouched
  assert.equal(a.weight, 2);
  // out-of-range pct is refused
  assert.equal((await root.put('/tracker/phases/progress', { progress: { a: { items: { i1: 150 } } } })).status, 400);
});

test('prj_view without prj_edit may read /phases but not write progress', { skip }, async () => {
  await pool.query(`INSERT INTO user_permissions(user_id,permission,granted) VALUES ($1,'prj_view',true)
    ON CONFLICT (user_id,permission) DO UPDATE SET granted=true`, [ids.obsu]);
  try {
    const obs = await as('obsu');
    const g = await obs.get('/tracker/phases');
    assert.equal(g.status, 200);
    assert.deepEqual(g.data.can, { view: true, edit: false });
    assert.equal((await obs.put('/tracker/phases/progress', { progress: {} })).status, 403);
  } finally {
    await pool.query(`DELETE FROM user_permissions WHERE user_id=$1 AND permission='prj_view'`, [ids.obsu]);
  }
});
