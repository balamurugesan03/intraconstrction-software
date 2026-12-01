import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, LabelList } from 'recharts';
import {
  Target, UserPlus, PhoneCall, Calculator, FileClock, BadgeCheck, Wallet, CalendarClock, CheckCircle2, Ruler, Layers, ListTodo,
  RotateCcw, Star, Trophy, AlertTriangle, CalendarDays,
} from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { Card, CardHeader, PageHeader, StatCard, PageLoader, Input, Select, Button, StatusBadge, EmptyState } from '../../components/ui';
import { PROJECT_STAGES } from '../../lib/constants';
import { fmtDateTime } from '../../lib/format';
import { StaffSelect } from './shared';

// Validated 2-slot palette (dataviz validator: CVD ΔE 31, normal ΔE 34); values are also labelled for contrast.
const C1 = '#3b82f6';
const C2 = '#a67c12';
const axis = { fontSize: 11, fill: '#64748b' };

function Tip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
      <p className="mb-1 font-semibold">{label}</p>
      {payload.map((p) => <p key={p.dataKey} className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: p.color }} />{p.name}: <b>{p.value}</b></p>)}
    </div>
  );
}

export default function CrmDashboard() {
  const [f, setF] = useState({ from: '', to: '', cre: '', estimator: '', designer: '', supervisor: '', stage: '' });
  const params = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
  const { data, isLoading } = useApi('/journey/dashboard', params, { placeholderData: (p) => p });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v?.target ? v.target.value : v || '' }));
  const k = data?.kpis;
  const proj = (stage) => `/design-projects${stage ? `?stage=${encodeURIComponent(stage)}` : ''}`;

  return (
    <div>
      <PageHeader title="Workflow Dashboard" description="Leads, estimations, approvals, site visits and designs at a glance." />
      <Card className="mb-6 grid gap-2 p-3 sm:grid-cols-3 lg:grid-cols-7">
        <Input type="date" value={f.from} onChange={set('from')} title="From" />
        <Input type="date" value={f.to} onChange={set('to')} title="To" />
        <StaffSelect roles={['Customer Relationship Executive', 'Sales Executive']} value={f.cre} onChange={set('cre')} placeholder="Any CRE" />
        <StaffSelect roles={['Estimator']} value={f.estimator} onChange={set('estimator')} placeholder="Any estimator" />
        <StaffSelect roles={['Designer']} value={f.designer} onChange={set('designer')} placeholder="Any designer" />
        <StaffSelect roles={['Site Supervisor', 'Site Engineer']} value={f.supervisor} onChange={set('supervisor')} placeholder="Any supervisor" />
        <div className="flex gap-2"><Select placeholder="Any stage" options={PROJECT_STAGES} value={f.stage} onChange={set('stage')} />
          {Object.values(f).some(Boolean) && <Button variant="ghost" onClick={() => setF({ from: '', to: '', cre: '', estimator: '', designer: '', supervisor: '', stage: '' })}>Clear</Button>}</div>
      </Card>
      {isLoading || !k ? <PageLoader /> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <StatCard label="Total leads" value={k.totalLeads} icon={Target} to="/leads" />
            <StatCard label="New leads" value={k.newLeads} icon={UserPlus} tone="blue" to="/leads?status=New Lead" />
            <StatCard label="Follow-ups due" value={k.followUpsDue} icon={PhoneCall} tone={k.followUpsDue ? 'amber' : 'slate'} to="/crm/activities?status=Open" />
            <StatCard label="Estimator assignments" value={k.estimatorAssignments} icon={Calculator} tone="cyan" hint={k.overdueEstimations ? `${k.overdueEstimations} overdue` : undefined} to={proj('Estimation Preparation')} />
            <StatCard label="Pending quotations" value={k.pendingQuotations} icon={FileClock} tone="amber" to={proj()} />
            <StatCard label="Quotations approved" value={k.quotationsApproved} icon={BadgeCheck} tone="green" />
            <StatCard label="Advance payments pending" value={k.advancePending} icon={Wallet} tone={k.advancePending ? 'red' : 'slate'} to={proj('Advance Payment Confirmation')} />
            <StatCard label="Site visits scheduled" value={k.visitsScheduled} icon={CalendarClock} tone="blue" />
            <StatCard label="Site visits completed" value={k.visitsCompleted} icon={CheckCircle2} tone="green" />
            <StatCard label="Pending measurements" value={k.pendingMeasurements} icon={Ruler} tone="amber" to={proj('Site Measurement Collection')} />
            <StatCard label="Active design projects" value={k.activeDesign} icon={Layers} tone="violet" />
            <StatCard label="Pending design tasks" value={k.pendingDesignTasks} icon={ListTodo} tone="blue" hint={k.overdueTasks ? `${k.overdueTasks} overdue` : undefined} />
            <StatCard label="Designs under revision" value={k.designsUnderRevision} icon={RotateCcw} tone={k.designsUnderRevision ? 'red' : 'slate'} />
            <StatCard label="Approved designs" value={k.approvedDesigns} icon={Star} tone="green" />
            <StatCard label="Completed projects" value={k.completed} icon={Trophy} tone="green" to={proj('Project Completion')} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Projects by stage" subtitle="Where every project is right now" />
              <div className="h-[460px] p-4">
                <ResponsiveContainer>
                  <BarChart data={data.charts.stages} layout="vertical" margin={{ left: 8, right: 28 }}>
                    <CartesianGrid horizontal={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                    <XAxis type="number" allowDecimals={false} tick={axis} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="stage" width={170} tick={axis} axisLine={false} tickLine={false} interval={0} />
                    <Tooltip content={<Tip />} cursor={{ fill: 'rgba(148,163,184,.12)' }} />
                    <Bar dataKey="count" name="Projects" fill={C1} radius={[0, 4, 4, 0]} barSize={14}>
                      <LabelList dataKey="count" position="right" style={{ fontSize: 11, fill: '#475569' }} formatter={(v) => (v ? v : '')} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <div className="space-y-6">
              <Card>
                <CardHeader title="Leads vs converted" subtitle="By month (last 6 months)" />
                <div className="h-56 p-4">
                  {data.charts.monthly.length ? (
                    <ResponsiveContainer>
                      <BarChart data={data.charts.monthly} barGap={2}>
                        <CartesianGrid vertical={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                        <XAxis dataKey="month" tick={axis} axisLine={false} tickLine={false} />
                        <YAxis allowDecimals={false} tick={axis} axisLine={false} tickLine={false} width={28} />
                        <Tooltip content={<Tip />} cursor={{ fill: 'rgba(148,163,184,.12)' }} />
                        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="leads" name="Leads" fill={C1} radius={[4, 4, 0, 0]} barSize={18}><LabelList dataKey="leads" position="top" style={{ fontSize: 11, fill: '#475569' }} /></Bar>
                        <Bar dataKey="converted" name="Converted" fill={C2} radius={[4, 4, 0, 0]} barSize={18}><LabelList dataKey="converted" position="top" style={{ fontSize: 11, fill: '#475569' }} /></Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  ) : <EmptyState title="No leads in range" />}
                </div>
              </Card>
              <Card>
                <CardHeader title="Design tasks by status" />
                <div className="h-48 p-4">
                  <ResponsiveContainer>
                    <BarChart data={data.charts.taskStatus}>
                      <CartesianGrid vertical={false} stroke="#e2e8f0" strokeDasharray="3 3" />
                      <XAxis dataKey="status" tick={axis} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={axis} axisLine={false} tickLine={false} width={28} />
                      <Tooltip content={<Tip />} cursor={{ fill: 'rgba(148,163,184,.12)' }} />
                      <Bar dataKey="count" name="Tasks" fill={C1} radius={[4, 4, 0, 0]} barSize={28}><LabelList dataKey="count" position="top" style={{ fontSize: 11, fill: '#475569' }} /></Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Upcoming follow-ups" subtitle="Due within 7 days" icon={CalendarDays} />
              {data.upcomingFollowUps.length ? (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.upcomingFollowUps.map((l) => {
                    const late = new Date(l.followUpDate) < new Date();
                    return (
                      <li key={l._id}><Link to={`/leads/${l._id}?tab=followups`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{l.name} <span className="text-xs text-slate-500">{l.phone}</span></p><p className="text-xs text-slate-500">{l.assignedTo?.name || 'Unassigned'}</p></div>
                        <StatusBadge value={l.status} />
                        <span className={late ? 'flex items-center gap-1 text-xs font-medium text-red-600' : 'text-xs text-slate-500'}>{late && <AlertTriangle className="size-3" />}{fmtDateTime(l.followUpDate)}</span>
                      </Link></li>
                    );
                  })}
                </ul>
              ) : <EmptyState icon={CalendarDays} title="No follow-ups due" />}
            </Card>
            <Card>
              <CardHeader title="Designer workload" subtitle="Open room tasks per designer" />
              {data.charts.designerLoad.length ? (
                <table className="w-full"><tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.charts.designerLoad.map((x) => <tr key={x.name}><td className="td">{x.name}</td><td className="td text-right font-semibold tabular-nums">{x.count}</td></tr>)}
                </tbody></table>
              ) : <EmptyState title="No open design tasks" />}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
