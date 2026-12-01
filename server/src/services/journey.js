import mongoose from 'mongoose';
import {
  Project, Lead, SiteVisit, EstimatorAssignment, DesignTask, Notification, AuditLog, User, Setting, AdvancePayment, QuoteVersion,
} from '../models/index.js';
import { PROJECT_STAGES, LEAD_STATUS, LEAD_CLOSED } from '../config/constants.js';
import { canDo, isAdmin } from '../config/permissions.js';
import { ApiError, isValidId, round2 } from '../utils/helpers.js';

const idOf = (v) => String(v?._id || v);

/* ---------------- Audit trail ---------------- */
/** Records one entry on the project / lead activity timeline. Never throws (auditing must not break the action). */
export async function audit(req, entry) {
  try {
    await AuditLog.create({ user: req?.user?._id, ...entry });
  } catch (e) {
    console.error('audit failed', e.message);
  }
}

const plain = (v) => (v == null || v === '' ? null : JSON.parse(JSON.stringify(v)));

/** Field-level differences between two plain snapshots: { field: { from, to } }. */
export function diff(before = {}, after = {}, fields) {
  const out = {};
  for (const f of fields) {
    const a = plain(before[f]);
    const b = plain(after[f]);
    if (JSON.stringify(a) !== JSON.stringify(b)) out[f] = { from: a, to: b };
  }
  return out;
}

/** Writes one audit row per changed field. */
export async function auditChanges(req, base, before, after, fields) {
  const changes = diff(before, after, fields);
  for (const [field, { from, to }] of Object.entries(changes)) await audit(req, { ...base, field, from, to });
  return changes;
}

/* ---------------- In-app notifications ---------------- */
/** Notify users (ids or docs). The acting user is skipped. */
export async function notify(req, users, { type, title, message, link, project }) {
  const me = idOf(req?.user?._id);
  const ids = [...new Set((Array.isArray(users) ? users : [users]).filter(Boolean).map(idOf))].filter((u) => u !== me && isValidId(u));
  if (!ids.length) return;
  try {
    await Notification.insertMany(ids.map((user) => ({ user, type, title, message, link, project, by: req?.user?._id })));
  } catch (e) {
    console.error('notify failed', e.message);
  }
}

/** Active users with one of the roles (e.g. tell every Super Admin). */
export const usersWithRole = (...roles) => User.find({ role: { $in: roles }, active: true }).distinct('_id');

/* ---------------- Lead status ---------------- */
/** Moves a lead forward through LEAD_STATUS (never backwards, never out of Converted / Lost unless `force`). */
export async function setLeadStatus(req, leadId, status, { force = false } = {}) {
  if (!leadId) return;
  const lead = await Lead.findById(leadId);
  if (!lead || lead.status === status) return;
  if (!force && LEAD_CLOSED.includes(lead.status)) return;
  if (!force && LEAD_STATUS.indexOf(status) < LEAD_STATUS.indexOf(lead.status)) return;
  const from = lead.status;
  lead.status = status;
  await lead.save();
  await audit(req, { lead: lead._id, project: lead.project, action: 'Lead status changed', entity: 'Lead', entityId: lead._id, field: 'status', from, to: status });
}

/* ---------------- Project stage ---------------- */
const stageIdx = (s) => PROJECT_STAGES.indexOf(s);
// Design review loops between upload, review and revision, so those may move in either direction.
const DESIGN_LOOP = ['Design Upload', 'Design Review', 'Design Revision'];

/**
 * Sets the project's lifecycle stage and records the change.
 *  - normally only moves forward;
 *  - `allowBack` lets a business event move it back (e.g. the customer asks for a quotation revision);
 *  - `override` (Super Admin only, with reason) may set any stage.
 */
