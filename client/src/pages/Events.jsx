import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays, Plus, Play, Square, Pencil, Trash2, Clock3, Camera, Radio,
  CalendarClock, CheckCircle2, FileEdit, ArrowRight, Sparkles,
} from 'lucide-react';
import { eventsApi, devicesApi } from '../api/client';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import { Reveal, SpotlightCard, Segmented } from '../components/ui/motion';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

const EMPTY_FORM = { title: '', description: '', scheduled_start: '', scheduled_end: '' };

const STATUS_TONE = {
  draft: 'neutral',
  scheduled: 'warn',
  live: 'live',
  completed: 'on',
  cancelled: 'neutral',
};

function fmtDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export default function Events() {
  const toast = useToast();
  const [events, setEvents] = useState([]);
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [statusFilter, setStatusFilter] = useState('all');
  const [busyId, setBusyId] = useState(null);

  const load = async () => {
    try {
      const [e, d] = await Promise.all([
        eventsApi.list().catch(() => ({ events: [] })),
        devicesApi.list().catch(() => ({ devices: [] })),
      ]);
      setEvents(e.events || []);
      setDevices(d.devices || []);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const openNew = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setShowForm(true);
  };

  const save = async () => {
    if (!form.title.trim()) { toast.error('Every event needs a title.'); return; }
    if (form.scheduled_start && form.scheduled_end && new Date(form.scheduled_end) <= new Date(form.scheduled_start)) {
      toast.error('End time must be after the start time.');
      return;
    }
    try {
      if (editing) {
        await eventsApi.update(editing, form);
        toast.success('Event updated.');
      } else {
        await eventsApi.create(form);
        toast.success('Event added to the run of show.');
      }
      setShowForm(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const del = async (id) => {
    if (confirm('Delete this event? This cannot be undone.')) {
      try {
        await eventsApi.delete(id);
        toast.success('Event deleted.');
        load();
      } catch (e) { toast.error(e.message); }
    }
  };

  const launch = async (id) => {
    setBusyId(id);
    try {
      await eventsApi.launch(id);
      toast.success('Broadcast is live.', { title: 'Event launched' });
      load();
    } catch (e) { toast.error(e.message); } finally { setBusyId(null); }
  };

  const end = async (id) => {
    if (!confirm('End this live broadcast?')) return;
    setBusyId(id);
    try {
      await eventsApi.end(id);
      toast.info('Broadcast wrapped.');
      load();
    } catch (e) { toast.error(e.message); } finally { setBusyId(null); }
  };

  const edit = (ev) => {
    setEditing(ev.id);
    setForm({
      title: ev.title || '',
      description: ev.description || '',
      scheduled_start: ev.scheduled_start || '',
      scheduled_end: ev.scheduled_end || '',
    });
    setShowForm(true);
  };

  const counts = useMemo(() => {
    const c = { all: events.length, live: 0, scheduled: 0, draft: 0, completed: 0, cancelled: 0 };
    events.forEach((e) => { c[e.status] = (c[e.status] || 0) + 1; });
    return c;
  }, [events]);

  const filterOptions = [
    { value: 'all', label: 'All', count: counts.all },
    { value: 'live', label: 'Live', count: counts.live },
    { value: 'scheduled', label: 'Scheduled', count: counts.scheduled },
    { value: 'draft', label: 'Drafts', count: counts.draft },
    { value: 'completed', label: 'Completed', count: counts.completed },
  ];

  const filtered = useMemo(() => {
    const list = statusFilter === 'all' ? events : events.filter((e) => e.status === statusFilter);
    const rank = { live: 0, scheduled: 1, draft: 2, completed: 3, cancelled: 4 };
    return [...list].sort((a, b) => {
      const r = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
      if (r !== 0) return r;
      return new Date(a.scheduled_start || 0) - new Date(b.scheduled_start || 0);
    });
  }, [events, statusFilter]);

  const liveEvent = events.find((e) => e.status === 'live');
  const nextUp = events
    .filter((e) => e.status === 'scheduled' && e.scheduled_start && new Date(e.scheduled_start) > new Date())
    .sort((a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start))[0];

  return (
    <div className="ev-page">
      <PageHeader
        icon={CalendarDays}
        title="Run of"
        accent="show"
        description="Plan broadcasts, launch them when the room is ready, and wrap them cleanly when the credits roll."
        meta={(
          <>
            <StatusBadge tone="neutral"><CalendarClock size={11} /> {events.length} events</StatusBadge>
            {liveEvent && <StatusBadge tone="live" pulse>{liveEvent.title} is live</StatusBadge>}
          </>
        )}
        actions={(
          <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={15} /> New event</button>
        )}
      />

      {(liveEvent || nextUp || devices.length === 0) && (
        <Reveal className="ev-strip">
          {liveEvent ? (
            <SpotlightCard className="ev-banner is-live pp-panel">
              <div className="ev-banner-icon"><Radio size={20} /></div>
              <div className="ev-banner-copy">
                <span className="pp-eyebrow">On air right now</span>
                <strong>{liveEvent.title}</strong>
                <span>Started {liveEvent.actual_start ? new Date(liveEvent.actual_start).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'recently'} · {liveEvent.assignments?.length || 0} cameras assigned</span>
              </div>
              <button type="button" className="pp-cta pp-cta-danger" onClick={() => end(liveEvent.id)} disabled={busyId === liveEvent.id}>
                <Square size={14} /> {busyId === liveEvent.id ? 'Ending…' : 'End broadcast'}
              </button>
            </SpotlightCard>
          ) : nextUp ? (
            <SpotlightCard className="ev-banner pp-panel">
              <div className="ev-banner-icon soft"><Clock3 size={20} /></div>
              <div className="ev-banner-copy">
                <span className="pp-eyebrow">Up next</span>
                <strong>{nextUp.title}</strong>
                <span>{new Date(nextUp.scheduled_start).toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              <button type="button" className="pp-cta pp-cta-ghost" onClick={() => edit(nextUp)}><Pencil size={14} /> Edit schedule</button>
            </SpotlightCard>
          ) : (
            <SpotlightCard className="ev-banner pp-panel">
              <div className="ev-banner-icon soft"><Sparkles size={20} /></div>
              <div className="ev-banner-copy">
                <span className="pp-eyebrow">Getting started</span>
                <strong>No cameras paired yet</strong>
                <span>You can still schedule an event now and assign your camera fleet to it later.</span>
              </div>
            </SpotlightCard>
          )}
        </Reveal>
      )}

      <div className="ev-toolbar">
        <Segmented options={filterOptions} value={statusFilter} onChange={setStatusFilter} ariaLabel="Filter events by status" />
        <span className="ev-toolbar-count">{filtered.length} shown</span>
      </div>

      {loading ? (
        <div className="ev-grid">
          {[0, 1, 2].map((i) => <span key={i} className="dash-skel ev-skel" />)}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={events.length === 0 ? 'No events on the calendar' : `No ${statusFilter} events`}
          description={events.length === 0
            ? 'Create a production event to give your broadcast a home, a schedule and an assigned camera crew.'
            : 'Try another status filter to see the rest of the run of show.'}
          action={events.length === 0
            ? <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={15} /> Create your first event</button>
            : <button type="button" className="btn" onClick={() => setStatusFilter('all')}>Show all events</button>}
        />
      ) : (
        <div className="ev-grid">
          {filtered.map((ev, i) => {
            const start = fmtDate(ev.scheduled_start);
            const finish = fmtDate(ev.scheduled_end);
            const tone = STATUS_TONE[ev.status] || 'neutral';
            const Icon = ev.status === 'live' ? Radio : ev.status === 'completed' ? CheckCircle2 : ev.status === 'draft' ? FileEdit : CalendarDays;
            return (
              <Reveal key={ev.id} delay={Math.min(i * 0.04, 0.2)}>
                <SpotlightCard className={`ev-card pp-panel is-${ev.status}`}>
                  <div className="ev-card-top">
                    <div className="ev-date">
                      <span className="ev-date-month">{start ? start.toLocaleDateString('en-IN', { month: 'short' }) : 'TBD'}</span>
                      <span className="ev-date-day">{start ? String(start.getDate()).padStart(2, '0') : '—'}</span>
                      <span className="ev-date-year">{start ? start.getFullYear() : 'unscheduled'}</span>
                    </div>
                    <div className="ev-card-main">
                      <div className="ev-card-title-row">
                        <h3>{ev.title}</h3>
                        <StatusBadge tone={tone} pulse={ev.status === 'live'}>{ev.status}</StatusBadge>
                      </div>
                      <p className="ev-card-desc">{ev.description || 'No description added for this event.'}</p>
                    </div>
                  </div>

                  <div className="ev-card-facts">
                    <div className="ev-fact">
                      <Icon size={14} />
                      <div>
                        <span>{ev.status === 'live' ? 'Started' : 'Starts'}</span>
                        <strong>{start ? start.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Not scheduled'}</strong>
                      </div>
                    </div>
                    <div className="ev-fact">
                      <Clock3 size={14} />
                      <div>
                        <span>{ev.status === 'live' ? 'Wraps' : 'Ends'}</span>
                        <strong>{finish ? finish.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'Open ended'}</strong>
                      </div>
                    </div>
                    <div className="ev-fact">
                      <Camera size={14} />
                      <div>
                        <span>Camera crew</span>
                        <strong>{ev.assignments?.length > 0 ? `${ev.assignments.length} assigned` : 'Unassigned'}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="ev-card-actions">
                    {(ev.status === 'draft' || ev.status === 'scheduled') && (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => launch(ev.id)} disabled={busyId === ev.id}>
                        <Play size={14} /> {busyId === ev.id ? 'Launching…' : 'Launch live'}
                      </button>
                    )}
                    {ev.status === 'live' && (
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => end(ev.id)} disabled={busyId === ev.id}>
                        <Square size={13} /> {busyId === ev.id ? 'Ending…' : 'End stream'}
                      </button>
                    )}
                    <button type="button" className="btn btn-sm" onClick={() => edit(ev)}><Pencil size={13} /> Edit</button>
                    <button type="button" className="pp-icon-btn ev-delete" onClick={() => del(ev.id)} aria-label={`Delete ${ev.title}`} title="Delete event"><Trash2 size={15} /></button>
                    <span className="ev-card-id"><ArrowRight size={12} /> {ev.id?.slice(0, 8)}</span>
                  </div>
                </SpotlightCard>
              </Reveal>
            );
          })}
        </div>
      )}

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        eyebrow={editing ? 'Edit event' : 'New event'}
        title={editing ? 'Adjust the broadcast' : 'Schedule a broadcast'}
        footer={(
          <>
            <button type="button" className="btn" onClick={() => setShowForm(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={save}>{editing ? 'Save changes' : 'Create event'}</button>
          </>
        )}
      >
        <div className="pp-form-grid">
          <div className="pp-field span-2">
            <label htmlFor="ev-title">Title</label>
            <input id="ev-title" className="pp-input" autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Morning Satsang" />
          </div>
          <div className="pp-field span-2">
            <label htmlFor="ev-desc">Description</label>
            <textarea id="ev-desc" className="pp-textarea" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="A short note for the crew about this production…" />
          </div>
          <div className="pp-field">
            <label htmlFor="ev-start">Scheduled start</label>
            <input id="ev-start" className="pp-input" type="datetime-local" value={form.scheduled_start} onChange={(e) => setForm({ ...form, scheduled_start: e.target.value })} />
          </div>
          <div className="pp-field">
            <label htmlFor="ev-end">Scheduled end</label>
            <input id="ev-end" className="pp-input" type="datetime-local" value={form.scheduled_end} onChange={(e) => setForm({ ...form, scheduled_end: e.target.value })} />
          </div>
        </div>
        <p className="ev-modal-note">Times are interpreted in your local timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
      </Modal>
    </div>
  );
}
