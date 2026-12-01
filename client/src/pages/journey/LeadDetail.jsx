import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Phone, MessageCircle, Mail, MapPin, Pencil, ClipboardList, MessageSquare, History, Layers, XCircle, RotateCcw, Save, ArrowRight, CalendarDays } from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { useAuth } from '../../context/AuthContext';
import { Card, CardHeader, PageHeader, PageLoader, Tabs, StatusBadge, Button, Drawer, KeyValue, Field, Input, Textarea, Select, EmptyState, Badge, useConfirm } from '../../components/ui';
import ResourceForm from '../../components/data/ResourceForm';
import { leads as leadConfig } from '../../config/resources';
import { CALL_STATUS, CUSTOMER_RESPONSE, ACTIVITY_TYPES, LEAD_CLOSED } from '../../lib/constants';
import { fmtDate, fmtDateTime, money, cn } from '../../lib/format';
import { useRun, usePreview, PhotoGrid, Timeline, useFields, FormGrid } from './shared';

const waLink = (n = '') => `https://wa.me/${String(n).replace(/\D/g, '').replace(/^(\d{10})$/, '91$1')}`;

function FollowUps({ lead, items, can }) {
  const { run, busy } = useRun();
  const blank = { type: 'Call', callStatus: 'Connected', customerResponse: '', subject: '', outcome: '', nextFollowUp: '', nextAction: '' };
  const [v, setV, bind] = useFields(blank);
  const submit = async (e) => {
    e.preventDefault();
    const ok = await run('fu', ({ post }) => post('/activities', {
      ...v, lead: lead._id, subject: v.subject || `${v.type}${v.callStatus ? ` · ${v.callStatus}` : ''}`, date: new Date().toISOString(),
      nextFollowUp: v.nextFollowUp || undefined, customerResponse: v.customerResponse || undefined, callStatus: v.type === 'Call' ? v.callStatus : undefined,
    }), 'Follow-up saved');
    if (ok) setV(blank);
  };
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      {can.followUp && !LEAD_CLOSED.includes(lead.status) && (
        <Card className="h-fit lg:col-span-2">
          <CardHeader title="Log follow-up" icon={MessageSquare} subtitle="Every call is kept in the history" />
          <form onSubmit={submit} className="space-y-4 p-5">
            <FormGrid>
              <Field label="Type"><Select options={ACTIVITY_TYPES} {...bind('type')} /></Field>
              {v.type === 'Call' && <Field label="Call status"><Select options={CALL_STATUS} {...bind('callStatus')} /></Field>}
              <Field label="Customer response"><Select placeholder="—" options={CUSTOMER_RESPONSE} {...bind('customerResponse')} /></Field>
              <Field label="Next follow-up"><Input type="datetime-local" {...bind('nextFollowUp')} /></Field>
            </FormGrid>
            <Field label="Subject"><Input placeholder="e.g. Discussed kitchen layout" {...bind('subject')} /></Field>
            <Field label="Discussion notes"><Textarea rows={3} {...bind('outcome')} /></Field>
            <Field label="Next action"><Input placeholder="e.g. Share reference images" {...bind('nextAction')} /></Field>
            <Button type="submit" loading={busy === 'fu'} icon={Save} className="w-full">Save follow-up</Button>
          </form>
        </Card>
      )}
      <Card className={cn(can.followUp && !LEAD_CLOSED.includes(lead.status) ? 'lg:col-span-3' : 'lg:col-span-5')}>
        <CardHeader title="Follow-up history" subtitle={`${items.length} interaction(s)`} icon={History} />
        {items.length ? (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((a) => (
              <li key={a._id} className="px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge value={a.type} />
                  {a.callStatus && <StatusBadge value={a.callStatus} />}
                  {a.customerResponse && <Badge tone="violet">{a.customerResponse}</Badge>}
                  <span className="ml-auto text-xs text-slate-500">{fmtDateTime(a.date)} · {a.by?.name || '—'}</span>
                </div>
                <p className="mt-1.5 text-sm font-medium">{a.subject}</p>
                {a.outcome && <p className="mt-0.5 text-sm whitespace-pre-line text-slate-600 dark:text-slate-400">{a.outcome}</p>}
                {a.nextFollowUp && (
                  <p className={cn('mt-1 flex items-center gap-1 text-xs', a.status === 'Open' ? 'font-medium text-amber-700' : 'text-slate-400')}>
                    <CalendarDays className="size-3.5" /> Next: {fmtDateTime(a.nextFollowUp)}{a.nextAction ? ` · ${a.nextAction}` : ''}{a.status !== 'Open' ? ' (done)' : ''}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : <EmptyState icon={MessageSquare} title="No follow-ups yet" description="Log the first call with the customer." />}
      </Card>
    </div>
  );
}

const REQ_FIELDS = [
  ['summary', 'Customer requirements (summary)', 'textarea', 2],
  ['bedrooms', 'Number of bedrooms', 'number'],
  ['designStyle', 'Preferred design style', 'text'],
  ['kitchen', 'Kitchen requirements', 'textarea'],
  ['livingRoom', 'Living room requirements', 'textarea'],
  ['dining', 'Dining area', 'textarea'],
  ['bathrooms', 'Bathroom requirements', 'textarea'],
  ['wardrobes', 'Wardrobe requirements', 'textarea'],
  ['ceiling', 'Ceiling requirements', 'textarea'],
  ['furniture', 'Furniture requirements', 'textarea'],
  ['materials', 'Material preferences', 'textarea'],
  ['budgetMin', 'Budget from (₹)', 'number'],
  ['budgetMax', 'Budget to (₹)', 'number'],
  ['additional', 'Additional requirements', 'textarea', 2],
];

export function RequirementsForm({ lead, requirement, editable, onSaved }) {
  const { run, busy } = useRun();
  const [preview, previewEl] = usePreview();
  const init = () => Object.fromEntries([...REQ_FIELDS.map(([k]) => [k, requirement?.[k] ?? '']), ['floorPlans', requirement?.floorPlans || []], ['attachments', requirement?.attachments || []]]);
  const [v, setV, bind] = useFields(init);
  useEffect(() => setV(init()), [requirement?._id, requirement?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (e) => {
    e.preventDefault();
    const res = await run('req', ({ put }) => put(`/journey/leads/${lead._id}/requirements`, v), requirement ? 'Requirements updated' : 'Requirements saved — project created');
    if (res && onSaved) onSaved(res);
  };
  return (
    <Card>
      <CardHeader title="Customer requirements" icon={ClipboardList}
        subtitle={requirement ? `Collected by ${requirement.collectedBy?.name || '—'} · last updated ${fmtDateTime(requirement.updatedAt)}${requirement.updatedBy ? ` by ${requirement.updatedBy.name}` : ''}` : 'Saving creates the customer project and opens estimator assignment'} />
      <form onSubmit={save} className="space-y-4 p-5">
        <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
          {REQ_FIELDS.map(([k, label, type, span]) => (
            <Field key={k} label={label} className={span === 2 ? 'sm:col-span-2' : ''}>
              {type === 'textarea' ? <Textarea rows={2} {...bind(k)} /> : <Input type={type} min={type === 'number' ? 0 : undefined} {...bind(k)} />}
            </Field>
          ))}
        </fieldset>
        <Field label="Property floor plan(s)">
          <PhotoGrid value={v.floorPlans} editable={editable} onPreview={preview} onChange={(x) => setV((s) => ({ ...s, floorPlans: x }))} label="Upload floor plan" />
        </Field>
        <Field label="Other documents (PDF, images, Word, Excel)">
          <PhotoGrid value={v.attachments} editable={editable} onPreview={preview} accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" onChange={(x) => setV((s) => ({ ...s, attachments: x }))} label="Upload documents" />
        </Field>
        {editable && <div className="flex justify-end"><Button type="submit" icon={Save} loading={busy === 'req'}>{requirement ? 'Save changes' : 'Save requirements'}</Button></div>}
      </form>
      {previewEl}
    </Card>
  );
}

export default function LeadDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'overview';
  const { can: canModule } = useAuth();
  const confirm = useConfirm();
  const { run } = useRun();
  const [editing, setEditing] = useState(false);
  const [preview, previewEl] = usePreview();
  const { data, isLoading, refetch } = useApi(`/journey/leads/${id}`);
  if (isLoading) return <PageLoader />;
  if (!data) return <EmptyState title="Lead not found" />;
  const { lead, requirement, followUps, timeline, can } = data;

  const saveLead = async (payload) => {
    if (await run('lead', ({ put }) => put(`/leads/${lead._id}`, payload), 'Lead updated')) setEditing(false);
  };
  const markLost = async () => {
    if (!(await confirm({ title: 'Mark lead as lost?', message: 'Follow-up reminders stop for this lead. You can reopen it later.', confirmText: 'Mark lost' }))) return;
    run('lost', ({ put }) => put(`/leads/${lead._id}`, { status: 'Lost' }), 'Lead marked lost');
  };

  const tabs = [
    { value: 'overview', label: 'Overview', icon: Phone },
    { value: 'followups', label: 'Follow-ups', icon: MessageSquare, count: followUps.length },
    { value: 'requirements', label: 'Requirements', icon: ClipboardList },
    { value: 'timeline', label: 'Activity', icon: History, count: timeline.length },
  ];

  return (
    <div>
      <PageHeader title={lead.name} breadcrumbs={[{ label: 'Leads', to: '/leads' }, { label: lead.code }]}
        description={[lead.propertyType, lead.projectType, lead.location].filter(Boolean).join(' · ')}
        actions={<>
          <StatusBadge value={lead.status} />
          {lead.project && canModule('journey', 'menu') && <Button variant="soft" icon={Layers} to={`/design-projects/${lead.project._id}`}>Open project <ArrowRight className="size-4" /></Button>}
          {can.edit && <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>}
          {can.edit && lead.status !== 'Lost' && lead.status !== 'Converted' && <Button variant="ghost" icon={XCircle} onClick={markLost}>Lost</Button>}
          {can.edit && lead.status === 'Lost' && <Button variant="ghost" icon={RotateCcw} onClick={() => run('re', ({ put }) => put(`/leads/${lead._id}`, { status: 'Contacted' }), 'Lead reopened')}>Reopen</Button>}
        </>} />

      <div className="mb-5 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={Phone} onClick={() => (window.location.href = `tel:${lead.phone}`)}>{lead.phone}</Button>
        {lead.whatsapp && <Button size="sm" variant="secondary" icon={MessageCircle} onClick={() => window.open(waLink(lead.whatsapp), '_blank', 'noopener')}>WhatsApp</Button>}
        {lead.email && <Button size="sm" variant="secondary" icon={Mail} onClick={() => (window.location.href = `mailto:${lead.email}`)}>{lead.email}</Button>}
      </div>

      <Tabs tabs={tabs} value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} className="mb-6" />

      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Lead details" icon={MapPin} />
            <div className="space-y-5 p-5">
              <KeyValue cols={3} items={[
                { label: 'Phone', value: lead.phone }, { label: 'WhatsApp', value: lead.whatsapp }, { label: 'Email', value: lead.email },
                { label: 'Project type', value: lead.projectType }, { label: 'Property type', value: lead.propertyType }, { label: 'Location', value: lead.location },
                { label: 'Lead source', value: lead.source }, { label: 'Budget', value: lead.budget ? money(lead.budget) : '—' }, { label: 'CRE / owner', value: lead.assignedTo?.name },
                { label: 'Next follow-up', value: lead.followUpDate ? fmtDateTime(lead.followUpDate) : '—' }, { label: 'Created', value: fmtDate(lead.createdAt) },
                { label: 'Project', value: lead.project ? `${lead.project.code} · ${lead.project.stage}` : 'Created when requirements are saved' },
              ]} />
              {lead.siteAddress && <div><p className="text-xs font-medium text-slate-500">Site address</p><p className="mt-1 text-sm whitespace-pre-line">{lead.siteAddress}</p></div>}
              {lead.requirement && <div><p className="text-xs font-medium text-slate-500">Customer requirement</p><p className="mt-1 text-sm whitespace-pre-line">{lead.requirement}</p></div>}
              {lead.notes && <div><p className="text-xs font-medium text-slate-500">Notes</p><p className="mt-1 text-sm whitespace-pre-line">{lead.notes}</p></div>}
              {lead.lostReason && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10">Lost: {lead.lostReason}</p>}
            </div>
          </Card>
          <Card>
            <CardHeader title="Floor plan & reference images" />
            <div className="space-y-4 p-5">
              <div><p className="label">Floor plans</p><PhotoGrid value={lead.floorPlans} onPreview={preview} /></div>
              <div><p className="label">Reference images</p><PhotoGrid value={lead.referenceImages} onPreview={preview} /></div>
            </div>
          </Card>
        </div>
      )}
      {tab === 'followups' && <FollowUps lead={lead} items={followUps} can={can} />}
      {tab === 'requirements' && <RequirementsForm lead={lead} requirement={requirement} editable={can.requirements && lead.status !== 'Lost'} onSaved={() => refetch()} />}
      {tab === 'timeline' && <Card className="p-6"><Timeline items={timeline} /></Card>}

      <Drawer open={editing} onClose={() => setEditing(false)} title={`Edit ${lead.code}`}
        footer={<><Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button><Button type="submit" form="lead-form">Save</Button></>}>
        {editing && <ResourceForm id="lead-form" fields={leadConfig.fields} record={lead} onSubmit={saveLead} />}
      </Drawer>
      {previewEl}
    </div>
  );
}
