import express from 'express';
import { guard } from '../middleware/auth.js';
import {
  Lead, Client, Project, Activity, Requirement, EstimatorAssignment, QuoteVersion, AdvancePayment, Payment, SiteVisit,
  SiteMeasurement, Room, DesignTask, DesignVersion, Document, AuditLog, Setting, User,
} from '../models/index.js';
import {
  PROJECT_STAGES, SITE_VISIT_STATUS, DESIGN_TASK_STATUS, DESIGN_VERSION_STATUS,
  MEASURE_ROOMS, ROOM_TYPES, PRIORITIES, PAYMENT_MODES, LEAD_CLOSED, DOCUMENT_CATEGORIES,
} from '../config/constants.js';
import { canDo, isSuperAdmin, hasPermission } from '../config/permissions.js';
import {
  audit, auditChanges, notify, usersWithRole, setLeadStatus, setStage, journeyProjectIds, loadProject, must, isManager,
  onSiteTeam, siteVisitGate, workflowRules,
} from '../services/journey.js';
import { ApiError, isValidId, round2, escapeRegex, startOfDay, endOfDay, addDays, oid } from '../utils/helpers.js';

const router = express.Router();
const P = (path, select = 'name code') => ({ path, select });
const USER = 'name role email phone';
const BASE = (process.env.BASE_PATH || '').replace(/\/+$/, '');
const stageIdx = (s) => PROJECT_STAGES.indexOf(s);
const same = (a, b) => a && b && String(a._id || a) === String(b._id || b);
const link = (p, tab) => `/design-projects/${p._id || p}${tab ? `?tab=${tab}` : ''}`;

/* ---------------- input helpers ---------------- */
const str = (v, max = 5000) => (v == null ? undefined : String(v).trim().slice(0, max) || undefined);
const num = (v, { min = 0, required, label = 'Value' } = {}) => {
  if (v === '' || v == null) {
    if (required) throw new ApiError(400, `${label} is required`);
    return undefined;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) throw new ApiError(400, `${label} must be a number${min != null ? ` ≥ ${min}` : ''}`);
  return round2(n);
};
const date = (v, { required, label = 'Date' } = {}) => {
  if (!v) {
    if (required) throw new ApiError(400, `${label} is required`);
    return undefined;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ApiError(400, `${label} is not a valid date`);
  return d;
};
const oneOf = (v, list, label, fallback) => {
  if (v == null || v === '') return fallback;
  if (!list.includes(v)) throw new ApiError(400, `${label} must be one of: ${list.join(', ')}`);
  return v;
};
/** Only files uploaded through /api/uploads are accepted. */
const isUpload = (u) => typeof u === 'string' && u.startsWith(`${BASE}/uploads/`) && !u.includes('..');
const urls = (list) => (Array.isArray(list) ? list.filter(isUpload).slice(0, 100) : undefined);
function fileObj(f, { required, label = 'File', pdf, types } = {}) {
  if (!f || !f.url) {
    if (required) throw new ApiError(400, `${label} is required`);
    return undefined;
  }
  if (!isUpload(f.url)) throw new ApiError(400, `${label}: upload the file first`);
  const ext = f.url.split('.').pop().toLowerCase();
  if (pdf && ext !== 'pdf') throw new ApiError(400, `${label} must be a PDF`);
  if (types && !types.includes(ext)) throw new ApiError(400, `${label} must be one of: ${types.join(', ')}`);
  return { url: f.url, name: str(f.name, 300) || f.url.split('/').pop(), mimeType: str(f.mimeType, 200), size: Number(f.size) || undefined };
}
const userIds = async (list, roles, label) => {
  const ids = [...new Set((Array.isArray(list) ? list : list ? [list] : []).map(String))];
  if (ids.some((i) => !isValidId(i))) throw new ApiError(400, `Invalid ${label}`);
  if (!ids.length) return [];
  const found = await User.find({ _id: { $in: ids }, active: true, ...(roles ? { role: { $in: roles } } : {}) }).select('_id').lean();
  if (found.length !== ids.length) throw new ApiError(400, `${label}: select active users${roles ? ` with role ${roles.join(' / ')}` : ''}`);
  return ids;
};
const managers = () => usersWithRole('Super Admin', 'Admin');

/** Who on this project should hear about customer-side events (lead owner + managers). */
async function ownerAndManagers(project) {
  const lead = project.lead ? await Lead.findById(project.lead).select('assignedTo').lean() : null;
  return [lead?.assignedTo, ...(await managers())];
}

/* =====================================================================
 * Settings: workflow rules (Super Admin)
 * ===================================================================== */
router.get('/journey/settings', async (_req, res) => res.json(await workflowRules()));
router.put('/journey/settings', async (req, res) => {
  if (!isSuperAdmin(req.user.role)) throw new ApiError(403, 'Only the Super Admin can change workflow rules');
  const b = req.body || {};
  const before = await workflowRules();
  const workflow = {
    requireQuoteApproval: b.requireQuoteApproval !== false,
    requireVerifiedAdvance: b.requireVerifiedAdvance !== false,
    minAdvancePercent: Math.min(100, num(b.minAdvancePercent, { label: 'Minimum advance %' }) || 0),
  };
  await Setting.findOneAndUpdate({ key: 'company' }, { workflow }, { upsert: true });
  await auditChanges(req, { action: 'Workflow rules changed', entity: 'Setting' }, before, workflow, Object.keys(workflow));
  res.json(workflow);
});

/* =====================================================================
 * Lead workspace: lead + follow-ups + requirements
 * ===================================================================== */
router.get('/journey/leads/:id', guard('leads'), async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, 'Invalid id');
  const lead = await Lead.findById(req.params.id).populate('assignedTo', USER).populate('client', 'name code').populate('project', 'name code stage status').lean();
  if (!lead) throw new ApiError(404, 'Lead not found');
  const [requirement, followUps, timeline] = await Promise.all([
    Requirement.findOne({ lead: lead._id }).populate('collectedBy', 'name').populate('updatedBy', 'name').lean(),
    Activity.find({ lead: lead._id }).populate('by', 'name').sort('-date -createdAt').lean(),
    AuditLog.find({ lead: lead._id }).populate('user', 'name role').sort('-createdAt').limit(200).lean(),
  ]);
  res.json({
    lead, requirement, followUps, timeline,
    can: {
      edit: canDo(req.user.role, 'editLead') && hasPermission(req.user.role, 'leads', 'edit'),
      followUp: canDo(req.user.role, 'logFollowUp') && hasPermission(req.user.role, 'activities', 'edit'),
      requirements: canDo(req.user.role, 'editRequirements'),
    },
  });
});

const REQ_TEXT = ['summary', 'kitchen', 'livingRoom', 'dining', 'bathrooms', 'wardrobes', 'ceiling', 'furniture', 'materials', 'designStyle', 'additional'];
const REQ_FIELDS = [...REQ_TEXT, 'bedrooms', 'budgetMin', 'budgetMax', 'floorPlans', 'attachments'];

/** Save requirements. The first save creates the customer + workflow project and moves on to Estimator Assignment. */
router.put('/journey/leads/:id/requirements', guard('leads', 'view'), async (req, res) => {
  must(req, 'editRequirements');
  if (!isValidId(req.params.id)) throw new ApiError(400, 'Invalid id');
  const lead = await Lead.findById(req.params.id);
  if (!lead) throw new ApiError(404, 'Lead not found');
  if (lead.status === 'Lost') throw new ApiError(400, 'This lead is marked Lost. Reopen it before collecting requirements.');
  const b = req.body || {};
  const data = Object.fromEntries(REQ_TEXT.map((k) => [k, str(b[k])]));
  data.bedrooms = num(b.bedrooms, { label: 'Bedrooms' });
  data.budgetMin = num(b.budgetMin, { label: 'Budget from' });
  data.budgetMax = num(b.budgetMax, { label: 'Budget to' });
  if (data.budgetMin && data.budgetMax && data.budgetMin > data.budgetMax) throw new ApiError(400, 'Budget "from" is more than "to"');
  data.floorPlans = urls(b.floorPlans) || [];
  data.attachments = urls(b.attachments) || [];
  if (!Object.values(data).some((v) => (Array.isArray(v) ? v.length : v != null))) throw new ApiError(400, 'Enter at least one requirement');

  let reqDoc = await Requirement.findOne({ lead: lead._id });
  const before = reqDoc ? reqDoc.toObject() : {};
  const isNew = !reqDoc;
  if (!reqDoc) reqDoc = new Requirement({ lead: lead._id, collectedBy: req.user._id });
  reqDoc.set({ ...data, updatedBy: req.user._id });

  // Customer + project record for everything that follows
  if (!lead.client) {
    const client = await Client.create({
      name: lead.name, phone: lead.phone, email: lead.email, company: lead.company, address: lead.siteAddress || lead.location,
      city: lead.location, lead: lead._id, notes: lead.requirement,
    });
    lead.client = client._id;
    await Activity.updateMany({ lead: lead._id, client: null }, { client: client._id });
  }
  let project = lead.project ? await Project.findById(lead.project) : null;
  if (!project) {
    project = await Project.create({
      name: `${lead.name}${lead.propertyType ? ` – ${lead.propertyType}` : ''}`,
      client: lead.client, projectType: lead.projectType, siteAddress: lead.siteAddress || lead.location, city: lead.location,
      lead: lead._id, status: 'Planning', stage: 'Requirement Collection',
      stageHistory: [{ stage: 'Requirement Collection', from: 'CRE Follow-up', by: req.user._id }],
      description: data.summary,
    });
    lead.project = project._id;
    await audit(req, { project: project._id, lead: lead._id, action: 'Project created from lead', entity: 'Project', entityId: project._id });
  }
  await lead.save();
  reqDoc.project = project._id;
  await reqDoc.save();
  await auditChanges(req, { project: project._id, lead: lead._id, action: isNew ? 'Requirements collected' : 'Requirements updated', entity: 'Requirement', entityId: reqDoc._id }, before, reqDoc.toObject(), REQ_FIELDS);
  await setLeadStatus(req, lead._id, 'Requirements Collected');
  await setStage(req, project, 'Estimator Assignment');
  // Assigned estimators see requirement changes
  if (!isNew) {
    const est = await EstimatorAssignment.find({ project: project._id, status: { $in: ['Pending', 'In Progress'] } }).distinct('estimator');
    await notify(req, est, { type: 'requirements', title: `Requirements updated: ${project.name}`, message: `${req.user.name} updated the customer requirements`, link: link(project, 'requirements'), project: project._id });
  }
  res.json({ requirement: reqDoc, project: { _id: project._id, code: project.code, name: project.name, stage: project.stage } });
});

