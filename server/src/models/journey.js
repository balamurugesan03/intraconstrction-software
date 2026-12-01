import mongoose from 'mongoose';
import { autoCode, opts, ref } from './plugins.js';
import {
  PRIORITIES, ESTIMATION_STATUS, QUOTE_STATUS, ADVANCE_STATUS, PAYMENT_MODES, DESIGN_TASK_STATUS, DESIGN_VERSION_STATUS,
} from '../config/constants.js';

/**
 * Design workflow models: everything hangs off one Project (created from the lead when requirements are collected),
 * so requirements, estimations, quotations, payments, site visits, measurements and designs stay connected.
 * Uploaded files are kept on disk (see /api/uploads); only their metadata lives here.
 */
const fileSchema = new mongoose.Schema({ url: { type: String, required: true }, name: String, mimeType: String, size: Number }, { _id: false });

/* ---------------- Customer requirements (one per lead / project) ---------------- */
const requirementSchema = new mongoose.Schema(
  {
    lead: ref('Lead', { required: true, unique: true }),
    project: ref('Project'),
    summary: String,
    bedrooms: { type: Number, min: 0 },
    kitchen: String,
    livingRoom: String,
    dining: String,
    bathrooms: String,
    wardrobes: String,
    ceiling: String,
    furniture: String,
    materials: String,
    budgetMin: { type: Number, min: 0 },
    budgetMax: { type: Number, min: 0 },
    designStyle: String,
    additional: String,
    floorPlans: [String],
    attachments: [String],
    collectedBy: ref('User'),
    updatedBy: ref('User'),
  },
  opts,
);
export const Requirement = mongoose.model('Requirement', requirementSchema);

/* ---------------- Estimator assignment ---------------- */
const estimatorAssignmentSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true }),
    estimator: ref('User', { required: true }),
    assignedBy: ref('User'),
    assignedDate: { type: Date, default: Date.now },
    dueDate: Date,
    priority: { type: String, enum: PRIORITIES, default: 'Medium' },
    notes: String,
    status: { type: String, enum: ESTIMATION_STATUS, default: 'Pending' },
    startedAt: Date,
    completedAt: Date,
  },
  opts,
);
estimatorAssignmentSchema.index({ project: 1, createdAt: -1 });
estimatorAssignmentSchema.index({ estimator: 1, status: 1 });
autoCode(estimatorAssignmentSchema, 'EST');
export const EstimatorAssignment = mongoose.model('EstimatorAssignment', estimatorAssignmentSchema);

/* ---------------- Quotation version (PDF prepared in Excel outside the app) ---------------- */
const quoteVersionSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true }),
    assignment: ref('EstimatorAssignment'),
    version: { type: Number, required: true },
    quoteNumber: { type: String, required: true, trim: true },
    quoteDate: { type: Date, default: Date.now },
    amount: { type: Number, required: true, min: 0 },
    pdf: { type: fileSchema, required: true },
    excel: fileSchema,
    description: String,
    notes: String,
    status: { type: String, enum: QUOTE_STATUS, default: 'Submitted' },
    isFinal: { type: Boolean, default: false },
    reviewNotes: String,
    uploadedBy: ref('User'),
    decidedBy: ref('User'),
    decidedAt: Date,
  },
  opts,
);
// Versions are never overwritten: one row per (project, version)
quoteVersionSchema.index({ project: 1, version: 1 }, { unique: true });
export const QuoteVersion = mongoose.model('QuoteVersion', quoteVersionSchema);

/* ---------------- Advance payment (needs authorised verification) ---------------- */
const advancePaymentSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true }),
    quote: ref('QuoteVersion'),
    amount: { type: Number, required: true, min: 0.01 },
    date: { type: Date, default: Date.now },
    method: { type: String, enum: PAYMENT_MODES, default: 'Bank Transfer' },
    reference: String,
    receipt: fileSchema,
    notes: String,
    // Pending / Partially Paid / Paid are what the recorder states; only an authorised user can set Verified
    status: { type: String, enum: ADVANCE_STATUS, default: 'Pending' },
    recordedBy: ref('User'),
    verifiedBy: ref('User'),
    verifiedAt: Date,
    // Finance receipt created on verification (keeps project P/L and reports in sync)
    payment: ref('Payment'),
  },
  opts,
);
advancePaymentSchema.index({ project: 1 });
autoCode(advancePaymentSchema, 'ADV');
export const AdvancePayment = mongoose.model('AdvancePayment', advancePaymentSchema);

