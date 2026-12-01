import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Upload, FileText, X, Eye, Download, Check, Image as ImageIcon, FileSpreadsheet } from 'lucide-react';
import { Modal, Button, Badge } from '../../components/ui';
import RefSelect from '../../components/data/RefSelect';
import { uploadFiles, post, put, del, errMsg } from '../../lib/api';
import { PROJECT_STAGES, STAGE_PHASES } from '../../lib/constants';
import { cn, isImage, fmtDateTime } from '../../lib/format';

export const isPdf = (u = '') => /\.pdf$/i.test(u);
const isSheet = (u = '') => /\.(xlsx?|xlsm|csv|ods)$/i.test(u);
export const fileName = (f) => (typeof f === 'string' ? decodeURIComponent(f.split('/').pop()) : f?.name || f?.url?.split('/').pop());

/** Runs a workflow API call, toasts the result and refreshes every query. */
export function useRun() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(null);
  const run = async (key, fn, success) => {
    setBusy(key);
    try {
      const r = await fn({ post, put, del });
      if (success) toast.success(success);
      await qc.invalidateQueries();
      return r ?? true;
    } catch (e) {
      toast.error(errMsg(e));
      return null;
    } finally {
      setBusy(null);
    }
  };
  return { run, busy };
}

/** Upload button with a progress bar. onUploaded receives [{url,name,mimeType,size}]. */
export function UploadButton({ onUploaded, accept, multiple = false, label = 'Upload', variant = 'secondary', size = 'sm', capture, className }) {
  const ref = useRef();
  const [pct, setPct] = useState(null);
  return (
    <span className={cn('inline-flex flex-col gap-1', className)}>
      <Button type="button" variant={variant} size={size} icon={Upload} loading={pct != null} onClick={() => ref.current?.click()}>
        {pct != null ? `Uploading ${pct}%` : label}
      </Button>
      {pct != null && <span className="h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><span className="block h-full bg-brand-500 transition-all" style={{ width: `${pct}%` }} /></span>}
      <input ref={ref} type="file" className="hidden" accept={accept} multiple={multiple} capture={capture} onChange={async (e) => {
        const files = [...e.target.files];
        e.target.value = '';
        if (!files.length) return;
        const big = files.find((f) => f.size > 20 * 1024 * 1024);
        if (big) return toast.error(`${big.name} is larger than 20 MB`);
        setPct(0);
        try {
          onUploaded(await uploadFiles(files, setPct));
        } catch (err) {
          toast.error(errMsg(err));
        } finally {
          setPct(null);
        }
      }} />
    </span>
  );
}

/** PDF / image preview in a modal with a download button. */
export function Preview({ file, onClose }) {
  const url = typeof file === 'string' ? file : file?.url;
  return (
    <Modal open={!!url} onClose={onClose} title={fileName(file)} size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button icon={Download} onClick={() => window.open(url, '_blank', 'noopener')}>Download / open</Button></>}>
      {url && (isPdf(url)
        ? <iframe title="preview" src={url} className="h-[70vh] w-full rounded-lg border border-slate-200 dark:border-slate-700" />
        : isImage(url)
          ? <img src={url} alt="" className="mx-auto max-h-[70vh] rounded-lg object-contain" />
          : <p className="py-10 text-center text-sm text-slate-500">No preview for this file type. Use Download.</p>)}
    </Modal>
  );
}

export function usePreview() {
  const [file, setFile] = useState(null);
  return [setFile, <Preview key="preview" file={file} onClose={() => setFile(null)} />];
}

/** Small file chip with preview + download. */
export function FileChip({ file, onPreview, onRemove, sub }) {
  if (!file) return null;
  const url = typeof file === 'string' ? file : file.url;
  const Icon = isImage(url) ? ImageIcon : isSheet(url) ? FileSpreadsheet : FileText;
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900">
      <Icon className={cn('size-4 shrink-0', isPdf(url) ? 'text-red-500' : isSheet(url) ? 'text-emerald-600' : 'text-slate-400')} />
      <span className="min-w-0">
        <span className="block max-w-56 truncate">{fileName(file)}</span>
        {sub && <span className="block text-[11px] text-slate-500">{sub}</span>}
      </span>
      {(isPdf(url) || isImage(url)) && onPreview && <button type="button" title="Preview" onClick={() => onPreview(file)} className="text-slate-400 hover:text-brand-600"><Eye className="size-4" /></button>}
      <a href={url} target="_blank" rel="noreferrer" download title="Download" className="text-slate-400 hover:text-brand-600"><Download className="size-4" /></a>
      {onRemove && <button type="button" title="Remove" onClick={onRemove} className="text-slate-400 hover:text-red-600"><X className="size-4" /></button>}
    </span>
  );
}

/** Photo / file grid with upload (camera on mobile) and remove. value = array of urls. */
export function PhotoGrid({ value = [], onChange, editable, onPreview, accept = 'image/*,application/pdf', label = 'Add photos' }) {
  return (
    <div className="flex flex-wrap gap-2">
      {value.map((u) => (
        <div key={u} className="group relative size-20 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 sm:size-24 dark:border-slate-700 dark:bg-slate-800">
          <button type="button" className="size-full" onClick={() => onPreview?.(u)}>
            {isImage(u) ? <img src={u} alt="" className="size-full object-cover" loading="lazy" /> : <FileText className="m-auto size-7 text-slate-400" />}
          </button>
          {editable && (
            <button type="button" onClick={() => onChange(value.filter((x) => x !== u))} className="absolute top-1 right-1 rounded-full bg-slate-900/70 p-0.5 text-white sm:opacity-0 sm:group-hover:opacity-100"><X className="size-3" /></button>
          )}
        </div>
      ))}
      {editable && <UploadButton multiple accept={accept} label={label} onUploaded={(files) => onChange([...value, ...files.map((f) => f.url)])} className="self-center" />}
      {!editable && !value.length && <p className="text-sm text-slate-400">None</p>}
    </div>
  );
}

