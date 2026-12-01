import { Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';
import { Icon } from './Icon.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import { useBranding } from '../lib/branding.jsx';
import { Loading, useLoad } from './ui.jsx';
import { NotificationBell } from './NotificationBell.jsx';
import { HelpBot } from './HelpBot.jsx';
import { usePresenceReporter } from '../lib/presence.js';
import { useLiveUpdates, useNotifStream } from '../lib/live.js';

function Navbar({ onMenu }) {
  const { t, lang, setLang, nm } = useI18n();
  const { user, me, logout } = useAuth();
  const { logo } = useBranding();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    const h = e => { if (menuRef.current && !menuRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const switchLang = async () => {
    const l = lang === 'ar' ? 'en' : 'ar';
    setLang(l);
    api.put('/auth/language', { language: l }).catch(() => {});
  };
  const initials = (user?.full_name || user?.username || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('');

  return (
    <header className="navbar" data-help="hb_topbar" data-help-title="hb_topbar_t">
      <div className="navbar-inner">
        <button className="btn-icon only-mobile" onClick={onMenu} aria-label="menu"><Icon name="menu" size={18} /></button>
        <NavLink to="/" className="brand">
          <img src={logo} alt="" className="brand-logo" />
          <span className="brand-name">{nm({ name_ar: me?.org_name_ar, name_en: me?.org_name_en }) || t('app_title')}</span>
        </NavLink>
        <form className="nav-search" data-help="hb_search" data-help-title="hb_search_t" onSubmit={e => { e.preventDefault(); if (q.trim().length >= 2) nav('/search?q=' + encodeURIComponent(q.trim())); }}>
          <Icon name="search" size={15} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('search_placeholder')} aria-label={t('search_placeholder')} />
        </form>
        <div className="nav-right">
          <span data-help="hb_notif" data-help-title="hb_notif_t"><NotificationBell /></span>
          <button className="btn btn-sm btn-ghost" onClick={switchLang} title={t('language')} data-help="hb_lang" data-help-title="hb_lang_t">
            <Icon name="globe" size={15} /> <span className="hide-mobile">{t('lang_switch')}</span>
          </button>
          <div className="dropdown" ref={menuRef} data-help="hb_account" data-help-title="hb_account_t">
            <button className="avatar" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open} title={user?.full_name}>
              {initials}
            </button>
            {open && (
              <div className="dropdown-menu" role="menu">
                <div className="dropdown-head">
                  <b>{user?.full_name}</b>
                  <span>{user?.username} · {nm(user, 'role_name')}</span>
                </div>
                <button role="menuitem" onClick={() => { setOpen(false); nav('/profile'); }}><Icon name="user" /> {t('nav_profile')}</button>
                <button role="menuitem" onClick={() => { setOpen(false); logout(); }}><Icon name="logout" /> {t('logout')}</button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

function Sidebar({ open, onClose }) {
  const { t, nm } = useI18n();
  const { can, user } = useAuth();
  const { data } = useLoad(() => api.get('/tracker/summary'), []);
  const loc = useLocation();
  // All three sidebar badges in ONE request (1.12.30): imports waiting for this user's signature, edit requests
  // awaiting approval, and unread messages / pending alerts. Loaded on each page change and refreshed live from the
  // SSE stream below — replacing three separate per-navigation polls. The refresh carries X-ETS-Live so it never
  // extends the session (1.12.2 idle-timeout convention).
  const { data: counts, refresh: refreshCounts } = useLoad(o => api.get('/counts', o), [loc.pathname]);
  const pending = counts?.imports, edits = counts?.approvals, msgs = counts?.messages;
  // Live: approvals / imports changes arrive as tracker/live events, new messages & alerts as notif_changed. Both
  // just re-fetch the consolidated counts. `refreshCounts` is a stable callback, so this never re-subscribes.
  useLiveUpdates(refreshCounts);
  useNotifStream(refreshCounts, refreshCounts);
  useEffect(() => { onClose(); }, [loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  const link = (to, icon, label, end, help) => (
    <NavLink to={to} end={end} className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')} data-help={help}>
      <Icon name={icon} size={16} /><span>{label}</span>
    </NavLink>
  );
  // Department sub-lists: the department of the current page opens automatically; others on click.
  const [expanded, setExpanded] = useState(new Set());
  const currentDept = (() => {
    const m = loc.pathname.match(/^\/(department|reports)\/([^/]+)/);
    if (m) return m[2];
    const a = loc.pathname.match(/^\/app\/([^/]+)/);
    return a ? data?.applications?.find(x => x.id === a[1])?.department_id : null;
  })();
  useEffect(() => {
    if (currentDept) setExpanded(s => (s.has(currentDept) ? s : new Set([...s, currentDept])));
  }, [currentDept]);
  const toggle = id => setExpanded(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sub = (to, icon, label, emphasis) => (
    <NavLink key={to} to={to} className={({ isActive }) => 'side-link side-sublink' + (emphasis ? ' strong' : '') + (isActive ? ' active' : '')}>
      <Icon name={icon} size={14} /><span>{label}</span>
    </NavLink>
  );
  const canPhases = can('cfg') || can('apv_final');
  const admin = can('usr') || can('log') || can('cfg') || canPhases;
  return (
    <>
      <div className={'side-overlay' + (open ? ' show' : '')} onClick={onClose} />
      <aside className={'sidebar' + (open ? ' open' : '')} data-help="hb_sidebar" data-help-title="hb_sidebar_t">
        <div className="side-section">
          <div className="side-label">{t('nav_tracker')}</div>
          {link('/', 'home', t('nav_home'), true, 'hb_nav_home')}
          {link('/status', 'pulse', t('nav_status'), false, 'hb_nav_status')}
          {can('prj_view') && link('/phases', 'flag', t('nav_phases'), false, 'hb_nav_phases2')}
          {link('/weights', 'scale', t('nav_weights'), false, 'hb_nav_weights')}
          {link('/schedule', 'curve', t('nav_schedule'), false, 'hb_nav_schedule')}
          <NavLink to="/imports" className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')} data-help="hb_nav_imports">
            <Icon name="upload" size={16} /><span>{t('nav_imports')}</span>
            {pending?.awaiting_me > 0 && <span className="side-badge" title={t('awaiting_you', { n: pending.awaiting_me })}>{pending.awaiting_me}</span>}
          </NavLink>
          <NavLink to="/approvals" className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')} data-help="hb_nav_approvals">
            <Icon name="check" size={16} /><span>{t('nav_approvals')}</span>
            {edits?.awaiting_me > 0 && <span className="side-badge" title={t('edits_awaiting_you', { n: edits.awaiting_me })}>{edits.awaiting_me}</span>}
          </NavLink>
          <NavLink to="/messages" className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')} data-help="hb_nav_messages">
            <Icon name="inbox" size={16} /><span>{t('nav_messages')}</span>
            {msgs?.total > 0 && <span className={'side-badge' + (msgs.pending_alerts > 0 ? ' alert' : '')}
              title={msgs.pending_alerts > 0 ? t('alert_badge_title', { n: msgs.pending_alerts }) : t('msg_badge_title', { n: msgs.total })}>{msgs.total}</span>}
          </NavLink>
        </div>
        <div className="side-section">
          <div className="side-label">{t('departments')}</div>
          {link('/reports', 'report', t('nav_reports'), true, 'hb_nav_reports')}
          {(data?.departments || []).map(d => {
            const isOpen = expanded.has(d.id);
            const apps = (data.applications || []).filter(a => a.department_id === d.id);
            return (
              <div key={d.id} className="side-group">
                <div className="side-row">
                  <NavLink to={'/department/' + d.id} className={({ isActive }) => 'side-link' + (isActive ? ' active' : '')}>
                    <Icon name={d.emblem} size={16} /><span>{nm(d, 'short')}</span>
                    <span className="side-dot" style={{ background: d.color }} />
                  </NavLink>
                  <button className={'side-toggle' + (isOpen ? ' open' : '')} onClick={() => toggle(d.id)}
                    aria-expanded={isOpen} aria-label={nm(d, 'short')}><Icon name="chevron" size={13} className="flip" /></button>
                </div>
                {isOpen && (
                  <div className="side-sub">
                    {!d.is_base && sub('/reports/' + d.id, 'report', t('nav_reports'), true)}
                    {apps.map(a => sub('/app/' + a.id, a.icon, nm(a)))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {admin && (
          <div className="side-section">
            <div className="side-label">{t('nav_admin')}</div>
            {can('usr') && link('/users', 'users', t('nav_users'), false, 'hb_nav_users')}
            {can('log') && link('/logs', 'logs', t('nav_logs'), false, 'hb_nav_logs')}
            {/* Settings holds «مراحل المشروع» as a tab (1.12.54); a project manager (apv_final) opens it for that tab */}
            {((can('cfg') && user?.fullScope) || can('apv_final')) && link('/settings', 'settings', t('nav_settings'), false, 'hb_nav_settings')}
          </div>
        )}
        <div className="side-section">
          {link('/profile', 'user', t('nav_profile'), false, 'hb_nav_profile')}
        </div>
      </aside>
    </>
  );
}

// Maintenance mode (1.12.38): a persistent banner while maintenance is on. For an administrator (never blocked) it is
// a reminder that maintenance is active; for anyone else it explains why the rest of the app is unavailable.
function MaintenanceBanner() {
  const { t } = useI18n();
  const { me, user } = useAuth();
  const maint = me?.maintenance;
  if (!maint?.enabled) return null;
  const isAdmin = user?.role === 'admin';
  return (
    <div className={'maintenance-bar' + (isAdmin ? ' admin' : '')} role="status">
      <Icon name={isAdmin ? 'settings' : 'alert'} size={15} />
      <span>{isAdmin ? t('maintenance_admin_active') : (maint.message || t('maintenance_default_message'))}</span>
    </div>
  );
}

// Copyright line in the footer of the system, set in Settings → General (empty hides it).
function AppFooter() {
  const { nm } = useI18n();
  const { info } = useBranding();
  const text = info ? nm({ name_ar: info.copyright_ar, name_en: info.copyright_en }) : '';
  if (!text) return null;
  return <footer className="app-foot">{text}</footer>;
}

export default function Layout() {
  const [open, setOpen] = useState(false);
  usePresenceReporter();          // online users (1.11.0): this tab's screen, for the administrators' list
  return (
    <div className="app-shell">
      <Navbar onMenu={() => setOpen(o => !o)} />
      <MaintenanceBanner />
      <div className="app-body">
        <Sidebar open={open} onClose={() => setOpen(false)} />
        <main className="main" data-help="hb_main" data-help-title="hb_main_t">
          <ErrorBoundary><Suspense fallback={<Loading />}><Outlet /></Suspense></ErrorBoundary>
          <AppFooter />
        </main>
      </div>
      <HelpBot />
    </div>
  );
}
