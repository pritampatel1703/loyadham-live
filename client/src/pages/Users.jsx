import { useEffect, useMemo, useState } from 'react';
import {
  Users as UsersIcon, UserPlus, Trash2, ShieldCheck, Shield, Eye, Camera, Clapperboard,
  Search, KeyRound, UserRound, Clock3, Crown,
} from 'lucide-react';
import { authApi } from '../api/client';
import { PageHeader, StatusBadge, EmptyState, Avatar } from '../components/ui/kit';
import { Reveal, SpotlightCard } from '../components/ui/motion';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

const ROLES = ['super_admin', 'production_admin', 'operator', 'camera_operator', 'viewer'];

const ROLE_META = {
  super_admin: { label: 'Super admin', short: 'Owner', icon: Crown, blurb: 'Full control of studio, crew and workspace settings.', tone: 'live' },
  production_admin: { label: 'Production admin', short: 'Producer', icon: ShieldCheck, blurb: 'Runs events, crew assignments and workspace configuration.', tone: 'warn' },
  operator: { label: 'Operator', short: 'Director', icon: Clapperboard, blurb: 'Drives production, switchers, audio and graphics.', tone: 'info' },
  camera_operator: { label: 'Camera operator', short: 'Camera', icon: Camera, blurb: 'Camera uplink, tally and PTZ controls only.', tone: 'on' },
  viewer: { label: 'Viewer', short: 'Viewer', icon: Eye, blurb: 'Read-only monitoring and clean program output.', tone: 'neutral' },
};

const EMPTY = { username: '', password: '', display_name: '', role: 'operator' };

