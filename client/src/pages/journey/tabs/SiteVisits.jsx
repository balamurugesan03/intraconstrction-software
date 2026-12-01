import { useState } from 'react';
import { MapPin, CalendarPlus, Users, Check, Navigation, Pencil, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { Card, CardHeader, Button, Field, Input, Textarea, Select, StatusBadge, EmptyState, Modal, Avatar } from '../../../components/ui';
import { PRIORITIES } from '../../../lib/constants';
import { fmtDate, cn } from '../../../lib/format';
import { useRun, StaffSelect, useFields, FormGrid } from '../shared';

const SUPERVISOR_ROLES = ['Site Supervisor', 'Site Engineer'];
const TEAM_FLOW = [
  { from: ['Assigned'], to: 'Accepted', label: 'Accept' },
  { from: ['Accepted'], to: 'Scheduled', label: 'Confirm schedule' },
  { from: ['Assigned', 'Accepted', 'Scheduled'], to: 'In Progress', label: 'Start visit' },
  { from: ['In Progress'], to: 'Measurements Completed', label: 'Measurements completed' },
  { from: ['Measurements Completed'], to: 'Pending Review', label: 'Send for review' },
];

function VisitForm({ initial, onSubmit, busy, submitLabel }) {
  const [v, setV, bind] = useFields(initial);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(v); }} className="space-y-4">
      <FormGrid>
        <Field label="Designers"><StaffSelect multiple roles={['Designer']} value={v.designers} onChange={(x) => setV((s) => ({ ...s, designers: x }))} placeholder="Select designers" /></Field>
        <Field label="Supervisors"><StaffSelect multiple roles={SUPERVISOR_ROLES} value={v.supervisors} onChange={(x) => setV((s) => ({ ...s, supervisors: x }))} placeholder="Select supervisors" /></Field>
        <Field label="Visit date" required><Input type="date" {...bind('date')} /></Field>
        <Field label="Visit time"><Input type="time" {...bind('time')} /></Field>
        <Field label="Site address" className="sm:col-span-2"><Input {...bind('address')} /></Field>
        <Field label="Priority"><Select options={PRIORITIES} {...bind('priority')} /></Field>
      </FormGrid>
      <Field label="Instructions"><Textarea rows={2} {...bind('instructions')} placeholder="What to measure / photograph, access details…" /></Field>
      <Field label="Assignment notes"><Textarea rows={2} {...bind('assignmentNotes')} /></Field>
      <Button type="submit" icon={CalendarPlus} loading={busy} disabled={!v.date || (!v.designers.length && !v.supervisors.length)}>{submitLabel}</Button>
    </form>
  );
}

