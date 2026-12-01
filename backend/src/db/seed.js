// Idempotent seeding: roles, default settings, the tracker catalog, report rows
// and the schedule row. Existing progress data is never overwritten — catalog
// rows are inserted only when missing and descriptive fields are refreshed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, tx } from './pool.js';
import { NOTIFY_DEFAULTS } from '../services/notify-catalog.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const ROLES = [
  { id: 'admin', name_ar: 'مسؤول النظام', name_en: 'System Administrator', full_scope: true,
    description_ar: 'كل الشاشات والصلاحيات، وإدارة المستخدمين والسجلات',
    description_en: 'All screens and permissions, user and log administration',
    permissions: ['pct', 'wgt', 'tst', 'tog', 'ren', 'mov', 'sch', 'rep', 'exp', 'imp', 'usr', 'log', 'cfg', 'str', 'msg', 'erp_view', 'prj_view', 'prj_edit'] },
  { id: 'mgr', name_ar: 'مسؤول إدارة', name_en: 'Department Manager', full_scope: false,
    description_ar: 'كل تطبيقات إدارته: النسب والأوزان والاختبار والسجل',
    description_en: 'All applications of the department: progress, weights, testing, logs',
    permissions: ['pct', 'wgt', 'tst', 'tog', 'ren', 'mov', 'sch', 'rep', 'exp', 'log', 'erp_view'] },
  { id: 'ed', name_ar: 'محرّر تطبيق', name_en: 'Application Editor', full_scope: false,
    description_ar: 'نسب الإنجاز وحالة الاختبار داخل تطبيقاته، دون الأوزان',
    description_en: 'Progress and test status inside assigned applications, no weights',
    permissions: ['pct', 'tst', 'rep', 'erp_view'] },
  { id: 'qa', name_ar: 'مختبِر', name_en: 'Tester', full_scope: false,
    description_ar: 'حالة الاختبار والملاحظات فقط — لا يغيّر نسبة ولا وزناً',
    description_en: 'Test status and notes only — cannot change progress or weights',
    permissions: ['tst', 'erp_view'] },
  { id: 'pm', name_ar: 'مدير المشروع', name_en: 'Project Manager', full_scope: true,
    description_ar: 'كل الإدارات: متابعة وتعديل واستيراد، والاعتماد النهائي لنتائج الإدارات',
    description_en: 'All departments: tracking, editing, imports, and final approval of department results',
    permissions: ['pct', 'wgt', 'tst', 'tog', 'ren', 'mov', 'sch', 'rep', 'exp', 'imp', 'log', 'apv_final', 'str', 'erp_view', 'prj_view', 'prj_edit'] },
  { id: 'tm', name_ar: 'المدير الفني للمشروع', name_en: 'Technical Project Manager', full_scope: true,
    description_ar: 'كل الإدارات: متابعة وتعديل واستيراد، والاعتماد النهائي لنتائج الإدارات',
    description_en: 'All departments: tracking, editing, imports, and final approval of department results',
    permissions: ['pct', 'wgt', 'tst', 'tog', 'ren', 'mov', 'sch', 'rep', 'exp', 'imp', 'log', 'apv_final', 'str', 'erp_view', 'prj_view', 'prj_edit'] },
  { id: 'lead', name_ar: 'رئيس فريق إدارة', name_en: 'Department Team Lead', full_scope: false,
    description_ar: 'إدارته فقط: التعديل والاستيراد واعتماد نتائج فريقه (الاعتماد الأول)',
    description_en: "Own department: editing, imports and first approval of the team's results",
    permissions: ['pct', 'tst', 'tog', 'ren', 'mov', 'rep', 'exp', 'imp', 'log', 'apv_dept', 'erp_view'] },
  { id: 'member', name_ar: 'عضو فريق', name_en: 'Team Member', full_scope: false,
    description_ar: 'إدارته فقط: تحديث الإنجاز والاختبار والتقارير، واقتراح إضافة/إزالة/تضمين الوظائف، ورفع ملفات النتائج — كلها باعتماد رئيس الفريق',
    description_en: 'Own department: progress, testing, reports, proposing to add / remove / include functions, and uploading result files — all approved by the team lead',
    permissions: ['pct', 'tst', 'tog', 'ren', 'rep', 'imp', 'erp_view'] },
  { id: 'obs', name_ar: 'مطّلع', name_en: 'Observer', full_scope: false,
    description_ar: 'قراءة فقط داخل نطاقه', description_en: 'Read-only within scope',
    permissions: ['erp_view'] },
];

