import { useState } from 'react';
import { Palette, UserPlus, FileUp, MessageSquare, Send, CheckCircle2, RotateCcw, Eye, Star, CalendarDays, Repeat, Lock } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { Card, CardHeader, Button, Field, Input, Textarea, Select, StatusBadge, EmptyState, Badge, Modal, Avatar } from '../../../components/ui';
import { PRIORITIES, DESIGN_TASK_STATUS } from '../../../lib/constants';
import { fmtDate, fmtDateTime, cn } from '../../../lib/format';
import { useRun, usePreview, UploadButton, FileChip, StaffSelect, useFields, FormGrid, useAsk } from '../shared';

const COL_TONE = { Pending: 'border-t-slate-300', 'In Progress': 'border-t-blue-400', 'Under Review': 'border-t-amber-400', Revision: 'border-t-red-400', Completed: 'border-t-emerald-500' };
const late = (t) => t.dueDate && t.status !== 'Completed' && new Date(t.dueDate) < new Date(new Date().toDateString());

function AssignRoom({ projectId, rooms }) {
  const { run, busy } = useRun();
  const [v, setV, bind] = useFields({ room: '', designer: '', dueDate: '', priority: 'Medium', instructions: '' });
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await run('assign', ({ post }) => post(`/journey/projects/${projectId}/design-tasks`, v), 'Room assigned')) setV((s) => ({ ...s, room: '', instructions: '' })); }} className="space-y-4 p-5">
      <FormGrid>
        <Field label="Room / portion" required><Select placeholder="Select room" options={rooms.map((r) => ({ value: r._id, label: r.name }))} {...bind('room')} /></Field>
        <Field label="Designer" required><StaffSelect roles={['Designer']} value={v.designer} onChange={(x) => setV((s) => ({ ...s, designer: x }))} /></Field>
        <Field label="Deadline"><Input type="date" {...bind('dueDate')} /></Field>
        <Field label="Priority"><Select options={PRIORITIES} {...bind('priority')} /></Field>
      </FormGrid>
      <Field label="Instructions"><Textarea rows={2} {...bind('instructions')} /></Field>
      <Button type="submit" icon={UserPlus} disabled={!v.room || !v.designer} loading={busy === 'assign'}>Assign room</Button>
    </form>
  );
}

function UploadVersion({ room, next }) {
  const { run, busy } = useRun();
  const [preview, previewEl] = usePreview();
  const blank = { file: null, title: '', changeDescription: '', revisionNotes: '', status: 'Submitted' };
  const [v, setV, bind] = useFields(blank);
  return (
    <form onSubmit={async (e) => { e.preventDefault(); if (await run('up', ({ post }) => post(`/journey/rooms/${room._id}/designs`, v), `Design v${next} uploaded`)) setV(blank); }} className="space-y-3 rounded-xl border border-dashed border-brand-300 bg-brand-50/30 p-4 dark:border-brand-500/30 dark:bg-brand-500/5">
      <p className="text-sm font-semibold">Upload version {next} — {room.name}</p>
      <Field label="Design PDF" required>
        {v.file ? <FileChip file={v.file} onPreview={preview} onRemove={() => setV((s) => ({ ...s, file: null }))} /> : <UploadButton variant="primary" accept="application/pdf,image/*" label="Choose design file" onUploaded={([f]) => setV((s) => ({ ...s, file: f }))} />}
      </Field>
      <FormGrid>
        <Field label="Title"><Input placeholder={next === 1 ? 'Initial Design' : `Revision ${next - 1}`} {...bind('title')} /></Field>
        <Field label="Save as"><Select options={[{ value: 'Submitted', label: 'Submit for review' }, { value: 'Draft', label: 'Draft (not sent)' }]} {...bind('status')} /></Field>
      </FormGrid>
      <Field label="Change description"><Textarea rows={2} {...bind('changeDescription')} placeholder="What changed in this version" /></Field>
      <Field label="Revision notes"><Textarea rows={2} {...bind('revisionNotes')} /></Field>
      <Button type="submit" icon={FileUp} disabled={!v.file} loading={busy === 'up'}>Upload v{next}</Button>
      {previewEl}
    </form>
  );
}

function Comments({ v }) {
  const { run, busy } = useRun();
  const [text, setText] = useState('');
  return (
    <div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/40">
      {v.comments.map((c) => (
        <div key={c._id} className="flex gap-2 text-sm">
          <Avatar name={c.by?.name} className="size-6 shrink-0 text-[9px]" />
          <div><p><b>{c.by?.name}</b> <span className="text-xs text-slate-500">{fmtDateTime(c.at)}</span></p><p className="whitespace-pre-line text-slate-700 dark:text-slate-300">{c.text}</p></div>
        </div>
      ))}
      <form onSubmit={async (e) => { e.preventDefault(); if (await run('c' + v._id, ({ post }) => post(`/journey/designs/${v._id}/comments`, { text }), 'Comment added')) setText(''); }} className="flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add feedback…" />
        <Button type="submit" size="sm" icon={Send} disabled={!text.trim()} loading={busy === 'c' + v._id} />
      </form>
    </div>
  );
}