/** Staff picker filtered by role(s). */
export function StaffSelect({ roles, value, onChange, multiple, placeholder = 'Select…' }) {
  return (
    <RefSelect endpoint="/users/lookup" lookup params={{ role: roles.join(',') }} multiple={multiple} value={value} onChange={onChange}
      labelOf={(o) => o.name} sub={(o) => o.role} placeholder={placeholder} />
  );
}

/** 18-stage lifecycle shown as 6 phases with the current stage highlighted. */
export function StageStepper({ stage }) {
  const cur = PROJECT_STAGES.indexOf(stage);
  return (
    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {STAGE_PHASES.map((ph) => {
        const idx = ph.stages.map((s) => PROJECT_STAGES.indexOf(s));
        const done = cur > Math.max(...idx) || stage === 'Project Completion';
        const active = idx.includes(cur) && !done;
        return (
          <div key={ph.label} className={cn('rounded-lg border p-2.5', done ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/30 dark:bg-emerald-500/5' : active ? 'border-brand-300 bg-brand-50 dark:border-brand-500/40 dark:bg-brand-500/10' : 'border-slate-200 dark:border-slate-800')}>
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              {done ? <Check className="size-3.5 text-emerald-600" /> : <span className={cn('size-2 rounded-full', active ? 'bg-brand-500' : 'bg-slate-300')} />}
              {ph.label}
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {ph.stages.map((s) => {
                const i = PROJECT_STAGES.indexOf(s);
                return <li key={s} className={cn('text-[11px] leading-tight', i === cur ? 'font-semibold text-brand-700 dark:text-brand-300' : i < cur ? 'text-slate-500 line-through decoration-slate-300' : 'text-slate-400')}>{s}</li>;
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Timeline rows from the audit log. */
export function Timeline({ items = [], empty = 'No activity yet' }) {
  if (!items.length) return <p className="p-5 text-sm text-slate-400">{empty}</p>;
  const show = (v) => {
    if (v == null || v === '') return '—';
    if (typeof v === 'object') return Array.isArray(v) ? `${v.length} item(s)` : Object.entries(v).filter(([, x]) => x != null && x !== '').map(([k, x]) => `${k}: ${Array.isArray(x) ? x.length : x}`).join(', ') || '—';
    return String(v);
  };
  return (
    <ol className="relative space-y-4 border-l border-slate-200 pl-5 dark:border-slate-800">
      {items.map((t) => (
        <li key={t._id} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full bg-brand-500 ring-4 ring-white dark:ring-slate-900" />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{t.action}{t.field && t.field !== 'status' && t.field !== 'stage' ? <span className="font-normal text-slate-500"> · {t.field}</span> : null}</p>
          {(t.from != null || t.to != null) && (
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              <span className="line-through decoration-slate-300">{show(t.from)}</span> → <span className="font-medium">{show(t.to)}</span>
            </p>
          )}
          {t.note && <p className="mt-0.5 text-xs text-slate-500 italic">“{t.note}”</p>}
          <p className="mt-0.5 text-[11px] text-slate-400">{t.user?.name || 'System'}{t.user?.role ? ` · ${t.user.role}` : ''} · {fmtDateTime(t.createdAt)}</p>
        </li>
      ))}
    </ol>
  );
}

export const Pill = ({ children, tone = 'slate' }) => <Badge tone={tone}>{children}</Badge>;

/** Simple labelled form grid. */
export function FormGrid({ children, cols = 2 }) {
  return <div className={cn('grid gap-4', cols === 3 ? 'sm:grid-cols-3' : cols === 1 ? '' : 'sm:grid-cols-2')}>{children}</div>;
}

/** Controlled form-state helper. */
export function useFields(initial) {
  const [v, setV] = useState(initial);
  const bind = (k) => ({ value: v[k] ?? '', onChange: (e) => setV((s) => ({ ...s, [k]: e?.target ? e.target.value : e })) });
  return [v, setV, bind];
}

/** Promise-based dialog asking for a note. ask({ title, label, required, confirmText }) -> string | null */
export function useAsk() {
  const [state, setState] = useState(null);
  const [text, setText] = useState('');
  const resolver = useRef();
  const ask = (opts) => {
    setText('');
    setState(opts);
    return new Promise((res) => (resolver.current = res));
  };
  const close = (v) => {
    resolver.current?.(v);
    setState(null);
  };
  const el = (
    <Modal key="ask" open={!!state} onClose={() => close(null)} title={state?.title} size="sm"
      footer={<><Button variant="secondary" onClick={() => close(null)}>Cancel</Button><Button disabled={state?.required && !text.trim()} onClick={() => close(text.trim())}>{state?.confirmText || 'Save'}</Button></>}>
      <label className="label">{state?.label || 'Notes'}{state?.required && <span className="ml-0.5 text-red-500">*</span>}</label>
      <textarea autoFocus rows={4} className="input" value={text} onChange={(e) => setText(e.target.value)} />
    </Modal>
  );
  return [ask, el];
}