/* =====================================================================
 * Projects (workflow workspace)
 * ===================================================================== */
async function projectFilter(req) {
  const q = req.query;
  const f = { lead: { $ne: null } };
  const ids = await journeyProjectIds(req.user);
  const and = [];
  if (ids) and.push({ _id: { $in: ids } });
  if (q.stage) f.stage = { $in: String(q.stage).split(',') };
  if (q.q) {
    const rx = { $regex: escapeRegex(q.q), $options: 'i' };
    const leadIds = await Lead.find({ $or: [{ name: rx }, { phone: rx }, { code: rx }] }).distinct('_id');
    and.push({ $or: [{ name: rx }, { code: rx }, { siteAddress: rx }, { lead: { $in: leadIds } }] });
  }
  if (q.from || q.to) f.createdAt = { ...(q.from && { $gte: startOfDay(q.from) }), ...(q.to && { $lte: endOfDay(q.to) }) };
  if (isValidId(q.cre)) and.push({ lead: { $in: await Lead.find({ assignedTo: q.cre }).distinct('_id') } });
  if (isValidId(q.estimator)) and.push({ _id: { $in: await EstimatorAssignment.find({ estimator: q.estimator, status: { $ne: 'Reassigned' } }).distinct('project') } });
  if (isValidId(q.designer)) {
    const [a, b] = await Promise.all([DesignTask.find({ designer: q.designer }).distinct('project'), SiteVisit.find({ designers: q.designer }).distinct('project')]);
    and.push({ _id: { $in: [...a, ...b] } });
  }
  if (isValidId(q.supervisor)) and.push({ _id: { $in: await SiteVisit.find({ supervisors: q.supervisor }).distinct('project') } });
  if (and.length) f.$and = and;
  return f;
}

router.get('/journey/projects', guard('journey'), async (req, res) => {
  const filter = await projectFilter(req);
  const lim = Math.min(Number(req.query.limit) || 25, 500);
  const pg = Math.max(Number(req.query.page) || 1, 1);
  const [items, total] = await Promise.all([
    Project.find(filter).populate('client', 'name code phone').populate({ path: 'lead', select: 'code name phone status assignedTo', populate: { path: 'assignedTo', select: 'name' } })
      .sort(req.query.sort || '-updatedAt').skip((pg - 1) * lim).limit(lim).lean(),
    Project.countDocuments(filter),
  ]);
  const ids = items.map((p) => p._id);
  const [est, tasks] = await Promise.all([
    EstimatorAssignment.find({ project: { $in: ids }, status: { $ne: 'Reassigned' } }).populate('estimator', 'name').sort('-createdAt').lean(),
    DesignTask.aggregate([{ $match: { project: { $in: ids } } }, { $group: { _id: '$project', total: { $sum: 1 }, done: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } } } }]),
  ]);
  for (const p of items) {
    p.estimator = est.find((e) => same(e.project, p._id))?.estimator || null;
    const t = tasks.find((x) => same(x._id, p._id));
    p.designTasks = t ? { total: t.total, done: t.done } : { total: 0, done: 0 };
    p.stageIndex = stageIdx(p.stage);
  }
  res.json({ items, total, page: pg, pages: Math.ceil(total / lim) || 1, limit: lim });
});

/** Everything about one project in a single call, plus what the current user may do on it. */
router.get('/journey/projects/:id', guard('journey'), async (req, res) => {
  const project = await loadProject(req);
  const id = project._id;
  const [full, requirement, assignments, quotes, payments, visits, measurement, rooms, tasks, designs, gate] = await Promise.all([
    Project.findById(id).populate('client', 'name code phone email address').populate({ path: 'lead', populate: { path: 'assignedTo', select: USER } })
      .populate('approvedQuote', 'version quoteNumber amount').populate('approvedBy', 'name').populate('stageHistory.by', 'name').lean(),
    Requirement.findOne({ lead: project.lead }).populate('collectedBy', 'name').populate('updatedBy', 'name').lean(),
    EstimatorAssignment.find({ project: id }).populate('estimator', USER).populate('assignedBy', 'name').sort('-createdAt').lean(),
    QuoteVersion.find({ project: id }).populate('uploadedBy', 'name').populate('decidedBy', 'name').sort('-version').lean(),
    AdvancePayment.find({ project: id }).populate('recordedBy', 'name').populate('verifiedBy', 'name').sort('-date').lean(),
    SiteVisit.find({ project: id }).populate('designers', USER).populate('supervisors', USER).populate('assignedBy', 'name').populate('acceptedBy.user', 'name').sort('-date').lean(),
    SiteMeasurement.findOne({ project: id }).populate('updatedBy', 'name').lean(),
    Room.find({ project: id }).populate('measuredBy', 'name').sort('sortOrder createdAt').lean(),
    DesignTask.find({ project: id }).populate('designer', USER).populate('assignedBy', 'name').populate('room', 'name roomType').populate('history.by', 'name').populate('history.designer', 'name').sort('createdAt').lean(),
    DesignVersion.find({ project: id }).populate('uploadedBy', 'name').populate('reviewedBy', 'name').populate('comments.by', 'name role').sort('room -version').lean(),
    siteVisitGate(project),
  ]);
  const u = req.user;
  const manager = isManager(u);
  const team = await onSiteTeam(u, id);
  const myAssignment = assignments.find((a) => same(a.estimator, u._id) && a.status !== 'Reassigned');
  const measurementDone = visits.some((v) => ['Measurements Completed', 'Pending Review', 'Completed'].includes(v.status));
  res.json({
    project: full, requirement, assignments, quotes, payments, siteVisits: visits, measurement, rooms, tasks, designs,
    gate,
    can: {
      editRequirements: canDo(u.role, 'editRequirements'),
      assignEstimator: canDo(u.role, 'assignEstimator') && !!requirement,
      updateEstimation: manager || (canDo(u.role, 'updateEstimation') && !!myAssignment),
      uploadQuotation: assignments.some((a) => a.status !== 'Reassigned') && !full.approvedQuote && (manager || (canDo(u.role, 'uploadQuotation') && !!myAssignment)),
      decideQuotation: canDo(u.role, 'decideQuotation') && !full.approvedQuote,
      recordPayment: canDo(u.role, 'recordPayment') && !!full.approvedQuote,
      verifyPayment: canDo(u.role, 'verifyPayment'),
      assignSiteVisit: canDo(u.role, 'assignSiteVisit') && gate.ok,
      manageSiteVisit: canDo(u.role, 'assignSiteVisit'),
      updateSiteVisit: manager || (canDo(u.role, 'updateSiteVisit') && team),
      editMeasurements: visits.length > 0 && (manager || (canDo(u.role, 'editMeasurements') && team)),
      assignDesign: canDo(u.role, 'assignDesign') && measurementDone,
      reviewDesign: canDo(u.role, 'reviewDesign'),
      uploadDesignRooms: tasks.filter((t) => manager || (canDo(u.role, 'uploadDesign') && same(t.designer, u._id))).map((t) => String(t.room._id)),
      uploadDocument: canDo(u.role, 'uploadDocument'),
      overrideStage: isSuperAdmin(u.role),
      complete: canDo(u.role, 'completeProject') && full.stage === 'Final Design Approval',
    },
  });
});

router.get('/journey/projects/:id/timeline', guard('journey'), async (req, res) => {
  const p = await loadProject(req);
  const f = { $or: [{ project: p._id }, { lead: p.lead }] };
  if (req.query.entity) f.entity = { $in: String(req.query.entity).split(',') };
  if (isValidId(req.query.entityId)) f.entityId = req.query.entityId;
  res.json({ items: await AuditLog.find(f).populate('user', 'name role').sort('-createdAt').limit(Math.min(Number(req.query.limit) || 300, 1000)).lean() });
});

