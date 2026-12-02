// Daily whole-project progress snapshots (table progress_snapshots), taken hourly by the API.
// They give the progress trend, the current pace and the forecast close date on the project status page.
import { query } from '../db/pool.js';
import { allSettings } from './settings.js';
import { summarize, itemCounts, CALC_FUNCTIONS_SQL } from './calc.js';
import { projectProgress } from './project-phases.js';

export async function takeSnapshot() {
  const [d, a, f, rep, settings] = await Promise.all([
    query('SELECT * FROM departments WHERE archived_at IS NULL ORDER BY sort'),
    query('SELECT * FROM applications WHERE archived_at IS NULL ORDER BY sort'),
    query(CALC_FUNCTIONS_SQL),
    query('SELECT * FROM app_reports'),
    allSettings(),
  ]);
  const calc = summarize({ departments: d.rows, applications: a.rows, functions: f.rows, reports: rep.rows, settings });
  const n = itemCounts(f.rows);        // functions / done: function items (1.8.0); notes: every counted item
  const r2 = v => Math.round(v * 100) / 100;
  // Project-phases roll-up for the same row (1.12.81): overall % and each phase's effective %, so the status page
  // can draw the phases' trend/pace/forecast. Phases are a global model (not department-scoped); empty {} when unset.
  const roll = projectProgress(settings['project.phases'] || [], calc.total.pct);
  const phases = roll.phases.length
    ? { pct: r2(roll.pct), ph: Object.fromEntries(roll.phases.map(p => [p.key, r2(p.effective_pct)])) }
    : {};
  await query(`INSERT INTO progress_snapshots(day, total_pct, fn_pct, functions, done, tested_ok, notes, departments, phases)
      VALUES (current_date, $1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (day) DO UPDATE SET total_pct=EXCLUDED.total_pct, fn_pct=EXCLUDED.fn_pct, functions=EXCLUDED.functions,
        done=EXCLUDED.done, tested_ok=EXCLUDED.tested_ok, notes=EXCLUDED.notes, departments=EXCLUDED.departments,
        phases=EXCLUDED.phases, taken_at=now()`,
    [r2(calc.total.pct), r2(calc.total.fnPct), n.functions, n.done,
      calc.total.tests[2], n.notes,
      JSON.stringify(Object.fromEntries(calc.departments.map(x => [x.id, r2(x.pct)]))),
      JSON.stringify(phases)]);
}

// Snapshots of the last `days` days, oldest first.
export async function recentSnapshots(days = 400) {
  return (await query(`SELECT to_char(day,'YYYY-MM-DD') AS day, total_pct::float AS pct, departments, phases
    FROM progress_snapshots WHERE day > current_date - $1::int ORDER BY day`, [days])).rows;
}
