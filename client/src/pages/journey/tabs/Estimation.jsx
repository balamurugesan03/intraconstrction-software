import { useState } from 'react';
import { Calculator, FileUp, Send, RotateCcw, XCircle, BadgeCheck, Play, CheckCircle2, AlertTriangle, Star } from 'lucide-react';
import { Card, CardHeader, Button, Field, Input, Textarea, Select, StatusBadge, Badge, Modal, EmptyState } from '../../../components/ui';
import { PRIORITIES } from '../../../lib/constants';
import { fmtDate, money, cn } from '../../../lib/format';
import { useRun, usePreview, UploadButton, FileChip, StaffSelect, useFields, FormGrid, useAsk } from '../shared';

const todayStr = () => new Date().toISOString().slice(0, 10);

function AssignEstimator({ projectId, current }) {
  const { run, busy } = useRun();
  const [v, setV, bind] = useFields({ estimator: '', assignedDate: todayStr(), dueDate: '', priority: 'Medium', notes: '' });
  const submit = async (e) => {
    e.preventDefault();
    if (await run('assign', ({ post }) => post(`/journey/projects/${projectId}/estimators`, v), current ? 'Estimator reassigned' : 'Estimator assigned')) setV((s) => ({ ...s, estimator: '', notes: '' }));
  };
  return (
    <form onSubmit={submit} className="space-y-4 border-t border-slate-100 p-5 dark:border-slate-800">
      <p className="text-sm font-semibold">{current ? 'Reassign estimator' : 'Assign estimator'}</p>
      <FormGrid>
        <Field label="Estimator" required><StaffSelect roles={['Estimator']} value={v.estimator} onChange={(x) => setV((s) => ({ ...s, estimator: x }))} /></Field>
        <Field label="Priority"><Select options={PRIORITIES} {...bind('priority')} /></Field>
        <Field label="Assignment date"><Input type="date" {...bind('assignedDate')} /></Field>
        <Field label="Expected completion"><Input type="date" min={v.assignedDate} {...bind('dueDate')} /></Field>
      </FormGrid>
      <Field label="Assignment notes"><Textarea rows={2} {...bind('notes')} /></Field>
      <Button type="submit" icon={Calculator} disabled={!v.estimator} loading={busy === 'assign'}>{current ? 'Reassign' : 'Assign'}</Button>
    </form>
  );
}

function UploadQuote({ projectId, nextVersion }) {
  const { run, busy } = useRun();
  const [preview, previewEl] = usePreview();
  const blank = { quoteNumber: '', quoteDate: todayStr(), amount: '', description: '', notes: '', pdf: null, excel: null };
  const [v, setV, bind] = useFields(blank);
  const submit = async (e) => {
    e.preventDefault();
    if (await run('quote', ({ post }) => post(`/journey/projects/${projectId}/quotes`, v), `Quotation v${nextVersion} uploaded`)) setV(blank);
  };
  return (
    <form onSubmit={submit} className="space-y-4 border-t border-slate-100 p-5 dark:border-slate-800">
      <p className="text-sm font-semibold">Upload quotation · Version {nextVersion}</p>
      <p className="-mt-2 text-xs text-slate-500">Prepare the quotation in Excel as usual, export it to PDF and upload it here. Earlier versions are never overwritten.</p>
      <FormGrid cols={3}>
        <Field label="Quotation number" required><Input {...bind('quoteNumber')} placeholder="e.g. QT-2026-041" /></Field>
        <Field label="Quotation date"><Input type="date" {...bind('quoteDate')} /></Field>
        <Field label="Total amount (₹)" required><Input type="number" min="0" step="0.01" {...bind('amount')} /></Field>
      </FormGrid>
      <FormGrid>
        <Field label="Quotation PDF" required>
          {v.pdf ? <FileChip file={v.pdf} onPreview={preview} onRemove={() => setV((s) => ({ ...s, pdf: null }))} /> : <UploadButton accept="application/pdf,.pdf" label="Choose PDF" onUploaded={([f]) => setV((s) => ({ ...s, pdf: f }))} />}
        </Field>
        <Field label="Supporting Excel (optional)">
          {v.excel ? <FileChip file={v.excel} onRemove={() => setV((s) => ({ ...s, excel: null }))} /> : <UploadButton accept=".xls,.xlsx,.xlsm,.csv,.ods" label="Choose Excel" onUploaded={([f]) => setV((s) => ({ ...s, excel: f }))} />}
        </Field>
      </FormGrid>
      <FormGrid>
        <Field label="Description"><Textarea rows={2} {...bind('description')} placeholder="What changed in this version" /></Field>
        <Field label="Notes"><Textarea rows={2} {...bind('notes')} /></Field>
      </FormGrid>
      <Button type="submit" icon={FileUp} disabled={!v.pdf || !v.quoteNumber || v.amount === ''} loading={busy === 'quote'}>Upload version {nextVersion}</Button>
      {previewEl}
    </form>
  );
}