export async function setStage(req, project, stage, { allowBack = false, override = false, reason } = {}) {
  if (stageIdx(stage) < 0) throw new ApiError(400, `Unknown stage: ${stage}`);
  const p = project instanceof mongoose.Document ? project : await Project.findById(project);
  if (!p || p.stage === stage) return p;
  const back = stageIdx(stage) < stageIdx(p.stage);
  const loop = DESIGN_LOOP.includes(stage) && DESIGN_LOOP.includes(p.stage);
  if (back && !allowBack && !override && !loop) return p;
  const from = p.stage;
  p.stage = stage;
  p.stageHistory.push({ stage, from, by: req?.user?._id, reason, override });
  if (stage === 'Project Completion') p.status = 'Completed';
  else if (stageIdx(stage) >= stageIdx('Site Visit Assignment') && p.status === 'Planning') p.status = 'Ongoing';
  await p.save();
  await audit(req, {
    project: p._id, lead: p.lead, action: override ? 'Stage overridden' : 'Stage changed', entity: 'Project', entityId: p._id,
    field: 'stage', from, to: stage, note: reason,
  });
  return p;
}

/* ---------------- Access ---------------- */
const UNRESTRICTED = ['Super Admin', 'Admin', 'Project Manager', 'Customer Relationship Executive', 'Sales Executive', 'Accountant'];

/**
 * Workflow project ids a user may open, or `null` = all.
 * Estimators see projects assigned to them; designers / supervisors / site engineers see projects
 * whose site visit or design tasks they are on. Every designer on a project shares its measurements.
 */
export async function journeyProjectIds(user) {
  if (UNRESTRICTED.includes(user.role)) return null;
  const sets = await Promise.all([
    // A reassigned estimator no longer sees the project
    EstimatorAssignment.find({ estimator: user._id, status: { $ne: 'Reassigned' } }).distinct('project'),
    SiteVisit.find({ project: { $ne: null }, $or: [{ designers: user._id }, { supervisors: user._id }, { visitedBy: user._id }] }).distinct('project'),
    DesignTask.find({ designer: user._id }).distinct('project'),
  ]);
  return [...new Set(sets.flat().map(String))];
}

/** Loads a workflow project the user may access, or throws 404/403. */
export async function loadProject(req, id = req.params.id) {
  if (!isValidId(id)) throw new ApiError(400, 'Invalid project id');
  const p = await Project.findOne({ _id: id, lead: { $ne: null } });
  if (!p) throw new ApiError(404, 'Project not found');
  const ids = await journeyProjectIds(req.user);
  if (ids && !ids.includes(String(p._id))) throw new ApiError(403, 'This project is not assigned to you');
  return p;
}

/** Throws 403 unless the user's role may perform the workflow action. */
export function must(req, action, message) {
  if (!canDo(req.user.role, action)) throw new ApiError(403, message || `Your role (${req.user.role}) cannot do this`);
}

export const isManager = (u) => isAdmin(u.role);

/** Is the user one of the people sent on any of the project's site visits? */
export const onSiteTeam = async (user, projectId) =>
  !!(await SiteVisit.exists({ project: projectId, status: { $ne: 'Cancelled' }, $or: [{ designers: user._id }, { supervisors: user._id }] }));

/* ---------------- Site-visit gate (configured by the Super Admin) ---------------- */
export async function workflowRules() {
  const s = await Setting.findOne({ key: 'company' }).lean();
  return { requireQuoteApproval: true, requireVerifiedAdvance: true, minAdvancePercent: 0, ...(s?.workflow || {}) };
}

/** Whether a site visit may be assigned for the project, and why not. */
export async function siteVisitGate(project) {
  const rules = await workflowRules();
  const reasons = [];
  const approved = project.approvedQuote ? await QuoteVersion.findById(project.approvedQuote).lean() : null;
  if (rules.requireQuoteApproval && approved?.status !== 'Approved') reasons.push('The customer has not approved a quotation yet');
  const [agg] = await AdvancePayment.aggregate([
    { $match: { project: project._id, status: 'Verified' } },
    { $group: { _id: null, sum: { $sum: '$amount' } } },
  ]);
  const verified = round2(agg?.sum || 0);
  const base = project.approvedAmount || approved?.amount || 0;
  const required = round2((base * Number(rules.minAdvancePercent || 0)) / 100);
  if (rules.requireVerifiedAdvance) {
    if (verified <= 0) reasons.push('No advance payment has been verified yet');
    else if (verified < required) reasons.push(`Verified advance ₹${verified} is below the required ₹${required} (${rules.minAdvancePercent}%)`);
  }
  return { ok: reasons.length === 0, reasons, verified, required, rules };
}