/** Super Admin override of the lifecycle stage (mandatory reason). */
router.post('/journey/projects/:id/stage', guard('journey'), async (req, res) => {
  if (!isSuperAdmin(req.user.role)) throw new ApiError(403, 'Only the Super Admin can override the workflow stage');
  const p = await loadProject(req);
  const stage = oneOf(req.body?.stage, PROJECT_STAGES, 'Stage');
  const reason = str(req.body?.reason, 1000);
  if (!stage) throw new ApiError(400, 'Select a stage');
  if (!reason || reason.length < 5) throw new ApiError(400, 'A reason (at least 5 characters) is required to override the workflow');
  await setStage(req, p, stage, { override: true, reason });
  res.json({ stage: p.stage });
});

router.post('/journey/projects/:id/complete', guard('journey'), async (req, res) => {
  must(req, 'completeProject');
  const p = await loadProject(req);
  if (p.stage !== 'Final Design Approval') throw new ApiError(400, 'All room designs must be finalized before the project can be completed');
  await setStage(req, p, 'Project Completion', { reason: str(req.body?.notes) });
  await notify(req, await ownerAndManagers(p), { type: 'project', title: `Project completed: ${p.name}`, message: 'Final designs approved', link: link(p), project: p._id });
  res.json({ stage: p.stage });
});

/* =====================================================================
 * Estimator assignment
 * ===================================================================== */
router.post('/journey/projects/:id/estimators', guard('journey'), async (req, res) => {
  must(req, 'assignEstimator', 'Only the Super Admin or a CRE can assign an estimator');
  const p = await loadProject(req);
  if (!(await Requirement.exists({ lead: p.lead }))) throw new ApiError(400, 'Collect the customer requirements before assigning an estimator');
  if (p.approvedQuote) throw new ApiError(400, 'A quotation is already approved for this project');
  const b = req.body || {};
  const [estimator] = await userIds(b.estimator, ['Estimator'], 'Estimator');
  if (!estimator) throw new ApiError(400, 'Select an estimator');
  const assignedDate = date(b.assignedDate) || new Date();
  const dueDate = date(b.dueDate, { label: 'Expected completion date' });
  if (dueDate && dueDate < startOfDay(assignedDate)) throw new ApiError(400, 'Expected completion date is before the assignment date');
  // Reassigning: the earlier active assignment stays in history as "Reassigned"
  const active = await EstimatorAssignment.find({ project: p._id, status: { $in: ['Pending', 'In Progress'] } });
  for (const a of active) {
    a.status = 'Reassigned';
    await a.save();
  }
  const a = await EstimatorAssignment.create({
    project: p._id, estimator, assignedBy: req.user._id, assignedDate, dueDate,
    priority: oneOf(b.priority, PRIORITIES, 'Priority', 'Medium'), notes: str(b.notes),
  });
  await audit(req, { project: p._id, lead: p.lead, action: active.length ? 'Estimator reassigned' : 'Estimator assigned', entity: 'EstimatorAssignment', entityId: a._id, field: 'estimator', from: active[0]?.estimator, to: estimator, note: a.notes });
  await setLeadStatus(req, p.lead, 'Estimator Assigned');
  await setStage(req, p, 'Estimation Preparation', { allowBack: true });
  await notify(req, estimator, { type: 'estimation', title: `New estimation assigned: ${p.name}`, message: `${a.code} · ${a.priority} priority${dueDate ? ` · due ${dueDate.toISOString().slice(0, 10)}` : ''}`, link: link(p, 'estimation'), project: p._id });
  res.status(201).json(a);
});

router.put('/journey/estimations/:aid', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.aid)) throw new ApiError(400, 'Invalid id');
  const a = await EstimatorAssignment.findById(req.params.aid);
  if (!a) throw new ApiError(404, 'Assignment not found');
  const p = await loadProject(req, a.project);
  const manager = isManager(req.user) || canDo(req.user.role, 'assignEstimator');
  if (!manager && !(canDo(req.user.role, 'updateEstimation') && same(a.estimator, req.user._id))) throw new ApiError(403, 'Only the assigned estimator can update this estimation');
  if (a.status === 'Reassigned') throw new ApiError(400, 'This assignment was reassigned and is closed');
  const b = req.body || {};
  const before = a.toObject();
  if (b.status) {
    a.status = oneOf(b.status, ['Pending', 'In Progress', 'Completed'], 'Status');
    if (a.status === 'In Progress' && !a.startedAt) a.startedAt = new Date();
    a.completedAt = a.status === 'Completed' ? a.completedAt || new Date() : undefined;
  }
  if (manager) {
    if ('dueDate' in b) a.dueDate = date(b.dueDate);
    if (b.priority) a.priority = oneOf(b.priority, PRIORITIES, 'Priority');
    if ('notes' in b) a.notes = str(b.notes);
  }
  await a.save();
  await auditChanges(req, { project: p._id, lead: p.lead, action: 'Estimation updated', entity: 'EstimatorAssignment', entityId: a._id }, before, a.toObject(), ['status', 'dueDate', 'priority', 'notes']);
  res.json(a);
});

/* =====================================================================
 * Quotations (PDF uploaded; every upload is a new version)
 * ===================================================================== */
router.post('/journey/projects/:id/quotes', guard('journey'), async (req, res) => {
  const p = await loadProject(req);
  const manager = isManager(req.user);
  const assignment = await EstimatorAssignment.findOne({ project: p._id, status: { $ne: 'Reassigned' } }).sort('-createdAt');
  if (!assignment) throw new ApiError(400, 'Assign an estimator before uploading a quotation');
  if (!manager && !(canDo(req.user.role, 'uploadQuotation') && same(assignment.estimator, req.user._id))) throw new ApiError(403, 'Only the assigned estimator can upload quotations');
  if (p.approvedQuote) throw new ApiError(400, 'A quotation is already approved for this project');
  const b = req.body || {};
  if (!str(b.quoteNumber)) throw new ApiError(400, 'Quotation number is required');
  const last = await QuoteVersion.findOne({ project: p._id }).sort('-version').lean();
  const q = await QuoteVersion.create({
    project: p._id, assignment: assignment._id, version: (last?.version || 0) + 1,
    quoteNumber: str(b.quoteNumber, 100),
    quoteDate: date(b.quoteDate) || new Date(),
    amount: num(b.amount, { required: true, label: 'Total quotation amount' }),
    pdf: fileObj(b.pdf, { required: true, label: 'Quotation PDF', pdf: true }),
    excel: fileObj(b.excel, { label: 'Excel file', types: ['xls', 'xlsx', 'xlsm', 'csv', 'ods'] }),
    description: str(b.description), notes: str(b.notes), status: 'Submitted', uploadedBy: req.user._id,
  });
  if (assignment.status !== 'Completed') {
    assignment.status = 'Completed';
    assignment.completedAt = new Date();
    await assignment.save();
  }
  await audit(req, { project: p._id, lead: p.lead, action: `Quotation v${q.version} uploaded`, entity: 'QuoteVersion', entityId: q._id, field: 'amount', from: last?.amount, to: q.amount, note: q.quoteNumber });
  await setLeadStatus(req, p.lead, 'Quotation Prepared');
  await setStage(req, p, 'Quotation Upload');
  await notify(req, [...(await ownerAndManagers(p)), assignment.assignedBy], { type: 'quotation', title: `Quotation v${q.version} uploaded: ${p.name}`, message: `${q.quoteNumber} · ₹${q.amount.toLocaleString('en-IN')}`, link: link(p, 'estimation'), project: p._id });
  res.status(201).json(q);
});

/** Customer-review status of a quotation version: Under Review (sent to customer), Revision Requested, Rejected. */
router.put('/journey/quotes/:qid/status', guard('journey'), async (req, res) => {
  must(req, 'decideQuotation', 'Only the Super Admin or a CRE can record the customer decision');
  if (!isValidId(req.params.qid)) throw new ApiError(400, 'Invalid id');
  const q = await QuoteVersion.findById(req.params.qid);
  if (!q) throw new ApiError(404, 'Quotation not found');
  const p = await loadProject(req, q.project);
  if (p.approvedQuote) throw new ApiError(400, 'A quotation is already approved for this project; its versions are locked');
  const status = oneOf(req.body?.status, ['Under Review', 'Revision Requested', 'Rejected'], 'Status');
  if (!status) throw new ApiError(400, 'Select a status (use “Approve” to approve)');
  const allowedFrom = { 'Under Review': ['Submitted', 'Revision Requested'], 'Revision Requested': ['Submitted', 'Under Review'], Rejected: ['Submitted', 'Under Review', 'Revision Requested'] };
  if (!allowedFrom[status].includes(q.status)) throw new ApiError(400, `A ${q.status} quotation cannot be moved to ${status}`);
  const from = q.status;
  q.status = status;
  q.reviewNotes = str(req.body?.notes) || q.reviewNotes;
  q.decidedBy = req.user._id;
  q.decidedAt = new Date();
  await q.save();
  await audit(req, { project: p._id, lead: p.lead, action: `Quotation v${q.version}: ${status}`, entity: 'QuoteVersion', entityId: q._id, field: 'status', from, to: status, note: q.reviewNotes });
  const est = await EstimatorAssignment.findById(q.assignment);
  if (status === 'Under Review') {
    await setLeadStatus(req, p.lead, 'Quotation Sent');
    await setStage(req, p, 'Customer Review');
  } else if (status === 'Revision Requested') {
    await setLeadStatus(req, p.lead, 'Negotiation');
    await setStage(req, p, 'Estimation Preparation', { allowBack: true, reason: q.reviewNotes });
    if (est && est.status !== 'Reassigned') {
      est.status = 'In Progress';
      est.completedAt = undefined;
      await est.save();
    }
    await notify(req, est?.estimator, { type: 'quotation', title: `Revision requested: ${p.name}`, message: `Quotation v${q.version}${q.reviewNotes ? ` · ${q.reviewNotes}` : ''}`, link: link(p, 'estimation'), project: p._id });
  } else {
    await notify(req, [est?.estimator, ...(await managers())], { type: 'quotation', title: `Quotation rejected: ${p.name}`, message: `v${q.version}${q.reviewNotes ? ` · ${q.reviewNotes}` : ''}`, link: link(p, 'estimation'), project: p._id });
  }
  res.json(q);
});

