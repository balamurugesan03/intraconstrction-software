import { BadgeCheck, Wallet, ShieldCheck, ShieldAlert, Save, CheckCircle2 } from 'lucide-react';
import { Card, CardHeader, Button, Field, Input, Textarea, Select, StatusBadge, KeyValue, EmptyState, Progress, useConfirm } from '../../../components/ui';
import { PAYMENT_MODES } from '../../../lib/constants';
import { fmtDate, money } from '../../../lib/format';
import { useRun, usePreview, UploadButton, FileChip, useFields, FormGrid } from '../shared';

function RecordPayment({ projectId }) {
  const { run, busy } = useRun();
  const [preview, previewEl] = usePreview();
  const blank = { amount: '', date: new Date().toISOString().slice(0, 10), method: 'Bank Transfer', reference: '', status: 'Paid', notes: '', receipt: null };
  const [v, setV, bind] = useFields(blank);
  const submit = async (e) => {
    e.preventDefault();
    if (await run('pay', ({ post }) => post(`/journey/projects/${projectId}/payments`, v), 'Advance payment recorded — awaiting verification')) setV(blank);
  };
  return (
    <form onSubmit={submit} className="space-y-4 border-t border-slate-100 p-5 dark:border-slate-800">
      <p className="text-sm font-semibold">Record advance payment</p>
      <FormGrid cols={3}>
        <Field label="Amount (₹)" required><Input type="number" min="1" step="0.01" {...bind('amount')} /></Field>
        <Field label="Payment date"><Input type="date" {...bind('date')} /></Field>
        <Field label="Payment method"><Select options={PAYMENT_MODES} {...bind('method')} /></Field>
        <Field label="Transaction reference"><Input {...bind('reference')} placeholder="UTR / cheque no." /></Field>
        <Field label="Status" hint="Verification is done separately by an authorised user"><Select options={['Pending', 'Partially Paid', 'Paid']} {...bind('status')} /></Field>
        <Field label="Receipt">
          {v.receipt ? <FileChip file={v.receipt} onPreview={preview} onRemove={() => setV((s) => ({ ...s, receipt: null }))} /> : <UploadButton accept="image/*,application/pdf" label="Upload receipt" onUploaded={([f]) => setV((s) => ({ ...s, receipt: f }))} />}
        </Field>
      </FormGrid>
      <Field label="Payment notes"><Textarea rows={2} {...bind('notes')} /></Field>
      <Button type="submit" icon={Save} disabled={!v.amount} loading={busy === 'pay'}>Record payment</Button>
      {previewEl}
    </form>
  );
}

export default function Payment({ d }) {
  const { project, payments, gate, can } = d;
  const { run, busy } = useRun();
  const confirm = useConfirm();
  const [preview, previewEl] = usePreview();
  const pct = gate.required ? Math.min(100, Math.round((gate.verified / gate.required) * 100)) : gate.verified > 0 ? 100 : 0;

  const verify = async (p) => {
    if (!(await confirm({ title: `Verify ${p.code}?`, message: `Confirm that ${money(p.amount)} (${p.method}${p.reference ? ` · ${p.reference}` : ''}) has actually been received. A finance receipt will be created.`, confirmText: 'Verify payment', danger: false }))) return;
    run(p._id, ({ post }) => post(`/journey/payments/${p._id}/verify`), 'Payment verified');
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Quotation approval" icon={BadgeCheck} />
          <div className="p-5">
            {project.approvedQuote ? (
              <KeyValue items={[
                { label: 'Approved quotation', value: `v${project.approvedQuote.version} · ${project.approvedQuote.quoteNumber}` },
                { label: 'Approval date', value: fmtDate(project.approvalDate) },
                { label: 'Quoted amount', value: money(project.approvedQuote.amount) },
                { label: 'Approved amount', value: money(project.approvedAmount) },
                { label: 'Recorded by', value: project.approvedBy?.name },
                { label: 'Notes', value: project.approvalNotes },
              ]} />
            ) : <p className="text-sm text-slate-500">Not approved yet. Record the customer’s approval from the Estimation tab (the quotation must be “Under Review”).</p>}
          </div>
        </Card>
        <Card>
          <CardHeader title="Site visit condition" icon={gate.ok ? ShieldCheck : ShieldAlert} subtitle="Configured by the Super Admin (Settings → Workflow rules)" />
          <div className="space-y-3 p-5">
            <div className="flex justify-between text-sm"><span className="text-slate-500">Verified advance</span><b>{money(gate.verified)}</b></div>
            <div className="flex justify-between text-sm"><span className="text-slate-500">Required ({gate.rules.minAdvancePercent}% of approved)</span><b>{money(gate.required)}</b></div>
            <Progress value={pct} tone={gate.ok ? 'bg-emerald-500' : 'bg-amber-500'} />
            {gate.ok
              ? <p className="flex items-center gap-2 text-sm font-medium text-emerald-700"><CheckCircle2 className="size-4" /> Site visit can be assigned</p>
              : <ul className="list-inside list-disc text-sm text-amber-700 dark:text-amber-400">{gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Advance payments" icon={Wallet} subtitle="Recorded payments stay unverified until an authorised user confirms them" />
        {payments.length ? (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50/80 dark:bg-slate-800/40"><tr>
                <th className="th">Code</th><th className="th">Date</th><th className="th text-right">Amount</th><th className="th">Method</th><th className="th">Reference</th>
                <th className="th">Receipt</th><th className="th">Status</th><th className="th">Recorded / verified</th><th className="th" />
              </tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map((p) => (
                  <tr key={p._id}>
                    <td className="td font-mono text-xs">{p.code}</td>
                    <td className="td">{fmtDate(p.date)}</td>
                    <td className="td text-right font-semibold tabular-nums">{money(p.amount)}</td>
                    <td className="td">{p.method}</td>
                    <td className="td">{p.reference || '—'}</td>
                    <td className="td">{p.receipt ? <FileChip file={p.receipt} onPreview={preview} /> : '—'}</td>
                    <td className="td"><StatusBadge value={p.status} /></td>
                    <td className="td text-xs text-slate-500">{p.recordedBy?.name}{p.verifiedBy && <><br />✔ {p.verifiedBy.name} · {fmtDate(p.verifiedAt)}</>}</td>
                    <td className="td">{can.verifyPayment && p.status !== 'Verified' && <Button size="xs" variant="success" icon={ShieldCheck} loading={busy === p._id} onClick={() => verify(p)}>Verify</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <EmptyState icon={Wallet} title="No advance recorded" description={project.approvedQuote ? 'Record the advance once the customer pays.' : 'Available after quotation approval.'} />}
        {can.recordPayment && <RecordPayment projectId={project._id} />}
      </Card>
      {previewEl}
    </div>
  );
}
