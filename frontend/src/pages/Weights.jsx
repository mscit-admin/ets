import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';
import { pc } from '../lib/format.js';
import { Alert, Card, ErrorBox, Field, Loading, PageHeader, toast, useLoad } from '../components/ui.jsx';
import { ExportButton } from '../components/ExportButton.jsx';
import { useLiveUpdates } from '../lib/live.js';

export default function Weights() {
  const { t, nm, errText } = useI18n();
  const { can, user } = useAuth();
  const { data, error, loading, reload, refresh } = useLoad(o => api.get('/tracker/weights', o), []);
  const [w, setW] = useState({});
  const [s, setS] = useState(null);
  const [pw, setPw] = useState({});            // project phase key → total weight (string/number)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  useLiveUpdates(refresh);

  // New data from the server (first load, save, or a live update by another user): a field the user has changed
  // and not saved yet keeps the typed value; every other field takes the server's value.
  const server = useRef(null);
  useEffect(() => {
    if (!data) return;
    const prev = server.current;
    const nextW = Object.fromEntries(data.applications.map(a => [a.id, a.weight]));
    const nextPw = Object.fromEntries((data.project_phases?.phases || []).map(p => [p.key, p.weight]));
    setW(cur => (prev ? Object.fromEntries(Object.entries(nextW).map(([id, v]) =>
      [id, id in cur && String(cur[id]) !== String(prev.w[id]) ? cur[id] : v])) : nextW));
    setPw(cur => (prev ? Object.fromEntries(Object.entries(nextPw).map(([k, v]) =>
      [k, k in cur && String(cur[k]) !== String(prev.pw?.[k]) ? cur[k] : v])) : nextPw));
    setS(cur => (prev && cur ? Object.fromEntries(Object.entries(data.settings).map(([k, v]) =>
      [k, cur[k] !== prev.s[k] ? cur[k] : v])) : data.settings));
    server.current = { w: nextW, s: data.settings, pw: nextPw };
  }, [data]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const editable = can('wgt');
  const global = editable && user.fullScope;
  const auto = s?.weight_mode === 'auto';
  const total = data.applications.reduce((acc, a) => acc + (auto ? a.fnWeight : +w[a.id] || 0), 0);
  // project phase weights: shown only to a full-scope `wgt` user (the server includes project_phases only then)
  const phaseList = data.project_phases?.phases || [];
  const showPhaseWeights = global && !!data.project_phases;
  const pwSum = phaseList.reduce((acc, p) => acc + (+pw[p.key] || 0), 0);

  const save = async () => {
    setBusy(true); setErr(null);
    const changed = Object.fromEntries(data.applications.filter(a => +w[a.id] !== a.weight).map(a => [a.id, +w[a.id]]));
    const body = { weights: changed };
    if (global) Object.assign(body, s);
    const pwChanged = showPhaseWeights
      ? Object.fromEntries(phaseList.filter(p => +pw[p.key] !== p.weight).map(p => [p.key, +pw[p.key]])) : {};
    try {
      await api.put('/tracker/weights', body);
      if (Object.keys(pwChanged).length) await api.put('/tracker/phases/weights', { weights: pwChanged });
      toast(t('saved')); reload();
    } catch (e) { setErr(e); }
    setBusy(false);
  };
  const reset = async () => {
    if (!window.confirm(t('are_you_sure'))) return;
    try { await api.post('/tracker/weights/reset'); toast(t('saved')); reload(); } catch (e) { toast(errText(e), 'red'); }
  };

  return (
    <div>
      <PageHeader title={t('weights_title')} icon="scale" help="hb_weights_head">
        <span data-help="hb_weights_export" data-help-title="export_xlsx"><ExportButton report="weights" /></span>
        {global && <button className="btn btn-default btn-sm" onClick={reset} data-help="hb_weights_reset" data-help-title="reset_defaults">{t('reset_defaults')}</button>}
        {editable && <button className="btn btn-primary btn-sm" onClick={save} disabled={busy} data-help="hb_weights_save" data-help-title="save">{busy ? t('saving') : t('save')}</button>}
      </PageHeader>
      {err && <Alert>{errText(err)}</Alert>}
      {s && (
        <Card title={t('sec_calc')} help="hb_weights_calc">
          <div className="form-grid">
            <Field label={t('weight_mode')}>
              <select className="input" value={s.weight_mode} disabled={!global} onChange={e => setS({ ...s, weight_mode: e.target.value })}>
                <option value="fixed">{t('weight_mode_fixed')}</option>
                <option value="auto">{t('weight_mode_auto')}</option>
              </select>
            </Field>
            <Field label={`${t('notif_share')} (${Math.round(s.notif_share * 100)}%)`}>
              <input type="range" min={0} max={50} step={5} value={Math.round(s.notif_share * 100)} disabled={!global}
                onChange={e => setS({ ...s, notif_share: +e.target.value / 100 })} />
            </Field>
            <Field label={`${t('reports_share')} (${Math.round(s.reports_share * 100)}%)`}>
              <input type="range" min={0} max={50} step={5} value={Math.round(s.reports_share * 100)} disabled={!global}
                onChange={e => setS({ ...s, reports_share: +e.target.value / 100 })} />
            </Field>
          </div>
        </Card>
      )}
      {data.departments.map(d => {
        const apps = data.applications.filter(a => a.department_id === d.id);
        const dw = apps.reduce((acc, a) => acc + (auto ? a.fnWeight : +w[a.id] || 0), 0);
        return (
          <Card key={d.id} title={nm(d)} help="hb_weights_table" actions={<span className="muted small">{t('weight')} <b className="num">{pc(dw)}</b> · <b className="num">{pc(total ? (dw / total) * 100 : 0)}%</b></span>}>
            <div className="table-wrap">
            <table className="table wgt-table">
              <thead><tr><th>{t('application')}</th><th className="num-col">{t('default_weight')}</th><th className="num-col">{t('fn_weight_sum')}</th><th className="num-col">{t('weight')}</th><th className="num-col">{t('share')}</th></tr></thead>
              <tbody>
                {apps.map(a => {
                  const val = auto ? a.fnWeight : +w[a.id] || 0;
                  return (
                    <tr key={a.id}>
                      <td>{nm(a)}</td>
                      <td className="num-col num muted">{pc(a.default_weight)}</td>
                      <td className="num-col num muted">{pc(a.fnWeight)}</td>
                      <td className="num-col">
                        <input className="input input-sm num-input" type="number" min={0} max={1000} step={0.5} value={w[a.id] ?? ''}
                          disabled={!editable || auto} aria-label={t('weight')} onChange={e => setW({ ...w, [a.id]: e.target.value })} />
                      </td>
                      <td className="num-col num">{pc(total ? (val / total) * 100 : 0)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </Card>
        );
      })}
      {showPhaseWeights && (
        <Card title={t('pp_phase_weights_title')}
          actions={<span className="muted small">{t('pp_total_weight')} <b className="num">{pc(pwSum)}</b></span>}>
          <Alert kind="blue">{t('pp_phase_weights_hint')}</Alert>
          <div className="table-wrap">
          <table className="table wgt-table">
            <thead><tr>
              <th>{t('pp_phase_col')}</th>
              <th className="num-col">{t('pp_weight_total_col')}</th>
              <th className="num-col">{t('pp_items_col')}</th>
              <th className="num-col">{t('pp_item_each_col')}</th>
              <th className="num-col">{t('pp_pct')}</th>
              <th className="num-col">{t('pp_contribution')}</th>
            </tr></thead>
            <tbody>
              {phaseList.map(p => {
                const count = p.auto ? 0 : (p.items?.length || 0);
                const wv = +pw[p.key] || 0;
                const each = count ? wv / count : 0;
                const contribution = pwSum > 0 ? wv * (+p.effective_pct || 0) / pwSum : 0;
                return (
                  <tr key={p.key}>
                    <td><b>{nm(p)}</b>{p.auto && <span className="muted small"> · {t('pp_auto_chip')}</span>}</td>
                    <td className="num-col">
                      <input className="input input-sm num-input" type="number" min={0} max={100000} step={1}
                        value={pw[p.key] ?? ''} disabled={!editable} aria-label={t('pp_weight_total_col')}
                        onChange={e => setPw({ ...pw, [p.key]: e.target.value })} />
                    </td>
                    <td className="num-col num muted">{p.auto ? '—' : count}</td>
                    <td className="num-col num muted">{count ? pc(each) : '—'}</td>
                    <td className="num-col num">{pc(+p.effective_pct || 0)}%</td>
                    <td className="num-col num">{pc(contribution)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <p className="muted small">{t('pp_phase_weights_sum_note', { sum: pc(pwSum) })}</p>
        </Card>
      )}
    </div>
  );
}