/** Customer approved a quotation (must have gone through customer review). */
router.post('/journey/projects/:id/approval', guard('journey'), async (req, res) => {
  must(req, 'decideQuotation', 'Only the Super Admin or a CRE can confirm quotation approval');
  const p = await loadProject(req);
  if (p.approvedQuote) throw new ApiError(400, 'A quotation is already approved for this project');
  const b = req.body || {};
  if (!isValidId(b.quote)) throw new ApiError(400, 'Select the approved quotation version');
  const q = await QuoteVersion.findOne({ _id: b.quote, project: p._id });
  if (!q) throw new ApiError(404, 'Quotation not found');
  if (q.status !== 'Under Review') throw new ApiError(400, 'Send the quotation to the customer (Under Review) before recording approval');
  q.status = 'Approved';
  q.isFinal = true;
  q.decidedBy = req.user._id;
  q.decidedAt = new Date();
  await q.save();
  await QuoteVersion.updateMany({ project: p._id, _id: { $ne: q._id } }, { isFinal: false });
  p.approvedQuote = q._id;
  p.approvalDate = date(b.approvalDate) || new Date();
  p.approvedAmount = num(b.approvedAmount, { label: 'Approved amount' }) ?? q.amount;
  p.approvedBy = req.user._id;
  p.approvalNotes = str(b.notes);
  p.contractValue = p.approvedAmount;
  await p.save();
  await audit(req, { project: p._id, lead: p.lead, action: `Quotation v${q.version} approved by customer`, entity: 'QuoteVersion', entityId: q._id, field: 'approvedAmount', to: p.approvedAmount, note: p.approvalNotes });
  await setLeadStatus(req, p.lead, 'Converted');
  await setStage(req, p, 'Quotation Approval');
  await setStage(req, p, 'Advance Payment Confirmation');
  await notify(req, [...(await ownerAndManagers(p)), ...(await usersWithRole('Accountant'))], { type: 'quotation', title: `Quotation approved: ${p.name}`, message: `v${q.version} · ₹${p.approvedAmount.toLocaleString('en-IN')} · awaiting advance payment`, link: link(p, 'payment'), project: p._id });
  res.json({ ok: true });
});

/* =====================================================================
 * Advance payments
 * ===================================================================== */
router.post('/journey/projects/:id/payments', guard('journey'), async (req, res) => {
  must(req, 'recordPayment');
  const p = await loadProject(req);
  if (!p.approvedQuote) throw new ApiError(400, 'Record the customer’s quotation approval before the advance payment');
  const b = req.body || {};
  const pay = await AdvancePayment.create({
    project: p._id, quote: p.approvedQuote,
    amount: num(b.amount, { required: true, min: 0.01, label: 'Advance amount' }),
    date: date(b.date) || new Date(),
    method: oneOf(b.method, PAYMENT_MODES, 'Payment method', 'Bank Transfer'),
    reference: str(b.reference, 200), receipt: fileObj(b.receipt, { label: 'Payment receipt' }), notes: str(b.notes),
    status: oneOf(b.status, ['Pending', 'Partially Paid', 'Paid'], 'Payment status', 'Pending'),
    recordedBy: req.user._id,
  });
  await audit(req, { project: p._id, lead: p.lead, action: 'Advance payment recorded', entity: 'AdvancePayment', entityId: pay._id, field: 'amount', to: pay.amount, note: `${pay.method}${pay.reference ? ` · ${pay.reference}` : ''} · ${pay.status}` });
  await notify(req, [...(await usersWithRole('Accountant')), ...(await managers())], { type: 'payment', title: `Advance payment to verify: ${p.name}`, message: `${pay.code} · ₹${pay.amount.toLocaleString('en-IN')} · ${pay.method}`, link: link(p, 'payment'), project: p._id });
  res.status(201).json(pay);
});

router.put('/journey/payments/:pid', guard('journey'), async (req, res) => {
  must(req, 'recordPayment');
  if (!isValidId(req.params.pid)) throw new ApiError(400, 'Invalid id');
  const pay = await AdvancePayment.findById(req.params.pid);
  if (!pay) throw new ApiError(404, 'Payment not found');
  const p = await loadProject(req, pay.project);
  if (pay.status === 'Verified') throw new ApiError(400, 'A verified payment is locked');
  const b = req.body || {};
  const before = pay.toObject();
  if ('amount' in b) pay.amount = num(b.amount, { required: true, min: 0.01, label: 'Advance amount' });
  if ('date' in b) pay.date = date(b.date) || pay.date;
  if (b.method) pay.method = oneOf(b.method, PAYMENT_MODES, 'Payment method');
  if ('reference' in b) pay.reference = str(b.reference, 200);
  if ('receipt' in b) pay.receipt = fileObj(b.receipt, { label: 'Payment receipt' });
  if ('notes' in b) pay.notes = str(b.notes);
  if (b.status) pay.status = oneOf(b.status, ['Pending', 'Partially Paid', 'Paid'], 'Payment status');
  await pay.save();
  await auditChanges(req, { project: p._id, lead: p.lead, action: 'Advance payment updated', entity: 'AdvancePayment', entityId: pay._id }, before, pay.toObject(), ['amount', 'date', 'method', 'reference', 'receipt', 'notes', 'status']);
  res.json(pay);
});

/** Authorised confirmation that the money was received. Creates the finance receipt and may open site-visit assignment. */
router.post('/journey/payments/:pid/verify', guard('journey'), async (req, res) => {
  must(req, 'verifyPayment', 'Only the Super Admin, Admin or Accountant can verify a payment');
  if (!isValidId(req.params.pid)) throw new ApiError(400, 'Invalid id');
  const pay = await AdvancePayment.findById(req.params.pid);
  if (!pay) throw new ApiError(404, 'Payment not found');
  const p = await loadProject(req, pay.project);
  if (pay.status === 'Verified') throw new ApiError(400, 'Payment is already verified');
  const from = pay.status;
  const receipt = await Payment.create({
    category: 'Client Advance', project: p._id, client: p.client, amount: pay.amount, date: pay.date, mode: pay.method,
    reference: pay.reference, notes: `Advance ${pay.code}${pay.notes ? ` · ${pay.notes}` : ''}`, recordedBy: req.user._id,
  });
  pay.status = 'Verified';
  pay.verifiedBy = req.user._id;
  pay.verifiedAt = new Date();
  pay.payment = receipt._id;
  await pay.save();
  await audit(req, { project: p._id, lead: p.lead, action: 'Advance payment verified', entity: 'AdvancePayment', entityId: pay._id, field: 'status', from, to: 'Verified', note: `₹${pay.amount}` });
  const gate = await siteVisitGate(p);
  if (gate.ok) await setStage(req, p, 'Site Visit Assignment');
  await notify(req, await ownerAndManagers(p), {
    type: 'payment', title: `Advance verified: ${p.name}`,
    message: gate.ok ? `₹${pay.amount.toLocaleString('en-IN')} verified · site visit can be assigned` : `₹${pay.amount.toLocaleString('en-IN')} verified · ${gate.reasons.join('; ')}`,
    link: link(p, gate.ok ? 'visits' : 'payment'), project: p._id,
  });
  res.json({ payment: pay, gate });
});

/* =====================================================================
 * Site visits
 * ===================================================================== */
async function ensureRooms(project, req) {
  if (!(await Room.exists({ project: project._id }))) {
    await Room.insertMany(MEASURE_ROOMS.map((r, i) => ({ project: project._id, name: r.name, roomType: r.roomType, sortOrder: i, designStatus: 'Concept' })));
  }
  if (!(await SiteMeasurement.exists({ project: project._id }))) await SiteMeasurement.create({ project: project._id, updatedBy: req.user._id });
}

router.post('/journey/projects/:id/site-visits', guard('journey'), async (req, res) => {
  must(req, 'assignSiteVisit', 'Only the Super Admin or a CRE can assign a site visit');
  const p = await loadProject(req);
  const gate = await siteVisitGate(p);
  if (!gate.ok) throw new ApiError(400, `Site visit cannot be assigned yet: ${gate.reasons.join('; ')}`);
  const b = req.body || {};
  const designers = await userIds(b.designers, ['Designer'], 'Designers');
  const supervisors = await userIds(b.supervisors, ['Site Supervisor', 'Site Engineer'], 'Supervisors');
  if (!designers.length && !supervisors.length) throw new ApiError(400, 'Assign at least one designer or supervisor');
  const lead = await Lead.findById(p.lead).lean();
  const v = await SiteVisit.create({
    project: p._id, lead: p.lead, client: p.client, date: date(b.date, { required: true, label: 'Visit date' }), time: str(b.time, 20),
    address: str(b.address) || p.siteAddress || lead?.siteAddress, designers, supervisors,
    instructions: str(b.instructions), priority: oneOf(b.priority, PRIORITIES, 'Priority', 'Medium'), assignmentNotes: str(b.assignmentNotes),
    assignedBy: req.user._id, status: 'Assigned', requirement: lead?.requirement,
  });
  await ensureRooms(p, req);
  await audit(req, { project: p._id, lead: p.lead, action: 'Site visit assigned', entity: 'SiteVisit', entityId: v._id, field: 'team', to: { designers, supervisors }, note: `${v.code} on ${v.date.toISOString().slice(0, 10)}${v.time ? ` ${v.time}` : ''}` });
  await setStage(req, p, 'Site Measurement Collection');
  await notify(req, [...designers, ...supervisors], { type: 'siteVisit', title: `Site visit assigned: ${p.name}`, message: `${v.code} · ${v.date.toISOString().slice(0, 10)}${v.time ? ` ${v.time}` : ''} · ${v.address || ''}`, link: link(p, 'visits'), project: p._id });
  res.status(201).json(v);
});

