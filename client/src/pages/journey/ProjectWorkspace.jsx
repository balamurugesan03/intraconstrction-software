import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  LayoutDashboard, ClipboardList, Calculator, Wallet, MapPin, Ruler, Palette, FolderOpen, History, Phone, Flag, CheckCircle2, ArrowRight,
} from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { Card, CardHeader, PageHeader, PageLoader, Tabs, StatusBadge, Button, KeyValue, EmptyState, Field, Select, Textarea, useConfirm } from '../../components/ui';
import { PROJECT_STAGES } from '../../lib/constants';
import { fmtDate, fmtDateTime, money } from '../../lib/format';
import { StageStepper, Timeline, useRun } from './shared';
import { RequirementsForm } from './LeadDetail';
import Estimation from './tabs/Estimation';
import Payment from './tabs/Payment';
import SiteVisits from './tabs/SiteVisits';
import Measurements from './tabs/Measurements';
import Designs from './tabs/Designs';
import Documents from './tabs/Documents';

/** What should happen next, for the banner on the overview. */
function nextStep(d) {
  const s = d.project.stage;
  const map = {
    'Requirement Collection': 'Collect the customer requirements',
    'Estimator Assignment': 'CRE / Super Admin: assign an estimator',
    'Estimation Preparation': 'Estimator: prepare the quotation in Excel and upload the PDF',
    'Quotation Upload': 'CRE: share the quotation with the customer and mark it “Sent to customer”',
    'Customer Review': 'CRE: record the customer’s decision (approve / revision / reject)',
    'Quotation Approval': 'Record the advance payment',
    'Advance Payment Confirmation': d.payments.some((p) => p.status !== 'Verified') ? 'Accounts: verify the recorded advance payment' : 'CRE: record the advance payment received',
    'Site Visit Assignment': 'CRE / Super Admin: assign the site visit team',
    'Site Measurement Collection': 'Site team: collect room-wise measurements and photos',
    'Shared Measurement Access': 'Manager: assign rooms to designers',
    'Room-wise Designer Assignment': 'Designers: upload the room designs',
    'Design Upload': 'Manager: review the uploaded designs',
    'Design Review': 'Manager: approve, request a revision or mark final',
    'Design Revision': 'Designers: upload the revised version',
    'Final Design Approval': 'Manager: mark the project complete',
    'Project Completion': 'Project completed',
  };
  return map[s] || '';
}

