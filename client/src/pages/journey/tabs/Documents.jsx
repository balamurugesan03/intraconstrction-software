import { useState } from 'react';
import { FolderOpen, Upload } from 'lucide-react';
import { useApi, useDebounce } from '../../../lib/hooks';
import { Card, CardHeader, Button, Field, Input, Select, SearchInput, EmptyState, PageLoader, StatusBadge } from '../../../components/ui';
import { DOC_GROUPS, DOCUMENT_CATEGORIES } from '../../../lib/constants';
import { fmtDate, cn } from '../../../lib/format';
import { useRun, usePreview, UploadButton, FileChip, FormGrid } from '../shared';

function AddDocuments({ projectId, rooms }) {
  const { run, busy } = useRun();
  const [v, setV] = useState({ category: 'Customer Document', title: '', room: '', files: [] });
  const submit = async (e) => {
    e.preventDefault();
    if (await run('doc', ({ post }) => post(`/journey/projects/${projectId}/documents`, v), 'Document(s) added')) setV((s) => ({ ...s, title: '', files: [] }));
  };
  return (
    <form onSubmit={submit} className="space-y-3 border-t border-slate-100 p-5 dark:border-slate-800">
      <p className="text-sm font-semibold">Add documents</p>
      <p className="-mt-1 text-xs text-slate-500">Uploading again with the same title and category creates a new version — older versions are kept.</p>
      <FormGrid cols={3}>
        <Field label="Category"><Select options={DOCUMENT_CATEGORIES} value={v.category} onChange={(e) => setV((s) => ({ ...s, category: e.target.value }))} /></Field>
        <Field label="Title"><Input value={v.title} onChange={(e) => setV((s) => ({ ...s, title: e.target.value }))} placeholder="Defaults to the file name" /></Field>
        <Field label="Room (optional)"><Select placeholder="—" options={rooms.map((r) => ({ value: r._id, label: r.name }))} value={v.room} onChange={(e) => setV((s) => ({ ...s, room: e.target.value }))} /></Field>
      </FormGrid>
      <div className="flex flex-wrap items-center gap-2">
        {v.files.map((f) => <FileChip key={f.url} file={f} onRemove={() => setV((s) => ({ ...s, files: s.files.filter((x) => x.url !== f.url) }))} />)}
        <UploadButton multiple label="Choose files" accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.zip" onUploaded={(files) => setV((s) => ({ ...s, files: [...s.files, ...files] }))} />
      </div>
      <Button type="submit" icon={Upload} disabled={!v.files.length} loading={busy === 'doc'}>Save {v.files.length || ''} document(s)</Button>
    </form>
  );
}

export default function Documents({ d }) {
  const { project, rooms, can } = d;
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const dq = useDebounce(q);
  const [preview, previewEl] = usePreview();
  const { data, isLoading } = useApi(`/journey/projects/${project._id}/documents`, { q: dq || undefined });
  const items = data?.items || [];
  const shown = cat ? items.filter((x) => x.category === cat) : items;
  const groups = DOC_GROUPS.map((g) => ({ g, rows: shown.filter((x) => x.category === g) })).filter((x) => x.rows.length);

  return (
    <Card>
      <CardHeader title="Project documents" icon={FolderOpen} subtitle={`${items.length} file(s) across lead, quotations, payments, site and designs`} />
      <div className="flex flex-wrap gap-2 border-b border-slate-100 p-4 dark:border-slate-800">
        <SearchInput value={q} onChange={setQ} placeholder="Search title, file, room…" className="min-w-56 flex-1" />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setCat('')} className={cn('rounded-full border px-2.5 py-1 text-xs', !cat ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 dark:border-slate-700')}>All {items.length}</button>
          {DOC_GROUPS.map((g) => {
            const n = items.filter((x) => x.category === g).length;
            return n ? <button key={g} type="button" onClick={() => setCat(g)} className={cn('rounded-full border px-2.5 py-1 text-xs', cat === g ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 dark:border-slate-700')}>{g} {n}</button> : null;
          })}
        </div>
      </div>
      {isLoading ? <PageLoader /> : groups.length ? (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {groups.map(({ g, rows }) => (
            <div key={g} className="p-4">
              <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">{g} · {rows.length}</p>
              <ul className="space-y-2">
                {rows.map((x, i) => (
                  <li key={x.url + i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <FileChip file={x} onPreview={preview} />
                    <span className="text-sm">{x.title}</span>
                    {x.version > 1 && <span className="text-xs text-slate-500">v{x.version}</span>}
                    {x.status && <StatusBadge value={x.status} />}
                    <span className="text-xs text-slate-500">{x.source}{x.room ? ` · ${x.room}` : ''}{x.by ? ` · ${x.by}` : ''} · {fmtDate(x.date)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : <EmptyState icon={FolderOpen} title="No documents" description={q ? 'Nothing matches your search.' : 'Files uploaded anywhere in the workflow appear here.'} />}
      {can.uploadDocument && <AddDocuments projectId={project._id} rooms={rooms} />}
      {previewEl}
    </Card>
  );
}