const TEAM_STATUSES = ['Accepted', 'Scheduled', 'In Progress', 'Measurements Completed', 'Pending Review'];

router.put('/journey/site-visits/:vid', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.vid)) throw new ApiError(400, 'Invalid id');
  const v = await SiteVisit.findById(req.params.vid);
  if (!v || !v.project) throw new ApiError(404, 'Site visit not found');
  const p = await loadProject(req, v.project);
  const b = req.body || {};
  const coordinator = canDo(req.user.role, 'assignSiteVisit');
  const member = v.designers.some((d) => same(d, req.user._id)) || v.supervisors.some((s) => same(s, req.user._id));
  if (!coordinator && !(member && canDo(req.user.role, 'updateSiteVisit'))) throw new ApiError(403, 'Only the assigned team or a coordinator can update this visit');
  const before = v.toObject();
  let newMembers = [];
  if (coordinator) {
    if ('designers' in b) v.designers = await userIds(b.designers, ['Designer'], 'Designers');
    if ('supervisors' in b) v.supervisors = await userIds(b.supervisors, ['Site Supervisor', 'Site Engineer'], 'Supervisors');
    if (!v.designers.length && !v.supervisors.length) throw new ApiError(400, 'Keep at least one designer or supervisor on the visit');
    newMembers = [...v.designers, ...v.supervisors].filter((x) => ![...before.designers, ...before.supervisors].some((y) => same(x, y)));
    if (b.date) v.date = date(b.date, { label: 'Visit date' });
    if ('time' in b) v.time = str(b.time, 20);
    if ('address' in b) v.address = str(b.address);
    if ('instructions' in b) v.instructions = str(b.instructions);
    if (b.priority) v.priority = oneOf(b.priority, PRIORITIES, 'Priority');
    if ('assignmentNotes' in b) v.assignmentNotes = str(b.assignmentNotes);
  }
  if ('observations' in b && (member || coordinator)) v.observations = str(b.observations);
  if (b.status && b.status !== v.status) {
    const status = oneOf(b.status, SITE_VISIT_STATUS, 'Status');
    if (!coordinator && !TEAM_STATUSES.includes(status)) throw new ApiError(403, `Only a coordinator can mark a visit ${status}`);
    if (['Completed', 'Cancelled'].includes(v.status) && !coordinator) throw new ApiError(400, `This visit is already ${v.status}`);
    if (status === 'Measurements Completed' && !(await Room.exists({ project: p._id, measuredAt: { $ne: null } })) && !(await SiteMeasurement.exists({ project: p._id, $or: [{ overallMeasurements: { $ne: null } }, { 'photos.0': { $exists: true } }] }))) {
      throw new ApiError(400, 'Enter the site measurements before marking them completed');
    }
    v.status = status;
    if (status === 'Accepted' && !v.acceptedBy.some((x) => same(x.user, req.user._id))) v.acceptedBy.push({ user: req.user._id });
    if (status === 'Completed') v.completedAt = new Date();
  }
  await v.save();
  await auditChanges(req, { project: p._id, lead: p.lead, action: 'Site visit updated', entity: 'SiteVisit', entityId: v._id }, before, v.toObject(), ['status', 'designers', 'supervisors', 'date', 'time', 'address', 'instructions', 'priority', 'assignmentNotes', 'observations']);
  if (newMembers.length) await notify(req, newMembers, { type: 'siteVisit', title: `Site visit assigned: ${p.name}`, message: `${v.code} · ${v.date.toISOString().slice(0, 10)}`, link: link(p, 'visits'), project: p._id });
  if (before.status !== v.status) {
    if (v.status === 'Measurements Completed') {
      await setStage(req, p, 'Shared Measurement Access');
      const designers = [...(await SiteVisit.find({ project: p._id }).distinct('designers')), ...(await DesignTask.find({ project: p._id }).distinct('designer'))];
      await notify(req, [...designers, ...(await ownerAndManagers(p)), ...(await usersWithRole('Project Manager'))], { type: 'measurement', title: `Measurements uploaded: ${p.name}`, message: `${v.code} · shared with all designers on the project`, link: link(p, 'measurements'), project: p._id });
    } else {
      await notify(req, [v.assignedBy, ...(await managers())], { type: 'siteVisit', title: `Site visit ${v.status}: ${p.name}`, message: `${v.code} · by ${req.user.name}`, link: link(p, 'visits'), project: p._id });
    }
  }
  res.json(v);
});

/* =====================================================================
 * Measurements (project-level, shared by all designers; full change history)
 * ===================================================================== */
async function canMeasure(req, p) {
  if (isManager(req.user)) return;
  if (!canDo(req.user.role, 'editMeasurements') || !(await onSiteTeam(req.user, p._id))) throw new ApiError(403, 'Only the designers / supervisors on the site visit can enter measurements');
}
const MEASURE_GENERAL = ['propertyDetails', 'overallMeasurements', 'siteConditions', 'ceilingHeight', 'wallDimensions', 'notes'];

router.put('/journey/projects/:id/measurement', guard('journey'), async (req, res) => {
  const p = await loadProject(req);
  await canMeasure(req, p);
  if (!(await SiteVisit.exists({ project: p._id }))) throw new ApiError(400, 'Assign a site visit first');
  const b = req.body || {};
  const m = (await SiteMeasurement.findOne({ project: p._id })) || new SiteMeasurement({ project: p._id });
  const before = m.toObject();
  for (const k of MEASURE_GENERAL) if (k in b) m[k] = str(b[k]);
  if ('photos' in b) m.photos = urls(b.photos) || [];
  if ('floorPlans' in b) m.floorPlans = urls(b.floorPlans) || [];
  m.updatedBy = req.user._id;
  await m.save();
  await auditChanges(req, { project: p._id, lead: p.lead, action: 'Site measurements updated', entity: 'SiteMeasurement', entityId: m._id }, before, m.toObject(), [...MEASURE_GENERAL, 'photos', 'floorPlans']);
  res.json(m);
});

router.post('/journey/projects/:id/rooms', guard('journey'), async (req, res) => {
  const p = await loadProject(req);
  if (!canDo(req.user.role, 'assignDesign')) await canMeasure(req, p);
  const name = str(req.body?.name, 100);
  if (!name) throw new ApiError(400, 'Room name is required');
  if (await Room.exists({ project: p._id, name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' } })) throw new ApiError(400, `A room named “${name}” already exists`);
  const last = await Room.findOne({ project: p._id }).sort('-sortOrder').lean();
  const room = await Room.create({ project: p._id, name, roomType: oneOf(req.body?.roomType, ROOM_TYPES, 'Room type', 'Other'), sortOrder: (last?.sortOrder ?? -1) + 1 });
  await audit(req, { project: p._id, lead: p.lead, action: `Room added: ${name}`, entity: 'Room', entityId: room._id });
  res.status(201).json(room);
});

const MEASURE_FIELDS = ['walls', 'doors', 'windows', 'electrical', 'plumbing', 'notes'];
router.put('/journey/rooms/:rid/measure', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.rid)) throw new ApiError(400, 'Invalid id');
  const room = await Room.findById(req.params.rid);
  if (!room) throw new ApiError(404, 'Room not found');
  const p = await loadProject(req, room.project);
  await canMeasure(req, p);
  const b = req.body || {};
  const mb = b.measure || {};
  const before = { measure: room.toObject().measure || {}, photos: [...room.photos], name: room.name };
  const measure = { ...(room.toObject().measure || {}) };
  for (const k of ['length', 'width', 'height']) if (k in mb) measure[k] = num(mb[k], { label: k[0].toUpperCase() + k.slice(1) });
  if (mb.unit) measure.unit = oneOf(mb.unit, ['ft', 'in', 'm', 'mm'], 'Unit');
  for (const k of MEASURE_FIELDS) if (k in mb) measure[k] = str(mb[k]);
  room.measure = measure;
  if ('photos' in b) room.photos = urls(b.photos) || [];
  if (b.name) room.name = str(b.name, 100);
  if (b.roomType) room.roomType = oneOf(b.roomType, ROOM_TYPES, 'Room type');
  if (measure.length && measure.width) room.areaSqft = round2(measure.unit === 'm' ? measure.length * measure.width * 10.7639 : measure.unit === 'in' ? (measure.length * measure.width) / 144 : measure.unit === 'mm' ? measure.length * measure.width * 1.07639e-5 : measure.length * measure.width);
  room.measuredBy = req.user._id;
  room.measuredAt = new Date();
  await room.save();
  await auditChanges(req, { project: p._id, lead: p.lead, action: `Measurements updated: ${room.name}`, entity: 'Room', entityId: room._id }, before, { measure: room.toObject().measure, photos: room.photos, name: room.name }, ['measure', 'photos', 'name']);
  res.json(room);
});

