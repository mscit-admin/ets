import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/index.jsx';
import { api } from '../lib/api.js';
import { pc, pctTone } from '../lib/format.js';
import { Alert, Card, ErrorBox, Field, Loading, Modal, toast, useLoad } from './ui.jsx';
import { Icon } from './Icon.jsx';
import { FormulaNote } from './FormulaNote.jsx';
import { useLiveUpdates } from '../lib/live.js';

// The icons an administrator may pick for a phase (from the app's icon set — see lib/iconPaths.js), software /
// infrastructure / delivery first, then general project icons.
const PHASE_ICONS = [
  // software & infrastructure
  'code', 'terminal', 'database', 'server', 'cloud', 'cloud_up', 'network', 'cpu', 'settings', 'wrench', 'git_branch',
  'bug', 'deploy', 'rocket', 'refresh', 'shield', 'shield_check', 'lock', 'key', 'plug', 'link', 'layers', 'monitor',
  'mobile', 'wifi', 'factory', 'sliders',
  // analysis, delivery & general
  'planning', 'search', 'edit', 'chart', 'report', 'clipboard', 'target', 'briefcase', 'book', 'users', 'megaphone',
  'crm', 'item_function', 'item_report', 'flag', 'check', 'pulse', 'curve', 'scale', 'note', 'filter', 'folder',
  'clock', 'home', 'circle'];

// A compact icon picker: a button showing the current icon that opens a small grid to choose from. The grid is
// rendered in a portal with fixed positioning (anchored to the button, flipping up near the bottom) so it is never
// clipped by a dialog's overflow — the same approach as the row-actions menu.
function IconPicker({ value, onChange, label }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);
  const place = () => {
    const b = btnRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const rtl = getComputedStyle(b).direction === 'rtl';
    const estH = 330;                                   // ~9 rows of the 6-wide grid
    const up = r.bottom + estH > window.innerHeight && r.top > estH;
    setPos({
      top: up ? undefined : Math.round(r.bottom + 4),
      bottom: up ? Math.round(window.innerHeight - r.top + 4) : undefined,
      left: rtl ? undefined : Math.round(r.left),
      right: rtl ? Math.round(window.innerWidth - r.right) : undefined,
    });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = e => { if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return; setOpen(false); };
    const onLeave = () => setOpen(false);               // a scroll or resize would strand the fixed grid — close it
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onLeave);
    window.addEventListener('scroll', onLeave, true);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('resize', onLeave); window.removeEventListener('scroll', onLeave, true); };
  }, [open]);
  return (
    <span className="icon-picker">
      <button ref={btnRef} type="button" className="btn-icon" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={label}>
        <Icon name={value || 'circle'} size={18} />
      </button>
      {open && pos && createPortal(
        <div ref={popRef} className="icon-picker-pop" role="menu"
          style={{ position: 'fixed', top: pos.top, bottom: pos.bottom, left: pos.left, right: pos.right }}>
          {PHASE_ICONS.map(n => (
            <button type="button" key={n} role="menuitemradio" aria-checked={n === value} aria-label={n}
              className={'icon-opt' + (n === value ? ' on' : '')} onClick={() => { onChange(n); setOpen(false); }}>
              <Icon name={n} size={18} />
            </button>
          ))}
        </div>, document.body)}
    </span>
  );
}

const num = v => Math.max(0, +v || 0);

// A short unique slug for a new phase (the API needs a-z0-9_- keys).
const newPhaseKey = existing => {
  let i = existing.length + 1, k;
  do { k = 'phase' + i++; } while (existing.includes(k));
  return k;
};
const newItemKey = existing => {
  let i = existing.length + 1, k;
  do { k = 'item' + i++; } while (existing.includes(k));
  return k;
};

// effective weight / pct of one phase row (same maths as backend services/project-phases.js phaseEffective).
function phaseEff(p, systemPct) {
  if (p.auto) return { weight: num(p.weight), pct: +systemPct || 0 };
  const items = p.items || [];
  if (items.length) {
    const w = items.reduce((a, it) => a + num(it.weight), 0);
    const pct = w > 0 ? items.reduce((a, it) => a + num(it.weight) * num(it.pct), 0) / w : 0;
    return { weight: w, pct };
  }
  return { weight: num(p.weight), pct: num(p.pct) };   // legacy simple phase: direct weight + pct
}