function RoomPanel({ task, room, versions, can, projectId, onClose }) {
  const { user } = useAuth();
  const { run, busy } = useRun();
  const [preview, previewEl] = usePreview();
  const [ask, askEl] = useAsk();
  const [open, setOpen] = useState(null);
  const [reassign, setReassign] = useState(false);
  const [rv, setRv] = useState({ designer: '', note: '' });
  const canUpload = can.uploadDesignRooms.includes(room._id);
  const finalized = versions.some((v) => v.status === 'Finalized');
  const latest = versions[0];

  const setStatus = async (v, status) => {
    let note;
    if (status === 'Revision Requested') {
      note = await ask({ title: `Request revision of v${v.version}`, label: 'What should change?', required: true, confirmText: 'Request revision' });
      if (note == null) return;
    }
    run(v._id + status, ({ put }) => put(`/journey/designs/${v._id}/status`, { status, note }), `v${v.version}: ${status}`);
  };

  return (
    <Modal open onClose={onClose} size="xl" title={`${room.name} · design versions`}
      description={task ? `${task.code} · ${task.designer?.name} · ${task.priority} priority${task.dueDate ? ` · due ${fmtDate(task.dueDate)}` : ''}` : 'Not assigned'}>
      <div className="space-y-4">
        {task?.instructions && <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/40"><b>Instructions:</b> {task.instructions}</p>}
        {can.assignDesign && task && (
          <div className="flex flex-wrap items-end gap-2">
            {!reassign ? <Button size="sm" variant="secondary" icon={Repeat} onClick={() => setReassign(true)}>Reassign designer</Button> : (
              <>
                <Field label="New designer" className="min-w-48 flex-1"><StaffSelect roles={['Designer']} value={rv.designer} onChange={(x) => setRv((s) => ({ ...s, designer: x }))} /></Field>
                <Field label="Reason" className="min-w-48 flex-1"><Input value={rv.note} onChange={(e) => setRv((s) => ({ ...s, note: e.target.value }))} /></Field>
                <Button size="sm" disabled={!rv.designer} loading={busy === 'rv'} onClick={async () => { if (await run('rv', ({ put }) => put(`/journey/design-tasks/${task._id}`, rv), 'Designer reassigned')) setReassign(false); }}>Reassign</Button>
              </>
            )}
          </div>
        )}
        {task && task.designer?._id === user._id && task.status === 'Pending' && (
          <Button size="sm" variant="soft" loading={busy === 'start'} onClick={() => run('start', ({ put }) => put(`/journey/design-tasks/${task._id}`, { status: 'In Progress' }), 'Task started')}>Start working</Button>
        )}
        {canUpload && !finalized && <UploadVersion room={room} next={(latest?.version || 0) + 1} />}
        {finalized && <p className="flex items-center gap-2 text-sm text-emerald-700"><Lock className="size-4" /> Final design approved — the room is locked.</p>}

        {versions.length ? versions.map((v) => (
          <div key={v._id} className={cn('rounded-xl border p-4', v.isFinal ? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-500/30 dark:bg-emerald-500/5' : 'border-slate-200 dark:border-slate-800')}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-bold">v{v.version}</span>
              <span className="text-sm text-slate-600 dark:text-slate-300">{v.title}</span>
              <StatusBadge value={v.status} />
              {v.isFinal && <Badge tone="green"><Star className="size-3" /> Final</Badge>}
              <span className="ml-auto text-xs text-slate-500">{v.uploadedBy?.name} · {fmtDateTime(v.createdAt)}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2"><FileChip file={v.file} onPreview={preview} /></div>
            {v.changeDescription && <p className="mt-2 text-sm"><b className="text-slate-500">Changes:</b> {v.changeDescription}</p>}
            {v.revisionNotes && <p className="text-sm"><b className="text-slate-500">Revision notes:</b> {v.revisionNotes}</p>}
            {v.reviewedBy && <p className="mt-1 text-xs text-slate-500">Reviewed by {v.reviewedBy.name} · {fmtDateTime(v.reviewedAt)}</p>}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {canUpload && v.status === 'Draft' && <Button size="xs" icon={Send} loading={busy === v._id + 'Submitted'} onClick={() => setStatus(v, 'Submitted')}>Submit for review</Button>}
              {can.reviewDesign && v.version === latest.version && !['Finalized', 'Revised'].includes(v.status) && (
                <>
                  {v.status !== 'Under Review' && v.status !== 'Draft' && <Button size="xs" variant="soft" icon={Eye} onClick={() => setStatus(v, 'Under Review')}>Under review</Button>}
                  <Button size="xs" variant="secondary" icon={RotateCcw} onClick={() => setStatus(v, 'Revision Requested')}>Request revision</Button>
                  {v.status !== 'Approved' && v.status !== 'Draft' && <Button size="xs" variant="soft" icon={CheckCircle2} onClick={() => setStatus(v, 'Approved')}>Approve</Button>}
                  {v.status !== 'Draft' && <Button size="xs" variant="success" icon={Star} loading={busy === v._id + 'Finalized'} onClick={() => setStatus(v, 'Finalized')}>Mark final</Button>}
                </>
              )}
              <Button size="xs" variant="ghost" icon={MessageSquare} onClick={() => setOpen(open === v._id ? null : v._id)}>Comments ({v.comments.length})</Button>
            </div>
            {open === v._id && <Comments v={v} />}
          </div>
        )) : <EmptyState icon={Palette} title="No design uploaded yet" description={canUpload ? 'Upload the first version above.' : 'The assigned designer uploads versions here.'} />}

        {task?.history?.length > 0 && (
          <details className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
            <summary className="cursor-pointer font-medium">Task history ({task.history.length})</summary>
            <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-400">
              {[...task.history].reverse().map((h) => <li key={h._id}>{fmtDateTime(h.at)} · <b>{h.action}</b>{h.designer?.name ? ` → ${h.designer.name}` : ''} · {h.status}{h.note ? ` · “${h.note}”` : ''} · by {h.by?.name}</li>)}
            </ul>
          </details>
        )}
      </div>
      {previewEl}
      {askEl}
    </Modal>
  );
}

export default function Designs({ d }) {
  const { project, rooms, tasks, designs, can } = d;
  const { user } = useAuth();
  const [roomId, setRoomId] = useState(null);
  const [onlyMine, setOnlyMine] = useState(user.role === 'Designer');
  const versionsOf = (rid) => designs.filter((x) => x.room === rid).sort((a, b) => b.version - a.version);
  const shown = onlyMine ? tasks.filter((t) => t.designer?._id === user._id) : tasks;
  const unassigned = rooms.filter((r) => !tasks.some((t) => t.room?._id === r._id));
  const room = roomId && rooms.find((r) => r._id === roomId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">{tasks.length} room(s) assigned · {tasks.filter((t) => t.status === 'Completed').length} completed · {unassigned.length} unassigned</p>
        {user.role === 'Designer' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} /> Only my rooms</label>}
      </div>
      {tasks.length ? (
        <div className="flex gap-3 overflow-x-auto pb-2 lg:grid lg:grid-cols-5">
          {DESIGN_TASK_STATUS.map((st) => {
            const items = shown.filter((t) => t.status === st);
            return (
              <div key={st} className={cn('min-w-60 rounded-xl border-t-4 lg:min-w-0 bg-slate-50 p-2 dark:bg-slate-800/30', COL_TONE[st])}>
                <p className="flex items-center justify-between px-1 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">{st}<span className="rounded-full bg-white px-2 dark:bg-slate-900">{items.length}</span></p>
                <div className="space-y-2">
                  {items.map((t) => {
                    const v = versionsOf(t.room._id)[0];
                    return (
                      <button key={t._id} type="button" onClick={() => setRoomId(t.room._id)} className="w-full rounded-lg border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-brand-300 hover:shadow dark:border-slate-700 dark:bg-slate-900">
                        <p className="text-sm font-semibold">{t.room.name}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500"><Avatar name={t.designer?.name} className="size-4 text-[8px]" />{t.designer?.name}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <StatusBadge value={t.priority} />
                          {v ? <Badge tone="slate">v{v.version} · {v.status}</Badge> : <Badge tone="slate">no upload</Badge>}
                        </div>
                        {t.dueDate && <p className={cn('mt-1.5 flex items-center gap-1 text-xs', late(t) ? 'font-medium text-red-600' : 'text-slate-500')}><CalendarDays className="size-3" />{fmtDate(t.dueDate, 'dd MMM')}{late(t) && ' · overdue'}</p>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : <Card><EmptyState icon={Palette} title="No rooms assigned yet" description={can.assignDesign ? 'Assign rooms to designers below.' : 'Rooms are assigned after the site measurements are completed.'} /></Card>}

      {can.assignDesign && unassigned.length > 0 && (
        <Card><CardHeader title="Assign room to designer" icon={UserPlus} subtitle={`${unassigned.length} room(s) not assigned yet`} /><AssignRoom projectId={project._id} rooms={unassigned} /></Card>
      )}

      {room && <RoomPanel room={room} task={tasks.find((t) => t.room._id === room._id)} versions={versionsOf(room._id)} can={can} projectId={project._id} onClose={() => setRoomId(null)} />}
    </div>
  );
}