router.delete('/journey/rooms/:rid', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.rid)) throw new ApiError(400, 'Invalid id');
  const room = await Room.findById(req.params.rid);
  if (!room) throw new ApiError(404, 'Room not found');
  const p = await loadProject(req, room.project);
  if (!canDo(req.user.role, 'assignDesign')) await canMeasure(req, p);
  if ((await DesignTask.exists({ room: room._id })) || (await DesignVersion.exists({ room: room._id }))) throw new ApiError(400, 'This room has design work and cannot be removed');
  if (room.measuredAt || room.photos.length) throw new ApiError(400, 'This room already has measurements; clear them instead of deleting the room');
  await room.deleteOne();
  await audit(req, { project: p._id, lead: p.lead, action: `Room removed: ${room.name}`, entity: 'Room', entityId: room._id });
  res.json({ ok: true });
});

/* =====================================================================
 * Room-wise design tasks
 * ===================================================================== */
async function measurementDone(projectId) {
  return SiteVisit.exists({ project: projectId, status: { $in: ['Measurements Completed', 'Pending Review', 'Completed'] } });
}

router.post('/journey/projects/:id/design-tasks', guard('journey'), async (req, res) => {
  must(req, 'assignDesign', 'Only the Super Admin or a project manager can assign design work');
  const p = await loadProject(req);
  if (!(await measurementDone(p._id))) throw new ApiError(400, 'Site measurements must be completed before assigning designers');
  const b = req.body || {};
  if (!isValidId(b.room)) throw new ApiError(400, 'Select a room');
  const room = await Room.findOne({ _id: b.room, project: p._id });
  if (!room) throw new ApiError(404, 'Room not found on this project');
  if (await DesignTask.exists({ room: room._id })) throw new ApiError(400, `${room.name} is already assigned — reassign it instead`);
  const [designer] = await userIds(b.designer, ['Designer'], 'Designer');
  if (!designer) throw new ApiError(400, 'Select a designer');
  const t = await DesignTask.create({
    project: p._id, room: room._id, designer, assignedBy: req.user._id, dueDate: date(b.dueDate, { label: 'Deadline' }),
    priority: oneOf(b.priority, PRIORITIES, 'Priority', 'Medium'), instructions: str(b.instructions),
    history: [{ action: 'Assigned', designer, status: 'Pending', note: str(b.instructions, 500), by: req.user._id }],
  });
  room.designer = designer;
  await room.save();
  await audit(req, { project: p._id, lead: p.lead, action: `Design assigned: ${room.name}`, entity: 'DesignTask', entityId: t._id, field: 'designer', to: designer });
  await setStage(req, p, 'Room-wise Designer Assignment');
  await notify(req, designer, { type: 'design', title: `Room assigned: ${room.name} · ${p.name}`, message: `${t.code} · ${t.priority} priority${t.dueDate ? ` · due ${t.dueDate.toISOString().slice(0, 10)}` : ''}`, link: link(p, 'designs'), project: p._id });
  res.status(201).json(t);
});

router.put('/journey/design-tasks/:tid', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.tid)) throw new ApiError(400, 'Invalid id');
  const t = await DesignTask.findById(req.params.tid).populate('room', 'name');
  if (!t) throw new ApiError(404, 'Design task not found');
  const p = await loadProject(req, t.project);
  const manager = canDo(req.user.role, 'assignDesign');
  const mine = same(t.designer, req.user._id) && canDo(req.user.role, 'uploadDesign');
  if (!manager && !mine) throw new ApiError(403, 'Only the assigned designer or a manager can update this task');
  const b = req.body || {};
  const before = t.toObject();
  let reassigned = null;
  if (manager) {
    if (b.designer && !same(b.designer, t.designer)) {
      const [d] = await userIds(b.designer, ['Designer'], 'Designer');
      reassigned = d;
      t.history.push({ action: 'Reassigned', designer: d, status: t.status, note: str(b.note, 500), by: req.user._id });
      t.designer = d;
      await Room.updateOne({ _id: t.room._id }, { designer: d });
    }
    if ('dueDate' in b) t.dueDate = date(b.dueDate, { label: 'Deadline' });
    if (b.priority) t.priority = oneOf(b.priority, PRIORITIES, 'Priority');
    if ('instructions' in b) t.instructions = str(b.instructions);
  }
  if (b.status && b.status !== t.status) {
    const status = oneOf(b.status, DESIGN_TASK_STATUS, 'Status');
    if (!manager && !['Pending', 'In Progress'].includes(status)) throw new ApiError(403, 'Upload a design version to move the task forward');
    t.history.push({ action: 'Status changed', designer: t.designer, status, note: str(b.note, 500), by: req.user._id });
    t.status = status;
    t.completedAt = status === 'Completed' ? new Date() : undefined;
  }
  await t.save();
  await auditChanges(req, { project: p._id, lead: p.lead, action: `Design task updated: ${t.room.name}`, entity: 'DesignTask', entityId: t._id }, before, t.toObject(), ['designer', 'status', 'dueDate', 'priority', 'instructions']);
  if (reassigned) {
    await notify(req, reassigned, { type: 'design', title: `Room assigned: ${t.room.name} · ${p.name}`, message: `${t.code} reassigned to you`, link: link(p, 'designs'), project: p._id });
    await notify(req, before.designer, { type: 'design', title: `Room reassigned: ${t.room.name}`, message: `${t.code} on ${p.name} moved to another designer`, link: link(p, 'designs'), project: p._id });
  }
  res.json(t);
});

/* =====================================================================
 * Design versions (never overwritten)
 * ===================================================================== */
async function syncFinalStage(req, p) {
  const tasks = await DesignTask.find({ project: p._id }).select('room').lean();
  if (!tasks.length) return;
  const finals = await DesignVersion.find({ project: p._id, status: 'Finalized' }).distinct('room');
  if (tasks.every((t) => finals.some((r) => same(r, t.room)))) {
    await setStage(req, p, 'Final Design Approval');
    await notify(req, [...(await managers()), ...(await usersWithRole('Project Manager'))], { type: 'design', title: `All designs finalized: ${p.name}`, message: 'Ready to mark the project complete', link: link(p), project: p._id });
  }
}

router.post('/journey/rooms/:rid/designs', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.rid)) throw new ApiError(400, 'Invalid id');
  const room = await Room.findById(req.params.rid);
  if (!room) throw new ApiError(404, 'Room not found');
  const p = await loadProject(req, room.project);
  const t = await DesignTask.findOne({ room: room._id });
  if (!t) throw new ApiError(400, 'Assign this room to a designer first');
  if (!isManager(req.user) && !(canDo(req.user.role, 'uploadDesign') && same(t.designer, req.user._id))) throw new ApiError(403, 'You can upload designs only for rooms assigned to you');
  if (await DesignVersion.exists({ room: room._id, status: 'Finalized' })) throw new ApiError(400, 'This room’s design is finalized. Ask a manager to reopen it.');
  const b = req.body || {};
  const last = await DesignVersion.findOne({ room: room._id }).sort('-version');
  const version = (last?.version || 0) + 1;
  const status = oneOf(b.status, ['Draft', 'Submitted'], 'Status', 'Submitted');
  const v = await DesignVersion.create({
    project: p._id, room: room._id, task: t._id, version,
    title: str(b.title, 200) || (version === 1 ? 'Initial Design' : `Revision ${version - 1}`),
    file: fileObj(b.file, { required: true, label: 'Design file', types: ['pdf', 'png', 'jpg', 'jpeg', 'webp'] }),
    revisionNotes: str(b.revisionNotes), changeDescription: str(b.changeDescription), status, uploadedBy: req.user._id,
  });
  if (last && last.status === 'Revision Requested') {
    last.status = 'Revised';
    await last.save();
  }
  t.status = status === 'Submitted' ? 'Under Review' : 'In Progress';
  t.history.push({ action: `Uploaded v${version}`, designer: t.designer, status: t.status, note: v.changeDescription, by: req.user._id });
  await t.save();
  await audit(req, { project: p._id, lead: p.lead, action: `Design v${version} uploaded: ${room.name}`, entity: 'DesignVersion', entityId: v._id, note: v.changeDescription || v.title });
  await setStage(req, p, 'Design Upload');
  if (status === 'Submitted') {
    await notify(req, [t.assignedBy, ...(await managers())], { type: 'design', title: `${version === 1 ? 'Design' : 'New design version'} uploaded: ${room.name}`, message: `${p.name} · v${version} by ${req.user.name}`, link: link(p, 'designs'), project: p._id });
  }
  res.status(201).json(v);
});