// Live preview of the project roll-up as the user edits the structure.
function preview(rows, systemPct) {
  const eff = rows.map(p => phaseEff(p, systemPct));
  const totalW = eff.reduce((a, e) => a + e.weight, 0);
  const phases = rows.map((p, i) => ({
    ...p, eff: eff[i],
    contribution: totalW > 0 ? eff[i].weight * eff[i].pct / totalW : 0,
  }));
  return { totalW, pct: phases.reduce((a, p) => a + p.contribution, 0), phases };
}

// Dialog to add / edit a phase. Fields: Arabic & English name, icon, the auto link, and — only when auto — a weight.
// For a non-auto phase with sub-items the weight is derived (shown as a note), so there is no weight field here.
function PhaseDialog({ phase, onClose, onSave }) {
  const { t } = useI18n();
  const editing = !!phase;
  const hasItems = !!(phase?.items && phase.items.length);
  const [f, setF] = useState(() => ({
    name_ar: phase?.name_ar || '', name_en: phase?.name_en || '', icon: phase?.icon || 'circle',
    auto: !!phase?.auto, weight: phase?.weight != null ? String(phase.weight) : '8',
  }));
  const set = p => setF(x => ({ ...x, ...p }));
  const save = () => {
    onSave({ name_ar: f.name_ar.trim(), name_en: f.name_en.trim(), icon: f.icon || 'circle',
      auto: f.auto, weight: f.auto ? num(f.weight) : (phase?.weight != null ? num(phase.weight) : 0) });
  };
  return (
    <Modal title={editing ? t('pp_edit_phase_title') : t('pp_add_phase_title')} onClose={onClose}
      footer={<>
        <button className="btn btn-default" onClick={onClose}>{t('cancel')}</button>
        <button className="btn btn-primary" onClick={save} disabled={!f.name_ar.trim()}>{t('save')}</button>
      </>}>
      <Field label={t('pp_name_ar')}><input className="input" value={f.name_ar} onChange={e => set({ name_ar: e.target.value })} maxLength={200} /></Field>
      <Field label={t('pp_name_en')}><input className="input" value={f.name_en} onChange={e => set({ name_en: e.target.value })} maxLength={200} dir="ltr" /></Field>
      <Field label={t('pp_icon')}><IconPicker value={f.icon} onChange={v => set({ icon: v })} label={t('pp_icon')} /></Field>
      <Field label=""><label className="row gap" style={{ alignItems: 'center' }}>
        <input type="checkbox" checked={f.auto} disabled={hasItems} onChange={e => set({ auto: e.target.checked })} />
        <span>{t('pp_auto_link_field')}</span>
      </label></Field>
      {f.auto
        ? <Field label={t('pp_auto_weight')}><input className="input" type="number" min={0} max={100000} step={1} value={f.weight} onChange={e => set({ weight: e.target.value })} /></Field>
        : (hasItems && <p className="muted small">{t('pp_phase_derived_note')}</p>)}
    </Modal>
  );
}

// Dialog to add / edit a sub-item. Fields: Arabic & English name and the item weight. The item's completion % is
// entered on the data-entry screen, so it is never touched here (it is preserved on save).
function ItemDialog({ item, onClose, onSave }) {
  const { t } = useI18n();
  const editing = !!item;
  const [f, setF] = useState(() => ({
    name_ar: item?.name_ar || '', name_en: item?.name_en || '', weight: item?.weight != null ? String(item.weight) : '1',
  }));
  const set = p => setF(x => ({ ...x, ...p }));
  const save = () => onSave({ name_ar: f.name_ar.trim(), name_en: f.name_en.trim(), weight: num(f.weight) });
  return (
    <Modal title={editing ? t('pp_edit_item_title') : t('pp_add_item_title')} onClose={onClose}
      footer={<>
        <button className="btn btn-default" onClick={onClose}>{t('cancel')}</button>
        <button className="btn btn-primary" onClick={save} disabled={!f.name_ar.trim()}>{t('save')}</button>
      </>}>
      <Field label={t('pp_name_ar')}><input className="input" value={f.name_ar} onChange={e => set({ name_ar: e.target.value })} maxLength={200} /></Field>
      <Field label={t('pp_name_en')}><input className="input" value={f.name_en} onChange={e => set({ name_en: e.target.value })} maxLength={200} dir="ltr" /></Field>
      <Field label={t('pp_weight')}><input className="input" type="number" min={0} max={100000} step={1} value={f.weight} onChange={e => set({ weight: e.target.value })} /></Field>
      <p className="muted small">{t('pp_item_weight_note')}</p>
    </Modal>
  );
}

