/**
 * Migration 006 — remove explicit null usernames so the sparse unique index can hold.
 *
 * Why this is needed: `ux_user_username` is unique + sparse. A sparse index skips documents where
 * the field is MISSING, but it still indexes an explicit `Username: null`. Accounts created without
 * a username used to be stored with `Username: null`, so the second such account failed with E11000
 * (a 500), and with two of them already present AdminSeeder cannot build the index at all (it logs
 * and carries on, leaving usernames unenforced). The API now omits a null username
 * ([BsonIgnoreIfNull]) and $unsets it when cleared; this cleans up rows written before that.
 * Empty-string usernames are treated the same way (they are "no username", not a handle).
 *
 * Tracked + idempotent: recorded in AdminDb._migrations; re-running is a no-op, and the update
 * itself matches nothing once applied. Restart the API afterwards so AdminSeeder retries the index.
 *
 * Run:  mongosh "<connection string>" db/migrations/006_unset-null-usernames.mongodb.js
 */

const dbx = db.getSiblingDB('AdminDb');
const MIGRATION_ID = '006_unset-null-usernames';

if (dbx._migrations.findOne({ _id: MIGRATION_ID })) {
  print(`[skip] ${MIGRATION_ID} (already applied)`);
} else {
  const res = dbx.users.updateMany(
    { $or: [{ Username: { $type: 'null' } }, { Username: '' }] },
    { $unset: { Username: '' } });

  dbx._migrations.insertOne({ _id: MIGRATION_ID, appliedAt: new Date() });
  print(`[done] ${MIGRATION_ID} — ${res.modifiedCount} null/empty username(s) unset.`);
}