router.put('/journey/designs/:did/status', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.did)) throw new ApiError(400, 'Invalid id');
  const v = await DesignVersion.findById(req.params.did).populate('room', 'name');
  if (!v) throw new ApiError(404, 'Design version not found');
  const p = await loadProject(req, v.project);
  const t = await DesignTask.findById(v.task);
  const reviewer = canDo(req.user.role, 'reviewDesign');
  const owner = t && same(t.designer, req.user._id) && canDo(req.user.role, 'uploadDesign');
  const status = oneOf(req.body?.status, DESIGN_VERSION_STATUS, 'Status');
  if (!status || status === v.status) throw new ApiError(400, 'Select a new status');
  if (!reviewer && !(owner && v.status === 'Draft' && status === 'Submitted')) throw new ApiError(403, 'Only a reviewer can change this design’s status');
  const latest = await DesignVersion.findOne({ room: v.room._id }).sort('-version').lean();
  if (['Approved', 'Finalized', 'Under Review'].includes(status) && latest.version !== v.version) throw new ApiError(400, `Only the latest version (v${latest.version}) can be ${status.toLowerCase()}`);
  if (status === 'Finalized' && !['Approved', 'Under Review', 'Submitted'].includes(v.status)) throw new ApiError(400, 'Only a submitted / approved design can be finalized');
  const from = v.status;
  const note = str(req.body?.note, 2000);
  v.status = status;
  if (reviewer) {
    v.reviewedBy = req.user._id;
    v.reviewedAt = new Date();
  }
  if (note) v.comments.push({ by: req.user._id, text: `[${status}] ${note}` });
  if (status === 'Finalized') {
    v.isFinal = true;
    await DesignVersion.updateMany({ room: v.room._id, _id: { $ne: v._id } }, { isFinal: false });
  } else if (from === 'Finalized') v.isFinal = false;
  await v.save();
  if (t) {
    const map = { Submitted: 'Under Review', 'Under Review': 'Under Review', 'Revision Requested': 'Revision', Approved: 'Under Review', Finalized: 'Completed' };
    if (map[status] && t.status !== map[status]) {
      t.status = map[status];
      t.completedAt = t.status === 'Completed' ? new Date() : undefined;
      t.history.push({ action: `v${v.version} ${status}`, designer: t.designer, status: t.status, note, by: req.user._id });
      await t.save();
    }
  }
  await audit(req, { project: p._id, lead: p.lead, action: `Design v${v.version} ${status}: ${v.room.name}`, entity: 'DesignVersion', entityId: v._id, field: 'status', from, to: status, note });
  if (status === 'Under Review' || status === 'Submitted') await setStage(req, p, 'Design Review');
  if (status === 'Revision Requested') {
    await setStage(req, p, 'Design Revision');
    await notify(req, t?.designer, { type: 'design', title: `Revision requested: ${v.room.name}`, message: `${p.name} · v${v.version}${note ? ` · ${note}` : ''}`, link: link(p, 'designs'), project: p._id });
  } else if (['Approved', 'Finalized'].includes(status)) {
    await notify(req, t?.designer, { type: 'design', title: `Design ${status.toLowerCase()}: ${v.room.name}`, message: `${p.name} · v${v.version}`, link: link(p, 'designs'), project: p._id });
  } else if (status === 'Submitted') {
    await notify(req, [t?.assignedBy, ...(await managers())], { type: 'design', title: `Design submitted: ${v.room.name}`, message: `${p.name} · v${v.version}`, link: link(p, 'designs'), project: p._id });
  }
  if (status === 'Finalized') await syncFinalStage(req, p);
  res.json(v);
});

router.post('/journey/designs/:did/comments', guard('journey'), async (req, res) => {
  if (!isValidId(req.params.did)) throw new ApiError(400, 'Invalid id');
  const v = await DesignVersion.findById(req.params.did).populate('room', 'name');
  if (!v) throw new ApiError(404, 'Design version not found');
  const p = await loadProject(req, v.project);
  const text = str(req.body?.text, 2000);
  if (!text) throw new ApiError(400, 'Write a comment');
  v.comments.push({ by: req.user._id, text });
  await v.save();
  await audit(req, { project: p._id, lead: p.lead, action: `Comment on ${v.room.name} v${v.version}`, entity: 'DesignVersion', entityId: v._id, note: text });
  const t = await DesignTask.findById(v.task).lean();
  await notify(req, [v.uploadedBy, t?.designer, t?.assignedBy], { type: 'design', title: `Comment on ${v.room.name} v${v.version}`, message: `${req.user.name}: ${text.slice(0, 120)}`, link: link(p, 'designs'), project: p._id });
  res.status(201).json(v.comments.at(-1));
});

/* =====================================================================
 * Project documents: every file of the project in one place
 * ===================================================================== */
const fileOf = (u) => ({ url: u, name: decodeURIComponent(u.split('/').pop()) });

router.get('/journey/projects/:id/documents', guard('journey'), async (req, res) => {
  const p = await loadProject(req);
  const [lead, reqDoc, quotes, pays, visits, meas, rooms, designs, docs] = await Promise.all([
    Lead.findById(p.lead).lean(),
    Requirement.findOne({ lead: p.lead }).lean(),
    QuoteVersion.find({ project: p._id }).populate('uploadedBy', 'name').lean(),
    AdvancePayment.find({ project: p._id, receipt: { $ne: null } }).populate('recordedBy', 'name').lean(),
    SiteVisit.find({ project: p._id }).lean(),
    SiteMeasurement.findOne({ project: p._id }).populate('updatedBy', 'name').lean(),
    Room.find({ project: p._id }).populate('measuredBy', 'name').lean(),
    DesignVersion.find({ project: p._id }).populate('uploadedBy', 'name').populate('room', 'name').lean(),
    Document.find({ $or: [{ project: p._id }, { lead: p.lead }] }).populate('uploadedBy', 'name').populate('room', 'name').lean(),
  ]);
  const out = [];
  const add = (category, f, extra = {}) => f?.url && out.push({ category, url: f.url, name: f.name || fileOf(f.url).name, mimeType: f.mimeType, size: f.size, ...extra });
  (lead?.floorPlans || []).forEach((u) => add('Floor Plans', fileOf(u), { title: 'Lead floor plan', date: lead.createdAt, source: 'Lead' }));
  (lead?.referenceImages || []).forEach((u) => add('Reference Images', fileOf(u), { title: 'Reference image', date: lead.createdAt, source: 'Lead' }));
  (reqDoc?.floorPlans || []).forEach((u) => add('Floor Plans', fileOf(u), { title: 'Requirement floor plan', date: reqDoc.updatedAt, source: 'Requirements' }));
  (reqDoc?.attachments || []).forEach((u) => add('Customer Documents', fileOf(u), { title: 'Requirement attachment', date: reqDoc.updatedAt, source: 'Requirements' }));
  for (const q of quotes) {
    add('Quotations', q.pdf, { title: `${q.quoteNumber} · v${q.version}${q.isFinal ? ' (final)' : ''}`, version: q.version, date: q.createdAt, by: q.uploadedBy?.name, status: q.status, source: 'Quotation' });
    add('Quotations', q.excel, { title: `${q.quoteNumber} · v${q.version} Excel`, version: q.version, date: q.createdAt, by: q.uploadedBy?.name, source: 'Quotation' });
  }
  pays.forEach((x) => add('Payment Receipts', x.receipt, { title: `${x.code} · ₹${x.amount}`, date: x.date, by: x.recordedBy?.name, status: x.status, source: 'Advance payment' }));
  visits.forEach((v) => (v.photos || []).forEach((u) => add('Site Photos', fileOf(u), { title: `${v.code} photo`, date: v.date, source: 'Site visit' })));
  (meas?.photos || []).forEach((u) => add('Site Photos', fileOf(u), { title: 'Site photo', date: meas.updatedAt, by: meas.updatedBy?.name, source: 'Measurements' }));
  (meas?.floorPlans || []).forEach((u) => add('Measurements', fileOf(u), { title: 'Measured floor plan', date: meas.updatedAt, by: meas.updatedBy?.name, source: 'Measurements' }));
  rooms.forEach((r) => (r.photos || []).forEach((u) => add('Site Photos', fileOf(u), { title: `${r.name} photo`, room: r.name, date: r.measuredAt, by: r.measuredBy?.name, source: 'Room measurement' })));
  for (const d of designs) {
    const cat = d.isFinal || d.status === 'Finalized' ? 'Final Designs' : d.version === 1 ? 'Initial Designs' : 'Revised Designs';
    add(cat, d.file, { title: `${d.room?.name} · v${d.version} · ${d.title || ''}`, room: d.room?.name, version: d.version, date: d.createdAt, by: d.uploadedBy?.name, status: d.status, source: 'Design' });
  }
  const DOC_MAP = { 'Customer Document': 'Customer Documents', 'Floor Plan': 'Floor Plans', 'Reference Image': 'Reference Images', Quotation: 'Quotations', 'Payment Receipt': 'Payment Receipts', 'Site Photo': 'Site Photos', Measurement: 'Measurements', 'Initial Design': 'Initial Designs', 'Revised Design': 'Revised Designs', 'Final Design': 'Final Designs' };
  docs.forEach((d) => add(DOC_MAP[d.category] || 'Other Documents', { url: d.fileUrl, name: d.fileName, mimeType: d.mimeType, size: d.size }, { title: d.title, version: d.version, room: d.room?.name, date: d.createdAt, by: d.uploadedBy?.name, source: 'Upload', id: d._id }));
  let items = out;
  if (req.query.q) {
    const rx = new RegExp(escapeRegex(req.query.q), 'i');
    items = items.filter((x) => rx.test(x.title) || rx.test(x.name) || rx.test(x.room || ''));
  }
  if (req.query.category) items = items.filter((x) => x.category === req.query.category);
  items.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  res.json({ items, total: items.length });
});