// The project-phases editor, rendered inside the Settings page as the «مراحل المشروع» tab. It edits the STRUCTURE —
// phases, sub-items, weights, names, icons and the auto link — as a tree mirroring «إدارة الهيكلة». Each sub-item's
// completion % is entered on the separate data-entry screen (/phases); it is shown read-only here and PRESERVED on
// save. Reading / writing is for cfg | apv_final (the API enforces it).
export function ProjectPhasesSection() {
  const { t, nm, errText } = useI18n();
  const { data, error, loading, reload, refresh } = useLoad(o => api.get('/tracker/project-phases', o), []);
  const [rows, setRows] = useState([]);
  const [systemPct, setSystemPct] = useState(0);
  const [open, setOpen] = useState(() => new Set());    // keys of the expanded phases
  const [dialog, setDialog] = useState(null);           // { type:'phase'|'item', pi?, phase?, item? }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useLiveUpdates(refresh);

  // Load the server's phases on first load and on a live update, but keep unsaved edits in place: only re-seed when
  // the table has not been touched since the last load (dirty flag), mirroring Weights.jsx. Weights become strings for
  // editing; each sub-item's pct is kept verbatim (it is the progress entered on the other screen).
  const dirty = useRef(false);
  useEffect(() => {
    if (!data) return;
    setSystemPct(data.system_pct);
    if (!dirty.current) {
      setRows(data.phases.map(p => ({
        key: p.key, name_ar: p.name_ar, name_en: p.name_en || '', icon: p.icon || 'circle', auto: !!p.auto,
        weight: String(p.weight), pct: String(p.pct),
        items: (p.items || []).map(it => ({ key: it.key, name_ar: it.name_ar, name_en: it.name_en || '', weight: String(it.weight), pct: it.pct })),
      })));
    }
  }, [data]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;

  const touch = () => { dirty.current = true; };
  const toggle = k => setOpen(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allOpen = rows.length > 0 && rows.every(r => open.has(r.key));
  const toggleAll = () => setOpen(allOpen ? new Set() : new Set(rows.map(r => r.key)));

  const addPhase = p => {
    touch();
    const key = newPhaseKey(rows.map(r => r.key));
    setRows(rs => rs.map(r => (p.auto ? { ...r, auto: false } : r)).concat({ ...p, key, pct: '0', items: [] }));
    setOpen(s => new Set([...s, key]));
  };
  const editPhase = (pi, p) => {
    touch();
    setRows(rs => rs.map((r, i) => {
      if (i === pi) return { ...r, ...p };
      return p.auto ? { ...r, auto: false } : r;         // at most one auto phase
    }));
  };
  const delPhase = pi => { touch(); setRows(rs => rs.filter((_, i) => i !== pi)); };

  const addItem = (pi, it) => {
    touch();
    setRows(rs => rs.map((r, i) => {
      if (i !== pi) return r;
      const key = newItemKey((r.items || []).map(x => x.key));
      return { ...r, auto: false, items: [...(r.items || []), { ...it, key, pct: 0 }] };
    }));
    setOpen(s => new Set([...s, rows[pi].key]));
  };
  const editItem = (pi, ii, it) => {
    touch();
    setRows(rs => rs.map((r, i) => (i === pi ? { ...r, items: r.items.map((x, j) => (j === ii ? { ...x, ...it } : x)) } : r)));
  };
  const delItem = (pi, ii) => { touch(); setRows(rs => rs.map((r, i) => (i === pi ? { ...r, items: r.items.filter((_, j) => j !== ii) } : r))); };

  const pv = preview(rows, systemPct);
  const nSub = rows.reduce((a, r) => a + (r.auto ? 0 : (r.items?.length || 0)), 0);
  // client-side validation: a non-empty Arabic name per phase & sub-item, non-negative weights, ≤1 auto, Σ weight > 0
  const nameBad = rows.some(r => !String(r.name_ar).trim());
  const itemNameBad = rows.some(r => (r.items || []).some(it => !String(it.name_ar).trim()));
  const weightBad = rows.some(r => (r.auto || !(r.items || []).length) ? !(num(r.weight) >= 0) : (r.items || []).some(it => !(num(it.weight) >= 0)));
  const autoBad = rows.filter(r => r.auto).length > 1;
  const sumZero = pv.totalW <= 0;
  const invalid = !rows.length || nameBad || itemNameBad || weightBad || autoBad || sumZero;
  const problem = nameBad ? 'pp_err_name_required' : itemNameBad ? 'pp_err_item_name_required'
    : weightBad ? 'pp_err_weight' : autoBad ? 'pp_err_one_auto' : sumZero ? 'pp_err_sum_zero' : null;

  const save = async () => {
    setBusy(true); setErr(null);
    const phases = rows.map(r => {
      const base = { key: r.key, name_ar: String(r.name_ar).trim(), name_en: String(r.name_en || '').trim(), icon: r.icon || '', auto: !!r.auto };
      if (r.auto) return { ...base, weight: num(r.weight), pct: 0, items: [] };
      const items = (r.items || []).map(it => ({ key: it.key, name_ar: String(it.name_ar).trim(), name_en: String(it.name_en || '').trim(), weight: num(it.weight), pct: num(it.pct) }));
      if (items.length) return { ...base, weight: items.reduce((a, it) => a + it.weight, 0), pct: 0, items };
      return { ...base, weight: num(r.weight), pct: num(r.pct), items: [] };   // legacy simple phase: keep direct weight + pct
    });
    try { await api.put('/tracker/project-phases', { phases }); toast(t('saved')); dirty.current = false; reload(); }
    catch (e) { setErr(e); }
    setBusy(false);
  };

  const close = () => setDialog(null);

  return (
    <div className="pp-section">
      <div className="mb"><span className="muted small">{t('pp_intro')}</span> <FormulaNote /></div>
      {err && <Alert>{errText(err)}</Alert>}
      {problem && <Alert kind="orange">{t(problem)}</Alert>}

      <Card title={t('pp_title')} actions={
        <div className="row gap wrap" style={{ alignItems: 'center' }}>
          <span className="muted small">{t('pp_total_weight')} <b className="num">{pc(pv.totalW)}</b> · {t('pp_overall')} <b className="num" style={{ color: pctTone(pv.pct).text }}>{pc(pv.pct)}%</b> · {t('pp_system_pct')} <b className="num">{pc(systemPct)}%</b> · {t('pp_phase_count')} <b className="num">{rows.length}</b> · {t('pp_subitem_count')} <b className="num">{nSub}</b></span>
          {rows.length > 0 && (
            <button className="btn btn-default btn-xs" onClick={toggleAll}>
              <Icon name="chevron" size={12} className={'str-chevron' + (allOpen ? ' open' : '')} /> {allOpen ? t('str_collapse_all') : t('str_expand_all')}
            </button>
          )}
          <button className="btn btn-default btn-sm" onClick={() => setDialog({ type: 'phase' })}><Icon name="plus" size={14} /> {t('pp_add_phase')}</button>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={busy || invalid}>{busy ? t('saving') : t('save')}</button>
        </div>}>
        <div className="str-tree">
          {rows.length === 0 && <p className="muted">{t('pp_empty')}</p>}
          {pv.phases.map((p, pi) => {
            const isOpen = open.has(p.key);
            const W = p.eff.weight, pct = p.eff.pct;
            const tone = pctTone(pct);
            const items = p.items || [];
            return (
              <div className="str-dept" key={p.key}>
                <div className="str-dept-head">
                  <button type="button" className="str-toggle" aria-expanded={isOpen} onClick={() => toggle(p.key)}>
                    <Icon name="chevron" size={14} className={'str-chevron' + (isOpen ? ' open' : '')} />
                    <span className="str-emblem" style={{ color: tone.stroke }}><Icon name={p.icon || 'circle'} size={20} /></span>
                    <span className="str-names">
                      <b>{nm(p)}
                        {p.auto && <span className="chip" style={{ background: 'var(--amber-bg)', color: 'var(--amber-text)' }}>{t('pp_auto_chip')}</span>}
                        <span className="chip">{t('pp_weight')} {pc(W)}{!p.auto && items.length ? ' = Σ' : ''}</span>
                        <span className="chip" style={{ background: tone.bg, color: tone.text }}>{pc(pct)}%</span>
                        <span className="chip" style={{ background: 'var(--green-bg)', color: 'var(--green-text)' }}>{t('pp_contribution')} {pc(p.contribution)}%</span>
                      </b>
                      <span className="muted small">{p.name_en}{p.name_en ? ' · ' : ''}{p.auto ? t('pp_auto_linked') : t('pp_item_count', { n: items.length })}</span>
                    </span>
                  </button>
                  <span className="str-actions">
                    {!p.auto && <button className="btn btn-default btn-xs" onClick={() => setDialog({ type: 'item', pi })}><Icon name="plus" size={13} /> {t('pp_add_item')}</button>}
                    <button className="btn-icon btn-xs" title={t('edit')} aria-label={t('edit')} onClick={() => setDialog({ type: 'phase', pi, phase: p })}><Icon name="edit" size={15} /></button>
                    <button className="btn-icon btn-xs" title={t('pp_delete_phase')} aria-label={t('pp_delete_phase')} onClick={() => delPhase(pi)}><Icon name="trash" size={15} /></button>
                  </span>
                </div>
                {isOpen && (p.auto
                  ? <p className="str-apps-empty muted small">{t('pp_auto_box', { sys: pc(systemPct), w: pc(W) })}</p>
                  : items.length
                    ? <ul className="str-apps">
                      {items.map((it, ii) => (
                        <li className="str-app" key={it.key}>
                          <span className="str-app-icon"><Icon name="item_function" size={16} /></span>
                          <span className="str-app-names">
                            <b>{nm(it)}</b>
                            <span className="muted small">{it.name_en}{it.name_en ? ' · ' : ''}{t('pp_weight')} {(+it.weight || 0).toString()} · {t('pp_item_pct_readonly')} <b style={{ color: pctTone(it.pct).text }}>{pc(it.pct)}%</b> <span className="muted">{t('pp_from_entry_screen')}</span></span>
                          </span>
                          <span className="str-actions">
                            <button className="btn-icon btn-xs" title={t('edit')} aria-label={t('edit')} onClick={() => setDialog({ type: 'item', pi, ii, item: it })}><Icon name="edit" size={14} /></button>
                            <button className="btn-icon btn-xs" title={t('pp_delete_item')} aria-label={t('pp_delete_item')} onClick={() => delItem(pi, ii)}><Icon name="trash" size={14} /></button>
                          </span>
                        </li>
                      ))}
                    </ul>
                    : <p className="str-apps-empty muted small">{t('pp_no_items')}</p>)}
              </div>
            );
          })}
        </div>
      </Card>

      {dialog?.type === 'phase' && <PhaseDialog phase={dialog.phase}
        onClose={close} onSave={p => { close(); dialog.phase ? editPhase(dialog.pi, p) : addPhase(p); }} />}
      {dialog?.type === 'item' && <ItemDialog item={dialog.item}
        onClose={close} onSave={it => { close(); dialog.item ? editItem(dialog.pi, dialog.ii, it) : addItem(dialog.pi, it); }} />}
    </div>
  );
}