export const DEFAULT_SETTINGS = {
  'mfa.mode': 'optional',              // off | optional | required
  'mfa.issuer': 'ETS',
  'calc.weight_mode': 'fixed',         // fixed | auto
  'calc.notif_share': 0.10,            // share of notification status inside a function's %
  'calc.reports_share': 0.15,          // share of the reports track inside an application's %
  'security.password_min_length': 10,
  'logs.retention_days': 365,          // auth/error/system logs
  'logs.audit_retention_days': 365,    // change history (audit_log), at least 365
  'logs.access_retention_days': 90,    // HTTP access log
  'app.org_name_ar': 'مركز متابعة إنجاز ERP',
  'app.org_name_en': 'ERP Implementation Tracking Center',
  'app.copyright_ar': '© جميع الحقوق محفوظة',   // footer line (Settings → General); empty hides the footer
  'app.copyright_en': '© All rights reserved',
  'app.default_language': 'ar',
  'approval.edits_need_lead': true,    // data-entry edits wait for the department team lead
  // project phases (manual weighted model, services/project-phases.js): the delivery phases of the project. A phase is
  // broken into sub-items (each with its own weight and completion %); the phase weight is the SUM of its items'
  // weights and its completion is their weighted average. One phase (`dev`) is `auto`, taking its completion LIVE from
  // the system functions completion (total.pct). Shown on the dashboard's project chart; the structure is edited at
  // Settings → «مراحل المشروع» and the per-item completion at the /phases screen. Fresh installs start at 0%.
  'project.phases': [
    { key: 'analysis', name_ar: 'التحليل والتصميم', name_en: 'Analysis & design', icon: 'planning', weight: 6, pct: 0, auto: false, items: [
      { key: 'kickoff', name_ar: 'اجتماع إطلاق المشروع', name_en: 'Project kick-off', weight: 1, pct: 0 },
      { key: 'teams', name_ar: 'تعيين نقطة الاتصال وفرق المشروع', name_en: 'Focal point & teams', weight: 1, pct: 0 },
      { key: 'scope', name_ar: 'تأكيد النطاق والأهداف ومعايير النجاح', name_en: 'Scope & success criteria', weight: 1, pct: 0 },
      { key: 'review', name_ar: 'مراجعة الإجراءات وتدفّق البيانات والتقارير', name_en: 'Processes & data flow review', weight: 1, pct: 0 },
      { key: 'gaps', name_ar: 'تحديد الفجوات والتحسينات', name_en: 'Gaps & improvements', weight: 1, pct: 0 },
      { key: 'workflow', name_ar: 'إعداد وثيقة سير العمل واعتمادها', name_en: 'Workflow document & approval', weight: 1, pct: 0 }] },
    { key: 'infra', name_ar: 'التنصيب المبدئي للنظام', name_en: 'Initial system implementation', icon: 'server', weight: 4, pct: 0, auto: false, items: [
      { key: 'host', name_ar: 'تجهيز بيئة الاستضافة', name_en: 'Hosting environment', weight: 1, pct: 0 },
      { key: 'sql', name_ar: 'تنصيب وتهيئة قاعدة البيانات', name_en: 'Database install & setup', weight: 1, pct: 0 },
      { key: 'install', name_ar: 'تنصيب تطبيق النظام', name_en: 'ERP application install', weight: 1, pct: 0 },
      { key: 'readiness', name_ar: 'التحقق من الجاهزية التقنية', name_en: 'Technical readiness', weight: 1, pct: 0 }] },
    { key: 'dev', name_ar: 'إعداد النظام والتطوير', name_en: 'System setup & development', icon: 'code', weight: 6, pct: 0, auto: true },
    { key: 'pilot', name_ar: 'التشغيل التجريبي واعتماد مستندات الاستلام', name_en: 'Pilot & acceptance docs', icon: 'clipboard', weight: 3, pct: 0, auto: false, items: [
      { key: 'txn', name_ar: 'تنفيذ المعاملات التجريبية', name_en: 'Run pilot transactions', weight: 1, pct: 0 },
      { key: 'e2e', name_ar: 'التحقق من دورات العمل كاملةً', name_en: 'End-to-end workflow check', weight: 1, pct: 0 },
      { key: 'issues', name_ar: 'معالجة مشكلات التشغيل التجريبي', name_en: 'Resolve pilot issues', weight: 1, pct: 0 }] },
    { key: 'training', name_ar: 'التدريب', name_en: 'Training', icon: 'users', weight: 3, pct: 0, auto: false, items: [
      { key: 'material', name_ar: 'إعداد المواد وتجهيز بيئة التدريب', name_en: 'Materials & training env.', weight: 1, pct: 0 },
      { key: 'sessions', name_ar: 'تدريب المستخدمين حسب الأدوار', name_en: 'Role-based user training', weight: 1, pct: 0 },
      { key: 'assess', name_ar: 'تقييم الأداء وإصدار تقرير الإتمام', name_en: 'Assessment & completion report', weight: 1, pct: 0 }] },
    { key: 'golive', name_ar: 'التشغيل الفعلي', name_en: 'Go-live', icon: 'rocket', weight: 3, pct: 0, auto: false, items: [
      { key: 'cutprep', name_ar: 'الجاهزية النهائية والتحقق من البيانات', name_en: 'Final readiness & data check', weight: 1, pct: 0 },
      { key: 'cutover', name_ar: 'تنفيذ الانتقال وتفعيل الإنتاج', name_en: 'Cutover & production go-live', weight: 1, pct: 0 },
      { key: 'closure', name_ar: 'المراجعة النهائية وتسليم المعرفة والإقفال', name_en: 'Review, handover & closure', weight: 1, pct: 0 }] },
  ],
  'app.logo_height': 28,               // logo height in the top bar (px)
  'app.login_logo_height': 64,         // logo height on the login screen (px)
  // maintenance mode (1.12.31): admin-only, toggled via /api/maintenance (NOT the generic settings editor), so these
  // keys are intentionally absent from SETTING_RULES. See services/maintenance.js / routes/maintenance.js.
  'maintenance.enabled': false,        // while true only administrators may sign in; non-admin API requests are refused
  'maintenance.message': '',           // '' → clients use their own localised default (login banner / alert)
  'maintenance.since': null,           // when it was last turned on (ISO timestamptz), or null
  'maintenance.by': null,              // the username of the administrator who turned it on, or null
  // notifications (1.9.0): thresholds, schedule, rate cap, retention, policy matrix — services/notify-catalog.js
  ...NOTIFY_DEFAULTS,
};

