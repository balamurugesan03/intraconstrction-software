import { Link } from 'react-router-dom';
import { MapPin, Palette, Calculator, CalendarDays, ChevronRight, Navigation, AlertTriangle } from 'lucide-react';
import { useApi } from '../../lib/hooks';
import { useAuth } from '../../context/AuthContext';
import { Card, CardHeader, PageLoader, StatusBadge, EmptyState, StatCard, Badge } from '../../components/ui';
import { fmtDate, cn } from '../../lib/format';

const today0 = () => new Date(new Date().toDateString());
const late = (d, done) => d && !done && new Date(d) < today0();

/** Mobile-first home for estimators, designers and supervisors: only what is assigned to them. */
export default function MyWork() {
  const { user } = useAuth();
  const { data, isLoading } = useApi('/journey/my-work', undefined, { refetchInterval: 60_000 });
  if (isLoading || !data) return <PageLoader />;
  const { estimations, siteVisits, designTasks, stats } = data;
  const openVisits = siteVisits.filter((v) => !['Completed', 'Cancelled'].includes(v.status));
  const openTasks = designTasks.filter((t) => t.status !== 'Completed');
  const openEst = estimations.filter((e) => ['Pending', 'In Progress'].includes(e.status));
  const isEst = user.role === 'Estimator' || estimations.length > 0;
  const isSite = siteVisits.length > 0 || ['Designer', 'Site Supervisor', 'Site Engineer'].includes(user.role);
  const isDes = user.role === 'Designer' || designTasks.length > 0;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-xl font-bold">Hi {user.name?.split(' ')[0]} 👋</h1>
        <p className="text-sm text-slate-500">Your assigned work</p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {isEst && <>
          <StatCard label="Pending estimations" value={stats.estimations.pending} icon={Calculator} tone="amber" />
          <StatCard label="In progress" value={stats.estimations.inProgress} icon={Calculator} tone="blue" />
          <StatCard label="Completed" value={stats.estimations.completed} icon={Calculator} tone="green" />
          <StatCard label="Overdue" value={stats.estimations.overdue} icon={AlertTriangle} tone={stats.estimations.overdue ? 'red' : 'slate'} />
        </>}
        {isSite && <StatCard label="Upcoming visits" value={stats.visits.upcoming} icon={MapPin} tone="blue" hint={stats.visits.today ? `${stats.visits.today} today` : undefined} />}
        {isDes && <>
          <StatCard label="My active rooms" value={stats.design.active} icon={Palette} tone="violet" />
          <StatCard label="Revisions" value={stats.design.revision} icon={Palette} tone={stats.design.revision ? 'red' : 'slate'} />
          <StatCard label="Overdue" value={stats.design.overdue} icon={AlertTriangle} tone={stats.design.overdue ? 'red' : 'slate'} />
        </>}
      </div>

      {isSite && (
        <Card>
          <CardHeader title="Site visits" icon={MapPin} subtitle={`${openVisits.length} open`} />
          {openVisits.length ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {openVisits.map((v) => (
                <li key={v._id} className="px-4 py-3">
                  <Link to={`/design-projects/${v.project?._id}?tab=visits`} className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{v.project?.name}</p>
                      <p className="text-sm text-slate-500"><CalendarDays className="mr-1 inline size-3.5" />{fmtDate(v.date)}{v.time ? ` · ${v.time}` : ''}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5"><StatusBadge value={v.status} /><StatusBadge value={v.priority} /></div>
                    </div>
                    <ChevronRight className="mt-1 size-5 text-slate-300" />
                  </Link>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link to={`/design-projects/${v.project?._id}?tab=measurements`} className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white">Enter measurements</Link>
                    {v.address && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.address)}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700"><Navigation className="size-4" />Directions</a>}
                    {v.project?.client?.phone && <a href={`tel:${v.project.client.phone}`} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700">Call customer</a>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={MapPin} title="No open site visits" />}
        </Card>
      )}

      {isDes && (
        <Card>
          <CardHeader title="My room designs" icon={Palette} subtitle={`${openTasks.length} open · ${stats.design.completed} completed`} />
          {designTasks.length ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {[...openTasks, ...designTasks.filter((t) => t.status === 'Completed')].map((t) => (
                <li key={t._id}>
                  <Link to={`/design-projects/${t.project?._id}?tab=designs`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{t.room?.name} <span className="font-normal text-slate-500">· {t.project?.name}</span></p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <StatusBadge value={t.status} />
                        {t.latest ? <Badge tone="slate">v{t.latest.version} · {t.latest.status}</Badge> : <Badge tone="slate">no upload yet</Badge>}
                        {t.dueDate && <span className={cn('text-xs', late(t.dueDate, t.status === 'Completed') ? 'font-medium text-red-600' : 'text-slate-500')}>due {fmtDate(t.dueDate, 'dd MMM')}</span>}
                      </div>
                    </div>
                    <ChevronRight className="size-5 text-slate-300" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={Palette} title="No rooms assigned to you yet" />}
        </Card>
      )}

      {isEst && (
        <Card>
          <CardHeader title="My estimations" icon={Calculator} subtitle={`${openEst.length} open`} />
          {estimations.length ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {estimations.map((e) => (
                <li key={e._id}>
                  <Link to={`/design-projects/${e.project?._id}?tab=estimation`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{e.project?.name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <StatusBadge value={e.status} /><StatusBadge value={e.priority} />
                        {e.dueDate && <span className={cn('text-xs', late(e.dueDate, e.status === 'Completed') ? 'font-medium text-red-600' : 'text-slate-500')}>due {fmtDate(e.dueDate, 'dd MMM')}</span>}
                      </div>
                    </div>
                    <ChevronRight className="size-5 text-slate-300" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={Calculator} title="No estimations assigned" />}
        </Card>
      )}
    </div>
  );
}