function Overview({ d }) {
  const { project, requirement, assignments, payments, siteVisits, tasks, rooms, can } = d;
  const { run, busy } = useRun();
  const confirm = useConfirm();
  const [ov, setOv] = useState({ stage: project.stage, reason: '' });
  const est = assignments.find((a) => a.status !== 'Reassigned');
  const verified = payments.filter((p) => p.status === 'Verified').reduce((s, p) => s + p.amount, 0);
  const lead = project.lead || {};

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Current stage</p>
            <p className="text-lg font-bold text-brand-700 dark:text-brand-300">{project.stage}</p>
          </div>
          {nextStep(d) && <p className="flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:bg-brand-500/10 dark:text-brand-200"><Flag className="size-4" /> Next: {nextStep(d)}</p>}
        </div>
        <StageStepper stage={project.stage} />
        {can.complete && (
          <div className="mt-4 flex justify-end">
            <Button variant="success" icon={CheckCircle2} loading={busy === 'done'} onClick={async () => {
              if (await confirm({ title: 'Mark project complete?', message: 'All room designs are finalized.', confirmText: 'Complete project', danger: false })) run('done', ({ post }) => post(`/journey/projects/${project._id}/complete`), 'Project completed');
            }}>Mark project complete</Button>
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Project" icon={LayoutDashboard} />
          <div className="p-5">
            <KeyValue cols={3} items={[
              { label: 'Customer', value: project.client?.name }, { label: 'Phone', value: project.client?.phone }, { label: 'Lead', value: <Link className="text-brand-700 hover:underline" to={`/leads/${lead._id}`}>{lead.code} · {lead.status}</Link> },
              { label: 'CRE', value: lead.assignedTo?.name }, { label: 'Estimator', value: est?.estimator?.name }, { label: 'Property', value: [lead.propertyType, project.projectType].filter(Boolean).join(' · ') },
              { label: 'Approved amount', value: project.approvedAmount ? money(project.approvedAmount) : '—' }, { label: 'Advance verified', value: money(verified) }, { label: 'Site visits', value: siteVisits.length },
              { label: 'Rooms', value: `${rooms.filter((r) => r.measuredAt).length}/${rooms.length} measured` }, { label: 'Design tasks', value: `${tasks.filter((t) => t.status === 'Completed').length}/${tasks.length} completed` }, { label: 'Created', value: fmtDate(project.createdAt) },
            ]} />
            {project.siteAddress && <p className="mt-4 text-sm"><span className="text-xs font-medium text-slate-500">Site address · </span>{project.siteAddress}</p>}
            {requirement?.summary && <p className="mt-2 text-sm"><span className="text-xs font-medium text-slate-500">Requirement · </span>{requirement.summary}</p>}
          </div>
        </Card>
        <Card>
          <CardHeader title="Stage history" icon={History} />
          <ol className="max-h-80 space-y-2 overflow-y-auto p-5 text-sm">
            {[...(project.stageHistory || [])].reverse().map((h) => (
              <li key={h._id}>
                <p className="font-medium">{h.stage}{h.override && <span className="ml-1 text-xs text-red-600">(override)</span>}</p>
                <p className="text-xs text-slate-500">{h.by?.name || 'System'} · {fmtDateTime(h.at)}{h.reason ? ` · “${h.reason}”` : ''}</p>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {can.overrideStage && (
        <Card>
          <CardHeader title="Override workflow stage" subtitle="Super Admin only · a reason is mandatory and is kept in the history" icon={Flag} />
          <form className="grid gap-4 p-5 sm:grid-cols-3" onSubmit={async (e) => {
            e.preventDefault();
            if (!(await confirm({ title: `Move project to “${ov.stage}”?`, message: 'This skips the normal workflow checks.', confirmText: 'Override' }))) return;
            if (await run('ov', ({ post }) => post(`/journey/projects/${project._id}/stage`, ov), 'Stage overridden')) setOv((s) => ({ ...s, reason: '' }));
          }}>
            <Field label="Stage"><Select options={PROJECT_STAGES} value={ov.stage} onChange={(e) => setOv((s) => ({ ...s, stage: e.target.value }))} /></Field>
            <Field label="Reason" required className="sm:col-span-2"><Textarea rows={1} value={ov.reason} onChange={(e) => setOv((s) => ({ ...s, reason: e.target.value }))} /></Field>
            <div className="sm:col-span-3"><Button type="submit" variant="danger" disabled={ov.reason.trim().length < 5 || ov.stage === project.stage} loading={busy === 'ov'}>Override stage</Button></div>
          </form>
        </Card>
      )}
    </div>
  );
}

function TimelineTab({ id }) {
  const { data, isLoading } = useApi(`/journey/projects/${id}/timeline`);
  if (isLoading) return <PageLoader />;
  return <Card className="p-6"><Timeline items={data?.items || []} /></Card>;
}

export default function ProjectWorkspace() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'overview';
  const { data: d, isLoading, error } = useApi(`/journey/projects/${id}`, undefined, { retry: false });
  if (isLoading) return <PageLoader />;
  if (!d) return <EmptyState title="Project not available" description={error?.response?.data?.message || 'It may not be assigned to you.'} action={<Button to="/design-projects">Back to projects</Button>} />;
  const { project, can } = d;

  const tabs = [
    { value: 'overview', label: 'Overview', icon: LayoutDashboard },
    { value: 'requirements', label: 'Requirements', icon: ClipboardList },
    { value: 'estimation', label: 'Estimation & Quotes', icon: Calculator, count: d.quotes.length || undefined },
    { value: 'payment', label: 'Approval & Advance', icon: Wallet, count: d.payments.length || undefined },
    { value: 'visits', label: 'Site Visits', icon: MapPin, count: d.siteVisits.length || undefined },
    { value: 'measurements', label: 'Measurements', icon: Ruler },
    { value: 'designs', label: 'Designs', icon: Palette, count: d.tasks.length || undefined },
    { value: 'documents', label: 'Documents', icon: FolderOpen },
    { value: 'timeline', label: 'Activity', icon: History },
  ];
  const T = {
    overview: <Overview d={d} />,
    requirements: d.requirement || can.editRequirements ? <RequirementsForm lead={project.lead} requirement={d.requirement} editable={can.editRequirements} /> : <Card><EmptyState title="No requirements" /></Card>,
    estimation: <Estimation d={d} />,
    payment: <Payment d={d} />,
    visits: <SiteVisits d={d} />,
    measurements: <Measurements d={d} />,
    designs: <Designs d={d} />,
    documents: <Documents d={d} />,
    timeline: <TimelineTab id={id} />,
  };

  return (
    <div>
      <PageHeader title={project.name} breadcrumbs={[{ label: 'Design Projects', to: '/design-projects' }, { label: project.code }]}
        description={[project.client?.name, project.siteAddress].filter(Boolean).join(' · ')}
        actions={<>
          <StatusBadge value={project.stage} />
          {project.client?.phone && <Button size="sm" variant="secondary" icon={Phone} onClick={() => (window.location.href = `tel:${project.client.phone}`)}>Call</Button>}
          <Button size="sm" variant="ghost" to={`/leads/${project.lead?._id}`}>Lead <ArrowRight className="size-4" /></Button>
        </>} />
      <Tabs tabs={tabs} value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} className="mb-6" />
      {T[tab] || T.overview}
    </div>
  );
}