function ApproveModal({ quote, projectId, onClose }) {
  const { run, busy } = useRun();
  const [v, , bind] = useFields({ approvalDate: todayStr(), approvedAmount: quote?.amount ?? '', notes: '' });
  if (!quote) return null;
  const save = async () => {
    if (await run('approve', ({ post }) => post(`/journey/projects/${projectId}/approval`, { ...v, quote: quote._id }), 'Quotation approval recorded')) onClose();
  };
  return (
    <Modal open onClose={onClose} title={`Customer approved v${quote.version}?`} description="Record the approval only after the customer has confirmed it."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="success" icon={BadgeCheck} loading={busy === 'approve'} onClick={save}>Confirm approval</Button></>}>
      <div className="space-y-4">
        <FormGrid>
          <Field label="Approval date"><Input type="date" {...bind('approvalDate')} /></Field>
          <Field label="Approved amount (₹)" hint={`Quoted ${money(quote.amount)}`}><Input type="number" min="0" {...bind('approvedAmount')} /></Field>
        </FormGrid>
        <Field label="Notes"><Textarea rows={2} {...bind('notes')} /></Field>
      </div>
    </Modal>
  );
}

export default function Estimation({ d }) {
  const { project, assignments, quotes, can } = d;
  const { run, busy } = useRun();
  const [preview, previewEl] = usePreview();
  const [ask, askEl] = useAsk();
  const [approving, setApproving] = useState(null);
  const active = assignments.find((a) => a.status !== 'Reassigned');
  const overdue = active?.dueDate && ['Pending', 'In Progress'].includes(active.status) && new Date(active.dueDate) < new Date(new Date().toDateString());
  const sorted = [...quotes].sort((a, b) => a.version - b.version);

  const setQuote = async (q, status) => {
    let notes;
    if (status !== 'Under Review') {
      notes = await ask({ title: status === 'Rejected' ? `Reject v${q.version}` : `Revision requested for v${q.version}`, label: 'What did the customer say?', required: status === 'Revision Requested', confirmText: status });
      if (notes == null) return;
    }
    run(q._id + status, ({ put }) => put(`/journey/quotes/${q._id}/status`, { status, notes }), `v${q.version}: ${status}`);
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Estimator" icon={Calculator} subtitle={active ? `${active.code} · assigned ${fmtDate(active.assignedDate)} by ${active.assignedBy?.name || '—'}` : 'No estimator assigned yet'} />
        {active ? (
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 p-5">
            <div><p className="text-xs text-slate-500">Estimator</p><p className="font-semibold">{active.estimator?.name}</p></div>
            <div><p className="text-xs text-slate-500">Status</p><StatusBadge value={active.status} /></div>
            <div><p className="text-xs text-slate-500">Priority</p><StatusBadge value={active.priority} /></div>
            <div><p className="text-xs text-slate-500">Expected completion</p><p className={cn('text-sm font-medium', overdue && 'text-red-600')}>{fmtDate(active.dueDate)}{overdue && ' · overdue'}</p></div>
            {active.notes && <p className="w-full text-sm text-slate-600 dark:text-slate-400">“{active.notes}”</p>}
            {can.updateEstimation && (
              <div className="flex gap-2">
                {active.status === 'Pending' && <Button size="sm" icon={Play} loading={busy === 'start'} onClick={() => run('start', ({ put }) => put(`/journey/estimations/${active._id}`, { status: 'In Progress' }), 'Estimation started')}>Start estimation</Button>}
                {active.status === 'In Progress' && !quotes.length && <span className="text-xs text-slate-500">Upload the quotation PDF below to complete the estimation.</span>}
              </div>
            )}
          </div>
        ) : !can.assignEstimator ? <p className="p-5 text-sm text-slate-500">{d.requirement ? 'Waiting for a CRE / Super Admin to assign an estimator.' : 'Customer requirements must be collected first.'}</p> : null}
        {can.assignEstimator && !project.approvedQuote && <AssignEstimator projectId={project._id} current={active} />}
        {assignments.length > 1 && (
          <div className="border-t border-slate-100 px-5 py-3 dark:border-slate-800">
            <p className="mb-2 text-xs font-semibold text-slate-500 uppercase">Assignment history</p>
            <ul className="space-y-1 text-sm">
              {assignments.map((a) => (
                <li key={a._id} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-slate-500">{a.code}</span> {a.estimator?.name} <StatusBadge value={a.status} />
                  <span className="text-xs text-slate-500">assigned {fmtDate(a.assignedDate)} by {a.assignedBy?.name}{a.completedAt ? ` · completed ${fmtDate(a.completedAt)}` : ''}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader title="Quotation versions" icon={FileUp} subtitle={quotes.length ? `${quotes.length} version(s) · never overwritten` : 'No quotation uploaded yet'} />
        {quotes.length ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50/80 dark:bg-slate-800/40"><tr>
                <th className="th">Version</th><th className="th">Quotation no.</th><th className="th">Date</th><th className="th text-right">Amount</th><th className="th text-right">Change</th>
                <th className="th">Status</th><th className="th">Files</th><th className="th">Uploaded</th><th className="th" />
              </tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {[...sorted].reverse().map((q) => {
                  const prev = sorted.find((x) => x.version === q.version - 1);
                  const delta = prev ? q.amount - prev.amount : null;
                  const days = prev ? Math.round((new Date(q.quoteDate) - new Date(prev.quoteDate)) / 864e5) : null;
                  return (
                    <tr key={q._id} className={cn(q.isFinal && 'bg-emerald-50/50 dark:bg-emerald-500/5')}>
                      <td className="td font-semibold">v{q.version}{q.isFinal && <Badge tone="green" className="ml-2"><Star className="size-3" /> Final</Badge>}</td>
                      <td className="td">{q.quoteNumber}<p className="max-w-52 truncate text-xs text-slate-500">{q.description}</p></td>
                      <td className="td">{fmtDate(q.quoteDate)}{days != null && <p className="text-xs text-slate-500">+{days} day(s)</p>}</td>
                      <td className="td text-right font-semibold tabular-nums">{money(q.amount)}</td>
                      <td className={cn('td text-right text-xs tabular-nums', delta < 0 ? 'text-emerald-600' : delta > 0 ? 'text-red-600' : 'text-slate-400')}>{delta == null ? '—' : `${delta > 0 ? '+' : ''}${money(delta)}`}</td>
                      <td className="td"><StatusBadge value={q.status} />{q.reviewNotes && <p className="max-w-48 truncate text-xs text-slate-500" title={q.reviewNotes}>{q.reviewNotes}</p>}</td>
                      <td className="td"><div className="flex flex-col gap-1"><FileChip file={q.pdf} onPreview={preview} />{q.excel && <FileChip file={q.excel} />}</div></td>
                      <td className="td text-xs text-slate-500">{q.uploadedBy?.name}<br />{fmtDate(q.createdAt)}</td>
                      <td className="td">
                        {can.decideQuotation && !['Approved', 'Rejected'].includes(q.status) && (
                          <div className="flex flex-wrap gap-1">
                            {['Submitted', 'Revision Requested'].includes(q.status) && <Button size="xs" variant="soft" icon={Send} loading={busy === q._id + 'Under Review'} onClick={() => setQuote(q, 'Under Review')}>Sent to customer</Button>}
                            {q.status === 'Under Review' && <Button size="xs" variant="success" icon={BadgeCheck} onClick={() => setApproving(q)}>Approved</Button>}
                            {['Submitted', 'Under Review'].includes(q.status) && <Button size="xs" variant="secondary" icon={RotateCcw} onClick={() => setQuote(q, 'Revision Requested')}>Revision</Button>}
                            <Button size="xs" variant="ghost" icon={XCircle} onClick={() => setQuote(q, 'Rejected')}>Reject</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon={FileUp} title="No quotations yet" description={active ? 'The assigned estimator uploads the quotation PDF here.' : 'Assign an estimator first.'} />}
        {quotes.some((q) => q.status === 'Revision Requested') && !project.approvedQuote && (
          <p className="mx-5 mb-4 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300"><AlertTriangle className="size-4" /> The customer asked for a revision — upload a new version.</p>
        )}
        {can.uploadQuotation && <UploadQuote projectId={project._id} nextVersion={(quotes[0]?.version || 0) + 1} />}
        {project.approvedQuote && <p className="flex items-center gap-2 border-t border-slate-100 px-5 py-3 text-sm text-emerald-700 dark:border-slate-800"><CheckCircle2 className="size-4" /> v{project.approvedQuote.version} approved on {fmtDate(project.approvalDate)} for {money(project.approvedAmount)} by {project.approvedBy?.name}</p>}
      </Card>
      {approving && <ApproveModal quote={approving} projectId={project._id} onClose={() => setApproving(null)} />}
      {previewEl}
      {askEl}
    </div>
  );
}