/* ---------------- General site measurement (one per project, shared by all designers) ---------------- */
const siteMeasurementSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true, unique: true }),
    siteVisit: ref('SiteVisit'),
    propertyDetails: String,
    overallMeasurements: String,
    siteConditions: String,
    ceilingHeight: String,
    wallDimensions: String,
    notes: String,
    photos: [String],
    floorPlans: [String],
    updatedBy: ref('User'),
  },
  opts,
);
export const SiteMeasurement = mongoose.model('SiteMeasurement', siteMeasurementSchema);

/* ---------------- Room-wise design task ---------------- */
const designTaskSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true }),
    room: ref('Room', { required: true }),
    designer: ref('User', { required: true }),
    assignedBy: ref('User'),
    dueDate: Date,
    priority: { type: String, enum: PRIORITIES, default: 'Medium' },
    instructions: String,
    status: { type: String, enum: DESIGN_TASK_STATUS, default: 'Pending' },
    history: [
      {
        action: String,
        designer: ref('User'),
        status: String,
        note: String,
        by: ref('User'),
        at: { type: Date, default: Date.now },
      },
    ],
    completedAt: Date,
  },
  opts,
);
designTaskSchema.index({ project: 1 });
designTaskSchema.index({ designer: 1, status: 1 });
// One live task per room (reassigning changes the designer instead of creating a duplicate)
designTaskSchema.index({ room: 1 }, { unique: true });
autoCode(designTaskSchema, 'DT');
export const DesignTask = mongoose.model('DesignTask', designTaskSchema);

/* ---------------- Design version (every upload is a new version; never overwritten) ---------------- */
const designVersionSchema = new mongoose.Schema(
  {
    project: ref('Project', { required: true }),
    room: ref('Room', { required: true }),
    task: ref('DesignTask'),
    version: { type: Number, required: true },
    title: String,
    file: { type: fileSchema, required: true },
    revisionNotes: String,
    changeDescription: String,
    status: { type: String, enum: DESIGN_VERSION_STATUS, default: 'Submitted' },
    isFinal: { type: Boolean, default: false },
    uploadedBy: ref('User'),
    reviewedBy: ref('User'),
    reviewedAt: Date,
    comments: [{ by: ref('User'), text: { type: String, required: true }, at: { type: Date, default: Date.now } }],
  },
  opts,
);
designVersionSchema.index({ room: 1, version: 1 }, { unique: true });
designVersionSchema.index({ project: 1 });
export const DesignVersion = mongoose.model('DesignVersion', designVersionSchema);

/* ---------------- Stored in-app notifications (assignments, uploads, approvals) ---------------- */
const notificationSchema = new mongoose.Schema(
  {
    user: ref('User', { required: true }),
    type: String,
    title: { type: String, required: true },
    message: String,
    link: String,
    project: ref('Project'),
    by: ref('User'),
    read: { type: Boolean, default: false },
  },
  opts,
);
notificationSchema.index({ user: 1, read: 1, createdAt: -1 });
export const Notification = mongoose.model('Notification', notificationSchema);

/* ---------------- Audit log / project activity timeline ---------------- */
const auditSchema = new mongoose.Schema(
  {
    project: ref('Project'),
    lead: ref('Lead'),
    user: ref('User'),
    action: { type: String, required: true },
    entity: String,
    entityId: mongoose.Schema.Types.ObjectId,
    field: String,
    from: mongoose.Schema.Types.Mixed,
    to: mongoose.Schema.Types.Mixed,
    note: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.index({ project: 1, createdAt: -1 });
auditSchema.index({ lead: 1, createdAt: -1 });
auditSchema.index({ entityId: 1, createdAt: -1 });
export const AuditLog = mongoose.model('AuditLog', auditSchema);