router.post('/journey/projects/:id/documents', guard('journey'), async (req, res) => {
  must(req, 'uploadDocument');
  const p = await loadProject(req);
  const b = req.body || {};
  const files = (Array.isArray(b.files) ? b.files : [b.file]).map((f) => fileObj(f, { label: 'File' })).filter(Boolean);
  if (!files.length) throw new ApiError(400, 'Upload at least one file');
  const category = oneOf(b.category, DOCUMENT_CATEGORIES, 'Category', 'Other');
  const room = isValidId(b.room) && (await Room.exists({ _id: b.room, project: p._id })) ? b.room : undefined;
  const created = [];
  for (const f of files) {
    const title = str(b.title, 200) || f.name;
    const prev = await Document.findOne({ project: p._id, category, title }).sort('-version').lean();
    created.push(await Document.create({ project: p._id, lead: p.lead, room, title, category, fileUrl: f.url, fileName: f.name, mimeType: f.mimeType, size: f.size, uploadedBy: req.user._id, notes: str(b.notes), version: (prev?.version || 0) + 1 }));
  }
  await audit(req, { project: p._id, lead: p.lead, action: `${created.length} document(s) uploaded`, entity: 'Document', note: `${category}: ${created.map((d) => `${d.title} v${d.version}`).join(', ')}` });
  res.status(201).json({ items: created });
});

/* =====================================================================
 * My work (mobile-first home for estimators, designers, supervisors)
 * ===================================================================== */
router.get('/journey/my-work', async (req, res) => {
  const u = req.user._id;
  const today = startOfDay();
  const [estimations, visits, tasks] = await Promise.all([
    EstimatorAssignment.find({ estimator: u, status: { $ne: 'Reassigned' } }).populate({ path: 'project', select: 'name code stage siteAddress', populate: { path: 'client', select: 'name phone' } }).sort('-createdAt').limit(200).lean(),
    SiteVisit.find({ project: { $ne: null }, $or: [{ designers: u }, { supervisors: u }] }).populate({ path: 'project', select: 'name code stage', populate: { path: 'client', select: 'name phone' } }).populate('designers', 'name').populate('supervisors', 'name').sort('-date').limit(200).lean(),
    DesignTask.find({ designer: u }).populate('room', 'name roomType').populate({ path: 'project', select: 'name code stage', populate: { path: 'client', select: 'name' } }).sort('dueDate').limit(300).lean(),
  ]);
  const latest = await DesignVersion.aggregate([
    { $match: { task: { $in: tasks.map((t) => t._id) } } }, { $sort: { version: -1 } },
    { $group: { _id: '$task', version: { $first: '$version' }, status: { $first: '$status' } } },
  ]);
  tasks.forEach((t) => { t.latest = latest.find((l) => same(l._id, t._id)) || null; });
  const open = (a) => ['Pending', 'In Progress'].includes(a.status);
  res.json({
    estimations, siteVisits: visits, designTasks: tasks,
    stats: {
      estimations: {
        total: estimations.length,
        pending: estimations.filter((a) => a.status === 'Pending').length,
        inProgress: estimations.filter((a) => a.status === 'In Progress').length,
        completed: estimations.filter((a) => a.status === 'Completed').length,
        overdue: estimations.filter((a) => open(a) && a.dueDate && a.dueDate < today).length,
      },
      visits: {
        upcoming: visits.filter((v) => !['Completed', 'Cancelled', 'Measurements Completed', 'Pending Review'].includes(v.status)).length,
        today: visits.filter((v) => v.date >= today && v.date <= endOfDay(today)).length,
        done: visits.filter((v) => ['Completed', 'Measurements Completed', 'Pending Review'].includes(v.status)).length,
      },
      design: {
        total: tasks.length,
        active: tasks.filter((t) => t.status !== 'Completed').length,
        revision: tasks.filter((t) => t.status === 'Revision').length,
        overdue: tasks.filter((t) => t.status !== 'Completed' && t.dueDate && t.dueDate < today).length,
        completed: tasks.filter((t) => t.status === 'Completed').length,
      },
    },
  });
});

/* =====================================================================
 * Workflow dashboard (KPIs, charts, filters)
 * ===================================================================== */
router.get('/journey/dashboard', guard('crmDashboard'), async (req, res) => {
  const q = req.query;
  const today = startOfDay();
  const range = q.from || q.to ? { ...(q.from && { $gte: startOfDay(q.from) }), ...(q.to && { $lte: endOfDay(q.to) }) } : null;
  const lf = { ...(range && { createdAt: range }), ...(isValidId(q.cre) && { assignedTo: oid(q.cre) }) };
  const pf = await projectFilter({ query: { from: q.from, to: q.to, cre: q.cre, estimator: q.estimator, designer: q.designer, supervisor: q.supervisor, stage: q.stage }, user: req.user });
  const pids = await Project.find(pf).distinct('_id');
  const inP = { project: { $in: pids } };
  const stageCount = (stages) => Project.countDocuments({ _id: { $in: pids }, stage: { $in: stages } });
  const since = new Date(today.getFullYear(), today.getMonth() - 5, 1);

  const [
    totalLeads, newLeads, followUpsDue, estimatorAssignments, pendingQuotations, quotationsApproved, advancePending,
    visitsScheduled, visitsCompleted, pendingMeasurements, activeDesign, pendingDesignTasks, designsUnderRevision, approvedDesigns,
    completed, leadStatus, stages, monthly, taskStatus, designerLoad, overdueTasks, overdueEstimations,
  ] = await Promise.all([
    Lead.countDocuments(lf),
    Lead.countDocuments({ ...lf, status: 'New Lead' }),
    Lead.countDocuments({ ...lf, status: { $nin: LEAD_CLOSED }, followUpDate: { $lte: endOfDay(today) } }),
    EstimatorAssignment.countDocuments({ ...inP, status: { $in: ['Pending', 'In Progress'] } }),
    stageCount(['Estimator Assignment', 'Estimation Preparation', 'Quotation Upload', 'Customer Review']),
    QuoteVersion.countDocuments({ ...inP, status: 'Approved' }),
    stageCount(['Quotation Approval', 'Advance Payment Confirmation']),
    SiteVisit.countDocuments({ ...inP, status: { $in: ['Assigned', 'Accepted', 'Scheduled', 'In Progress'] } }),
    SiteVisit.countDocuments({ ...inP, status: { $in: ['Measurements Completed', 'Pending Review', 'Completed'] } }),
    stageCount(['Site Visit Assignment', 'Site Measurement Collection']),
    stageCount(['Shared Measurement Access', 'Room-wise Designer Assignment', 'Design Upload', 'Design Review', 'Design Revision']),
    DesignTask.countDocuments({ ...inP, status: { $in: ['Pending', 'In Progress'] } }),
    DesignTask.countDocuments({ ...inP, status: 'Revision' }),
    DesignVersion.countDocuments({ ...inP, status: { $in: ['Approved', 'Finalized'] } }),
    stageCount(['Project Completion']),
    Lead.aggregate([{ $match: lf }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Project.aggregate([{ $match: { _id: { $in: pids } } }, { $group: { _id: '$stage', count: { $sum: 1 } } }]),
    Lead.aggregate([
      { $match: { ...lf, createdAt: { ...(range || {}), $gte: range?.$gte && range.$gte > since ? range.$gte : since } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, leads: { $sum: 1 }, converted: { $sum: { $cond: [{ $eq: ['$status', 'Converted'] }, 1, 0] } } } },
      { $sort: { _id: 1 } },
    ]),
    DesignTask.aggregate([{ $match: inP }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    DesignTask.aggregate([
      { $match: { ...inP, status: { $ne: 'Completed' } } }, { $group: { _id: '$designer', count: { $sum: 1 } } },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } }, { $project: { count: 1, name: { $first: '$u.name' } } },
      { $sort: { count: -1 } }, { $limit: 10 },
    ]),
    DesignTask.countDocuments({ ...inP, status: { $ne: 'Completed' }, dueDate: { $lt: today } }),
    EstimatorAssignment.countDocuments({ ...inP, status: { $in: ['Pending', 'In Progress'] }, dueDate: { $lt: today } }),
  ]);
  const upcomingFollowUps = await Lead.find({ ...lf, status: { $nin: LEAD_CLOSED }, followUpDate: { $ne: null, $lte: endOfDay(addDays(today, 7)) } })
    .populate('assignedTo', 'name').select('code name phone status followUpDate assignedTo').sort('followUpDate').limit(15).lean();
  res.json({
    kpis: {
      totalLeads, newLeads, followUpsDue, estimatorAssignments, pendingQuotations, quotationsApproved, advancePending,
      visitsScheduled, visitsCompleted, pendingMeasurements, activeDesign, pendingDesignTasks, designsUnderRevision, approvedDesigns, completed,
      overdueTasks, overdueEstimations,
    },
    charts: {
      leadStatus: leadStatus.map((x) => ({ status: x._id, count: x.count })),
      stages: PROJECT_STAGES.map((s) => ({ stage: s, count: stages.find((x) => x._id === s)?.count || 0 })),
      monthly: monthly.map((m) => ({ month: m._id, leads: m.leads, converted: m.converted })),
      taskStatus: DESIGN_TASK_STATUS.map((s) => ({ status: s, count: taskStatus.find((x) => x._id === s)?.count || 0 })),
      designerLoad: designerLoad.map((d) => ({ name: d.name || '—', count: d.count })),
    },
    upcomingFollowUps,
  });
});

export default router;