export default function SiteVisits({ d }) {
  const { project, siteVisits, gate, can } = d;
  const { user } = useAuth();
  const { run, busy } = useRun();
  const [editing, setEditing] = useState(null);
  const mine = (v) => [...v.designers, ...v.supervisors].some((m) => m._id === user._id);
  const blank = { designers: [], supervisors: [], date: '', time: '', address: project.siteAddress || '', priority: 'Medium', instructions: '', assignmentNotes: '' };

  return (
    <div className="space-y-6">
      {!gate.ok && (
        <Card className="flex items-start gap-3 border-amber-200 bg-amber-50/60 p-4 dark:border-amber-500/30 dark:bg-amber-500/5">
          <ShieldAlert className="mt-0.5 size-5 text-amber-600" />
          <div><p className="text-sm font-semibold text-amber-900 dark:text-amber-200">Site visit cannot be assigned yet</p>
            <ul className="mt-1 list-inside list-disc text-sm text-amber-800 dark:text-amber-300">{gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>
        </Card>
      )}
      {siteVisits.length ? siteVisits.map((v) => {
        const isMine = mine(v);
        const next = TEAM_FLOW.filter((s) => s.from.includes(v.status));
        return (
          <Card key={v._id}>
            <CardHeader title={`${v.code} · ${fmtDate(v.date)}${v.time ? ` ${v.time}` : ''}`} icon={MapPin} subtitle={`Assigned by ${v.assignedBy?.name || '—'} · ${v.priority} priority`}
              action={<div className="flex items-center gap-2"><StatusBadge value={v.status} />{can.manageSiteVisit && <Button size="xs" variant="ghost" icon={Pencil} onClick={() => setEditing(v)}>Edit</Button>}</div>} />
            <div className="grid gap-5 p-5 md:grid-cols-2">
              <div className="space-y-3">
                {v.address && (
                  <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.address)}`} target="_blank" rel="noreferrer" className="flex items-start gap-2 text-sm text-brand-700 hover:underline">
                    <Navigation className="mt-0.5 size-4 shrink-0" />{v.address}
                  </a>
                )}
                {v.instructions && <div><p className="text-xs font-medium text-slate-500">Instructions</p><p className="text-sm whitespace-pre-line">{v.instructions}</p></div>}
                {v.assignmentNotes && <div><p className="text-xs font-medium text-slate-500">Notes</p><p className="text-sm whitespace-pre-line">{v.assignmentNotes}</p></div>}
              </div>
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500"><Users className="size-3.5" /> Team</p>
                <ul className="space-y-1.5">
                  {[...v.designers.map((m) => ({ ...m, as: 'Designer' })), ...v.supervisors.map((m) => ({ ...m, as: m.role }))].map((m) => {
                    const acc = v.acceptedBy?.find((a) => a.user?._id === m._id);
                    return (
                      <li key={m._id + m.as} className="flex items-center gap-2 text-sm">
                        <Avatar name={m.name} className="size-6 text-[9px]" /> <span className={cn(m._id === user._id && 'font-semibold')}>{m.name}</span>
                        <span className="text-xs text-slate-500">{m.as}</span>
                        {acc && <span className="flex items-center gap-0.5 text-xs text-emerald-600"><Check className="size-3" />accepted</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
            {((can.updateSiteVisit && isMine) || can.manageSiteVisit) && !['Completed', 'Cancelled'].includes(v.status) && (
              <div className="flex flex-wrap gap-2 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
                {(isMine || can.manageSiteVisit) && next.map((s) => (
                  <Button key={s.to} size="sm" variant={s.to === 'Measurements Completed' ? 'success' : 'soft'} loading={busy === v._id + s.to}
                    onClick={() => run(v._id + s.to, ({ put }) => put(`/journey/site-visits/${v._id}`, { status: s.to }), s.to)}>{s.label}</Button>
                ))}
                {can.manageSiteVisit && ['Measurements Completed', 'Pending Review'].includes(v.status) && (
                  <Button size="sm" variant="success" loading={busy === v._id + 'Completed'} onClick={() => run(v._id + 'Completed', ({ put }) => put(`/journey/site-visits/${v._id}`, { status: 'Completed' }), 'Visit completed')}>Mark completed</Button>
                )}
                {can.manageSiteVisit && <Button size="sm" variant="ghost" onClick={() => run(v._id + 'x', ({ put }) => put(`/journey/site-visits/${v._id}`, { status: 'Cancelled' }), 'Visit cancelled')}>Cancel visit</Button>}
              </div>
            )}
          </Card>
        );
      }) : <Card><EmptyState icon={MapPin} title="No site visit yet" description={gate.ok ? 'Assign designers and supervisors to visit the site.' : 'Available once the approval and advance-payment conditions are met.'} /></Card>}

      {can.assignSiteVisit && (
        <Card>
          <CardHeader title={siteVisits.length ? 'Assign another site visit' : 'Assign site visit'} icon={CalendarPlus} subtitle="Every assigned person is notified in the app" />
          <div className="p-5"><VisitForm initial={blank} busy={busy === 'assign'} submitLabel="Assign visit" onSubmit={(v) => run('assign', ({ post }) => post(`/journey/projects/${project._id}/site-visits`, v), 'Site visit assigned')} /></div>
        </Card>
      )}

      {editing && (
        <Modal open onClose={() => setEditing(null)} title={`Edit ${editing.code}`} size="lg">
          <VisitForm busy={busy === 'edit'} submitLabel="Save changes"
            initial={{ designers: editing.designers.map((x) => x._id), supervisors: editing.supervisors.map((x) => x._id), date: editing.date?.slice(0, 10), time: editing.time || '', address: editing.address || '', priority: editing.priority, instructions: editing.instructions || '', assignmentNotes: editing.assignmentNotes || '' }}
            onSubmit={async (v) => { if (await run('edit', ({ put }) => put(`/journey/site-visits/${editing._id}`, v), 'Visit updated')) setEditing(null); }} />
        </Modal>
      )}
    </div>
  );
}
