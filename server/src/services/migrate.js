import { Lead } from '../models/index.js';
import { LEAD_STATUS_MIGRATION } from '../config/constants.js';

/**
 * Idempotent data migrations, run on every server start.
 * Lead statuses from before the design-workflow release are mapped to the new pipeline
 * (e.g. Won -> Converted, Quoted -> Quotation Sent), so existing data keeps working.
 */
export async function runMigrations() {
  let moved = 0;
  for (const [from, to] of Object.entries(LEAD_STATUS_MIGRATION)) {
    // Bypass validation: the old values are no longer in the enum
    const r = await Lead.collection.updateMany({ status: from }, { $set: { status: to } });
    moved += r.modifiedCount;
  }
  if (moved) console.log(`✔ Migrated ${moved} lead status value(s) to the new pipeline`);
}