export default function Users() {
  const toast = useToast();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);

  const load = () => authApi.users()
    .then((d) => setUsers(d.users || []))
    .catch(console.error)
    .finally(() => setLoading(false));
  useEffect(() => { load(); }, []);

  const add = async () => {
    if (!form.username.trim() || !form.password) { toast.error('Username and password are required.'); return; }
    setSaving(true);
    try {
      await authApi.register({ ...form, username: form.username.trim(), display_name: form.display_name.trim() || form.username.trim() });
      setShowAdd(false);
      setForm(EMPTY);
      toast.success('Crew account created.');
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const changeRole = async (id, role) => {
    setUpdatingId(id);
    try {
      await authApi.updateRole(id, role);
      toast.success(`Role updated to ${ROLE_META[role]?.label || role}.`);
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setUpdatingId(null);
    }
  };

  const del = async (id, name) => {
    if (confirm(`Delete user "${name}"? They will lose access immediately.`)) {
      try {
        await authApi.deleteUser(id);
        toast.success('User removed.');
        load();
      } catch (e) {
        toast.error(e.message);
      }
    }
  };

  const roleCounts = useMemo(() => {
    const c = Object.fromEntries(ROLES.map((r) => [r, 0]));
    users.forEach((u) => { c[u.role] = (c[u.role] || 0) + 1; });
    return c;
  }, [users]);

  const filtered = users.filter((u) => {
    if (!query) return true;
    const q = query.toLowerCase();
    return (u.username || '').toLowerCase().includes(q)
      || (u.display_name || '').toLowerCase().includes(q)
      || (u.role || '').toLowerCase().includes(q);
  });

  return (
    <div className="usr-page">
      <PageHeader
        icon={UsersIcon}
        title="Crew"
        accent="& access"
        description="Who can enter the control room, what they can touch, and how recently they signed in."
        meta={(
          <>
            <StatusBadge tone="neutral"><UserRound size={11} /> {users.length} accounts</StatusBadge>
            <StatusBadge tone="accent"><ShieldCheck size={11} /> {roleCounts.super_admin} owner{roleCounts.super_admin === 1 ? '' : 's'}</StatusBadge>
          </>
        )}
        actions={(
          <>
            <div className="pp-input-icon dev-search">
              <Search size={15} />
              <input className="pp-input" placeholder="Search crew…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search crew" />
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setShowAdd(true)}><UserPlus size={15} /> Add crew member</button>
          </>
        )}
      />

      <div className="usr-roles">
        {ROLES.map((r, i) => {
          const meta = ROLE_META[r];
          const Icon = meta.icon;
          return (
            <Reveal key={r} delay={i * 0.035}>
              <SpotlightCard className={`usr-role pp-panel is-${meta.tone}`}>
                <div className="usr-role-top">
                  <span className="usr-role-icon"><Icon size={16} /></span>
                  <strong>{roleCounts[r] || 0}</strong>
                </div>
                <div className="usr-role-name">{meta.label}</div>
                <p>{meta.blurb}</p>
              </SpotlightCard>
            </Reveal>
          );
        })}
      </div>

      <Reveal className="pp-panel an-table-panel">
        <div className="an-table-head">
          <div>
            <h3>Crew directory</h3>
            <p>Change a role inline — updates take effect on the next request.</p>
          </div>
          <span className="an-table-count">{filtered.length} of {users.length} shown</span>
        </div>

        {loading ? (
          <div className="st-loading"><span className="dash-skel st-skel" /><span className="dash-skel st-skel" /></div>
        ) : filtered.length === 0 ? (
          <EmptyState
            compact
            icon={UsersIcon}
            title={users.length === 0 ? 'No crew accounts yet' : 'No one matches that search'}
            description={users.length === 0 ? 'Add your producer, director and camera operators so every action is attributable.' : 'Try a different name, username or role.'}
            action={users.length === 0 ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAdd(true)}><UserPlus size={14} /> Add crew member</button> : null}
          />
        ) : (
          <div className="table-wrap an-table-wrap">
            <table className="an-table usr-table">
              <thead>
                <tr><th>Member</th><th>Username</th><th>Role</th><th>Last sign-in</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {filtered.map((u) => {
                  const meta = ROLE_META[u.role] || ROLE_META.viewer;
                  const RoleIcon = meta.icon;
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="usr-member">
                          <Avatar name={u.display_name || u.username || 'PP'} size={34} />
                          <div>
                            <strong>{u.display_name || u.username}</strong>
                            <span>{meta.short}</span>
                          </div>
                        </div>
                      </td>
                      <td><code className="usr-handle">@{u.username}</code></td>
                      <td>
                        <div className={`usr-role-select is-${meta.tone}`}>
                          <RoleIcon size={14} />
                          <select
                            value={u.role}
                            onChange={(e) => changeRole(u.id, e.target.value)}
                            disabled={updatingId === u.id}
                            aria-label={`Role for ${u.username}`}
                          >
                            {ROLES.map((r) => <option key={r} value={r}>{ROLE_META[r].label}</option>)}
                          </select>
                        </div>
                      </td>
                      <td>
                        <span className="usr-last">
                          <Clock3 size={13} />
                          {u.last_login ? new Date(u.last_login).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Never signed in'}
                        </span>
                      </td>
                      <td className="usr-actions">
                        <button type="button" className="pp-icon-btn dev-delete" onClick={() => del(u.id, u.display_name || u.username)} aria-label={`Delete ${u.username}`} title="Delete user"><Trash2 size={15} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Reveal>

      <p className="usr-foot-note"><KeyRound size={13} /> Accounts here cover crew attribution and access roles. Local studio mode keeps you signed in as the workspace owner.</p>

      <Modal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        eyebrow="Crew directory"
        title="Add a crew member"
        size="lg"
        footer={(
          <>
            <button type="button" className="btn" onClick={() => setShowAdd(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={add} disabled={saving}><UserPlus size={15} /> {saving ? 'Creating…' : 'Create account'}</button>
          </>
        )}
      >
        <div className="pp-form-grid">
          <div className="pp-field">
            <label htmlFor="usr-name">Display name</label>
            <input id="usr-name" className="pp-input" autoFocus value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} placeholder="e.g. Priya Sharma" />
          </div>
          <div className="pp-field">
            <label htmlFor="usr-username">Username</label>
            <input id="usr-username" className="pp-input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="e.g. priya" autoComplete="off" />
          </div>
          <div className="pp-field span-2">
            <label htmlFor="usr-pass">Temporary password</label>
            <input id="usr-pass" className="pp-input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="At least 6 characters" autoComplete="new-password" />
            <span className="pp-hint">Share it securely — the crew member can change it after their first sign-in.</span>
          </div>
        </div>

        <div className="usr-role-pick">
          <span className="usr-role-pick-label">Assign a role</span>
          <div className="usr-role-pick-grid">
            {ROLES.map((r) => {
              const meta = ROLE_META[r];
              const Icon = meta.icon;
              return (
                <button
                  key={r}
                  type="button"
                  className={`usr-role-option ${form.role === r ? 'active' : ''}`}
                  onClick={() => setForm({ ...form, role: r })}
                  aria-pressed={form.role === r}
                >
                  <span className="usr-role-option-icon"><Icon size={16} /></span>
                  <span>
                    <strong>{meta.label}</strong>
                    <em>{meta.blurb}</em>
                  </span>
                  <i className="usr-role-radio" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
}