export async function seed({ log = console.log } = {}) {
  const cat = JSON.parse(fs.readFileSync(path.join(here, 'seed/catalog.json'), 'utf8'));
  await tx(async c => {
    for (const r of ROLES) {
      await c.query(`INSERT INTO roles(id,name_ar,name_en,description_ar,description_en,full_scope,permissions)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar, name_en=EXCLUDED.name_en,
          description_ar=EXCLUDED.description_ar, description_en=EXCLUDED.description_en,
          full_scope=EXCLUDED.full_scope, permissions=EXCLUDED.permissions`,
        [r.id, r.name_ar, r.name_en, r.description_ar, r.description_en, r.full_scope, r.permissions]);
    }
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      await c.query('INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [k, JSON.stringify(v)]);
    }
    for (const d of cat.departments) {
      await c.query(`INSERT INTO departments(id,name_ar,name_en,short_ar,short_en,color,emblem,is_base,sort)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar, name_en=EXCLUDED.name_en,
          short_ar=EXCLUDED.short_ar, short_en=EXCLUDED.short_en, emblem=EXCLUDED.emblem,
          is_base=EXCLUDED.is_base, sort=EXCLUDED.sort`,
        [d.id, d.name_ar, d.name_en, d.short_ar, d.short_en, d.color, d.emblem, d.is_base, d.sort]);
    }
    // ERP wheel defaults (migration 038): reproduce the previously hardcoded wheel for the seeded departments, only
    // while a department has not been customised from the structure screen yet (wheel_order IS NULL), so user edits
    // to the wheel appearance are never overwritten on a redeploy.
    const WHEEL_DEFAULTS = [
      ['hr', 'people', 'الموارد البشرية', 'Human Resources', 1],
      ['com', 'megaphone', 'المبيعات والتسويق', 'Sales & Marketing', 2],
      ['fin', 'coins', 'المالية والمحاسبة', 'Finance & Accounting', 3],
      ['inf', 'server', 'البنية التحتية', 'Infrastructure', 4],
    ];
    for (const [id, icon, lar, len, ord] of WHEEL_DEFAULTS) {
      await c.query(`UPDATE departments SET wheel_icon=$2, wheel_label_ar=$3, wheel_label_en=$4, wheel_order=$5
        WHERE id=$1 AND wheel_order IS NULL`, [id, icon, lar, len, ord]);
    }
    for (const a of cat.applications) {
      // department_id is set ONLY on the first INSERT (initial catalog placement); it is intentionally LEFT OUT of the
      // ON CONFLICT update because an application may have been moved to another department (1.12.16, application_moves)
      // and a move OWNS department_id thereafter — re-asserting EXCLUDED.department_id on each deploy would revert the
      // move. This mirrors the functions/function_moves guard below, and how user-owned `weight` is also not refreshed.
      await c.query(`INSERT INTO applications(id,department_id,name_ar,name_en,sub_ar,icon,default_weight,weight,
          note_ar,addendum,scope_cut,extra_module,sort)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar,
          name_en=EXCLUDED.name_en, sub_ar=EXCLUDED.sub_ar, icon=EXCLUDED.icon,
          default_weight=EXCLUDED.default_weight, note_ar=EXCLUDED.note_ar, addendum=EXCLUDED.addendum,
          scope_cut=EXCLUDED.scope_cut, extra_module=EXCLUDED.extra_module, sort=EXCLUDED.sort`,
        [a.id, a.department_id, a.name_ar, a.name_en, a.sub_ar, a.icon, a.weight, a.note_ar,
          a.addendum, a.scope_cut, a.extra_module, a.sort]);
    }
    let added = 0, movedOut = 0;
    for (const f of cat.functions) {
      // A catalog item moved to another application (1.10.0, migration 019) keeps its id there under a new code: its
      // (application, code) of origin is in function_moves and is never re-created here.
      const r = await c.query(`INSERT INTO functions(app_id,code,source,name_ar,reference,vendor_status,enabled,sort)
        SELECT $1,$2,$3,$4,$5,$6,$7,$8
        WHERE NOT EXISTS (SELECT 1 FROM function_moves m WHERE m.from_app_id=$1 AND m.from_code=$2)
        ON CONFLICT (app_id,code) DO UPDATE SET name_ar=EXCLUDED.name_ar, reference=EXCLUDED.reference,
          vendor_status=EXCLUDED.vendor_status, source=EXCLUDED.source, sort=EXCLUDED.sort
        RETURNING (xmax = 0) AS inserted`,
        [f.app_id, f.code, f.source, f.name_ar, f.reference, f.vendor_status, f.enabled, f.sort]);
      if (!r.rows.length) movedOut++;
      else if (r.rows[0].inserted) added++;
    }
    await c.query(`INSERT INTO app_reports(app_id)
      SELECT a.id FROM applications a JOIN departments d ON d.id=a.department_id
      WHERE NOT d.is_base ON CONFLICT DO NOTHING`);
    await c.query('INSERT INTO schedule(id) VALUES (1) ON CONFLICT DO NOTHING');
    await c.query(`INSERT INTO system_log(event,message,detail) VALUES ('seed','catalog seeded',$1)`,
      [JSON.stringify({ departments: cat.departments.length, applications: cat.applications.length,
        functions: cat.functions.length, newFunctions: added, movedOut })]);
    log(`seeded: ${cat.departments.length} departments, ${cat.applications.length} applications, ` +
      `${cat.functions.length} functions (${added} new)`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  seed().then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
}
