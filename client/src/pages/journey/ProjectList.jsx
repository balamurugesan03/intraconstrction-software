import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Layers } from 'lucide-react';
import { useApi, useDebounce } from '../../lib/hooks';
import { useAuth } from '../../context/AuthContext';
import { Card, PageHeader, SearchInput, Select, StatusBadge, EmptyState, Progress, Button } from '../../components/ui';
import DataTable from '../../components/data/DataTable';
import { PROJECT_STAGES } from '../../lib/constants';
import { fmtDate, money } from '../../lib/format';
import { StaffSelect } from './shared';

export default function ProjectList() {
  const nav = useNavigate();
  const { role } = useAuth();
  const [q, setQ] = useState('');
  const [sp] = useSearchParams();
  const [f, setF] = useState({ stage: sp.get('stage') || '', cre: '', estimator: '', designer: '', supervisor: '' });
  const [page, setPage] = useState(1);
  const dq = useDebounce(q);
  const params = { q: dq || undefined, page, limit: 25, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) };
  const { data, isLoading } = useApi('/journey/projects', params, { placeholderData: (p) => p });
  const broad = !['Estimator', 'Designer', 'Site Supervisor', 'Site Engineer'].includes(role);
  const set = (k) => (v) => { setF((s) => ({ ...s, [k]: v?.target ? v.target.value : v || '' })); setPage(1); };

  const columns = [
    { key: 'code', label: 'Code', type: 'code' },
    { key: 'name', label: 'Project', render: (r) => <div className="min-w-0"><p className="truncate font-medium text-slate-900 dark:text-white">{r.name}</p><p className="truncate text-xs text-slate-500">{r.client?.name} · {r.lead?.phone}</p></div> },
    { key: 'stage', label: 'Stage', render: (r) => <div className="w-48"><StatusBadge value={r.stage} /><Progress className="mt-1.5" size="sm" showLabel={false} value={Math.round(((r.stageIndex + 1) / PROJECT_STAGES.length) * 100)} /></div> },
    { key: 'cre', label: 'CRE', render: (r) => r.lead?.assignedTo?.name || '—' },
    { key: 'estimator', label: 'Estimator', render: (r) => r.estimator?.name || '—' },
    { key: 'approvedAmount', label: 'Approved', render: (r) => (r.approvedAmount ? money(r.approvedAmount) : '—') },
    { key: 'designTasks', label: 'Designs', render: (r) => (r.designTasks.total ? `${r.designTasks.done}/${r.designTasks.total}` : '—') },
    { key: 'updatedAt', label: 'Updated', render: (r) => fmtDate(r.updatedAt) },
  ];

  return (
    <div>
      <PageHeader title="Design Projects" description="Every customer from requirements to final design — one record per project." actions={<Button variant="secondary" to="/leads">Leads</Button>} />
      <Card className="overflow-hidden">
        <div className="grid gap-2 border-b border-slate-100 p-3 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search customer, phone, code…" className="lg:col-span-2" />
          <Select placeholder="All stages" options={PROJECT_STAGES} value={f.stage} onChange={set('stage')} />
          {broad && <StaffSelect roles={['Customer Relationship Executive', 'Sales Executive']} value={f.cre} onChange={set('cre')} placeholder="Any CRE" />}
          {broad && <StaffSelect roles={['Estimator']} value={f.estimator} onChange={set('estimator')} placeholder="Any estimator" />}
          {broad && <StaffSelect roles={['Designer']} value={f.designer} onChange={set('designer')} placeholder="Any designer" />}
        </div>
        <DataTable columns={columns} rows={data?.items || []} loading={isLoading} onRowClick={(r) => nav(`/design-projects/${r._id}`)}
          page={data?.page} pages={data?.pages} total={data?.total} onPage={setPage}
          empty={<EmptyState icon={Layers} title="No projects" description="A project is created when the CRE saves the customer requirements on a lead." />} />
      </Card>
    </div>
  );
}
