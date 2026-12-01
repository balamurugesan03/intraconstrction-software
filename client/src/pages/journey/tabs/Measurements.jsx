import { useEffect, useState } from 'react';
import { Ruler, Plus, Save, Trash2, ChevronDown, History, Home, Camera } from 'lucide-react';
import { useApi } from '../../../lib/hooks';
import { Card, CardHeader, Button, Field, Input, Textarea, Select, EmptyState, Badge, useConfirm } from '../../../components/ui';
import { ROOM_TYPES } from '../../../lib/constants';
import { fmtDateTime, number, cn } from '../../../lib/format';
import { useRun, usePreview, PhotoGrid, Timeline, useFields, FormGrid } from '../shared';

const GENERAL = [
  ['propertyDetails', 'Property details'], ['overallMeasurements', 'Overall measurements'], ['siteConditions', 'Site conditions'],
  ['ceilingHeight', 'Ceiling height'], ['wallDimensions', 'Wall dimensions'], ['notes', 'Notes'],
];
const ROOM_TEXT = [
  ['walls', 'Wall measurements'], ['doors', 'Door measurements'], ['windows', 'Window measurements'],
  ['electrical', 'Electrical points'], ['plumbing', 'Plumbing details'], ['notes', 'Additional notes'],
];

function General({ projectId, m, editable, preview }) {
  const { run, busy } = useRun();
  const init = () => ({ ...Object.fromEntries(GENERAL.map(([k]) => [k, m?.[k] || ''])), photos: m?.photos || [], floorPlans: m?.floorPlans || [] });
  const [v, setV, bind] = useFields(init);
  useEffect(() => setV(init()), [m?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card>
      <CardHeader title="General site details" icon={Home} subtitle={m?.updatedBy ? `Last updated by ${m.updatedBy.name} · ${fmtDateTime(m.updatedAt)}` : 'Shared with every designer on the project'} />
      <form onSubmit={(e) => { e.preventDefault(); run('gen', ({ put }) => put(`/journey/projects/${projectId}/measurement`, v), 'Site details saved'); }} className="space-y-4 p-5">
        <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
          {GENERAL.map(([k, label]) => <Field key={k} label={label}><Textarea rows={2} {...bind(k)} /></Field>)}
        </fieldset>
        <Field label="Site photographs"><PhotoGrid value={v.photos} editable={editable} onPreview={preview} accept="image/*" label="Add photos" onChange={(x) => setV((s) => ({ ...s, photos: x }))} /></Field>
        <Field label="Measured floor plan"><PhotoGrid value={v.floorPlans} editable={editable} onPreview={preview} label="Upload floor plan" onChange={(x) => setV((s) => ({ ...s, floorPlans: x }))} /></Field>
        {editable && <div className="flex justify-end"><Button type="submit" icon={Save} loading={busy === 'gen'}>Save site details</Button></div>}
      </form>
    </Card>
  );
}

function RoomCard({ room, editable, preview, designer, open, onToggle }) {
  const { run, busy } = useRun();
  const confirm = useConfirm();
  const init = () => ({
    name: room.name, roomType: room.roomType,
    length: room.measure?.length ?? '', width: room.measure?.width ?? '', height: room.measure?.height ?? '', unit: room.measure?.unit || 'ft',
    ...Object.fromEntries(ROOM_TEXT.map(([k]) => [k, room.measure?.[k] || ''])), photos: room.photos || [],
  });
  const [v, setV, bind] = useFields(init);
  useEffect(() => setV(init()), [room.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (e) => {
    e.preventDefault();
    const { name, roomType, photos, ...measure } = v;
    run(room._id, ({ put }) => put(`/journey/rooms/${room._id}/measure`, { name, roomType, photos, measure }), `${name} saved`);
  };
  const remove = async () => {
    if (await confirm({ title: `Remove ${room.name}?`, message: 'Only empty rooms (no measurements or designs) can be removed.', confirmText: 'Remove' })) run('rm' + room._id, ({ del }) => del(`/journey/rooms/${room._id}`), 'Room removed');
  };
  const m = room.measure || {};
  return (
    <Card>
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <Ruler className="size-4 shrink-0 text-slate-400" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{room.name} <span className="font-normal text-slate-500">· {room.roomType}</span></p>
          <p className="truncate text-xs text-slate-500">
            {m.length ? `${number(m.length)} × ${number(m.width)}${m.height ? ` × ${number(m.height)}` : ''} ${m.unit}` : 'Not measured'}
            {room.areaSqft ? ` · ${number(room.areaSqft)} sqft` : ''}{room.photos?.length ? ` · ${room.photos.length} photo(s)` : ''}
            {designer ? ` · ${designer}` : ''}
          </p>
        </div>
        {room.measuredAt ? <Badge tone="green">Measured</Badge> : <Badge tone="amber">Pending</Badge>}
        <ChevronDown className={cn('size-4 shrink-0 text-slate-400 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <form onSubmit={save} className="space-y-4 border-t border-slate-100 p-4 dark:border-slate-800">
          <fieldset disabled={!editable} className="space-y-4">
            <FormGrid>
              <Field label="Room name"><Input {...bind('name')} /></Field>
              <Field label="Room type"><Select options={ROOM_TYPES} {...bind('roomType')} /></Field>
            </FormGrid>
            <div className="grid grid-cols-4 gap-2">
              <Field label="Length"><Input type="number" inputMode="decimal" min="0" step="0.01" {...bind('length')} /></Field>
              <Field label="Width"><Input type="number" inputMode="decimal" min="0" step="0.01" {...bind('width')} /></Field>
              <Field label="Height"><Input type="number" inputMode="decimal" min="0" step="0.01" {...bind('height')} /></Field>
              <Field label="Unit"><Select options={['ft', 'in', 'm', 'mm']} {...bind('unit')} /></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">{ROOM_TEXT.map(([k, label]) => <Field key={k} label={label}><Textarea rows={2} {...bind(k)} /></Field>)}</div>
          </fieldset>
          <Field label="Room photographs"><PhotoGrid value={v.photos} editable={editable} onPreview={preview} accept="image/*" label="Add photos" onChange={(x) => setV((s) => ({ ...s, photos: x }))} /></Field>
          {room.measuredBy && <p className="text-xs text-slate-500">Last measured by {room.measuredBy.name} · {fmtDateTime(room.measuredAt)}</p>}
          {editable && (
            <div className="flex flex-wrap justify-between gap-2">
              {!room.measuredAt && !room.photos?.length ? <Button type="button" variant="ghost" size="sm" icon={Trash2} onClick={remove}>Remove room</Button> : <span />}
              <Button type="submit" icon={Save} loading={busy === room._id}>Save {v.name}</Button>
            </div>
          )}
        </form>
      )}
    </Card>
  );
}

export default function Measurements({ d }) {
  const { project, measurement, rooms, tasks, can, siteVisits } = d;
  const { run, busy } = useRun();
  const [preview, previewEl] = usePreview();
  const [open, setOpen] = useState(null);
  const [newRoom, setNewRoom] = useState({ name: '', roomType: 'Other' });
  const [showHistory, setShowHistory] = useState(false);
  const { data: hist } = useApi(showHistory ? `/journey/projects/${project._id}/timeline` : null, { entity: 'SiteMeasurement,Room' });
  const editable = can.editMeasurements;
  if (!siteVisits.length) return <Card><EmptyState icon={Ruler} title="No site visit yet" description="Measurements are collected after a site visit is assigned." /></Card>;
  const designerOf = (r) => tasks.find((t) => t.room?._id === r._id)?.designer?.name;
  const measured = rooms.filter((r) => r.measuredAt).length;

  return (
    <div className="space-y-6">
      <General projectId={project._id} m={measurement} editable={editable} preview={preview} />
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold"><Camera className="size-4 text-slate-400" /> Room-wise measurements <span className="font-normal text-slate-500">{measured}/{rooms.length} measured</span></h3>
          <Button size="sm" variant="ghost" icon={History} onClick={() => setShowHistory((s) => !s)}>{showHistory ? 'Hide' : 'Show'} change history</Button>
        </div>
        {showHistory && <Card className="mb-4 max-h-96 overflow-y-auto p-5"><Timeline items={hist?.items || []} empty="No measurement changes yet" /></Card>}
        <div className="space-y-2">
          {rooms.map((r) => <RoomCard key={r._id} room={r} editable={editable} preview={preview} designer={designerOf(r)} open={open === r._id} onToggle={() => setOpen(open === r._id ? null : r._id)} />)}
        </div>
        {(editable || can.assignDesign) && (
          <form onSubmit={async (e) => { e.preventDefault(); if (await run('room', ({ post }) => post(`/journey/projects/${project._id}/rooms`, newRoom), 'Room added')) setNewRoom({ name: '', roomType: 'Other' }); }}
            className="mt-3 flex flex-wrap items-end gap-2 rounded-xl border border-dashed border-slate-300 p-3 dark:border-slate-700">
            <Field label="Custom room" className="min-w-40 flex-1"><Input value={newRoom.name} onChange={(e) => setNewRoom((s) => ({ ...s, name: e.target.value }))} placeholder="e.g. Study, Utility, Bedroom 3" /></Field>
            <Field label="Type" className="w-40"><Select options={ROOM_TYPES} value={newRoom.roomType} onChange={(e) => setNewRoom((s) => ({ ...s, roomType: e.target.value }))} /></Field>
            <Button type="submit" icon={Plus} disabled={!newRoom.name.trim()} loading={busy === 'room'}>Add room</Button>
          </form>
        )}
      </div>
      {previewEl}
    </div>
  );
}
