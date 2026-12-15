/**
 * Migration 007 — prune permission keys that no longer exist in PermissionCatalog.
 *
 * Why this is needed: the Roles screen offered admin-scope keys that nothing enforces — the pages
 * behind them are gated by the fixed Admin role (users, roles, groups, settings, analytics, health),
 * are open to every signed-in user (dashboard, security, search), or the action keys were never
 * checked anywhere. Granting them changed nothing while implying delegated access. They were removed
 * from PermissionCatalog and from the seeded system roles; this removes them from data:
 *   1. $pull them from every custom role's WebsiteGrants[].Permissions (system roles are rewritten
 *      by the API at startup anyway; pulling from them too is harmless).
 *   2. Drop any "admin" grant left with no permissions (the API never stores an empty admin grant).
 *   3. Deactivate their seeded (IsSystem) rows in permission_definitions, so the Roles screen and
 *      PermissionMasterService.IsValidAsync stop offering/accepting them. Rows are deactivated, not
 *      deleted, to keep the history.
 *
 * This only ever narrows what the UI implies; enforcement is unchanged (no key here gated anything).
 *
 * Tracked + idempotent: recorded in AdminDb._migrations; each step matches nothing once applied.
 *
 * Run:  mongosh "<connection string>" db/migrations/007_prune-dead-permissions.mongodb.js
 */

const dbx = db.getSiblingDB('AdminDb');
const MIGRATION_ID = '007_prune-dead-permissions';

const DEAD_KEYS = [
  'page.dashboard',
  'page.security',
  'page.search',
  'page.analytics',
  'page.users',
  'page.settings',
  'page.roles',
  'page.groups',
  'page.health',
  'action.users.manage',
  'action.roles.manage',
  'action.groups.manage',
  'action.settings.manage',
];

if (dbx._migrations.findOne({ _id: MIGRATION_ID })) {
  print(`[skip] ${MIGRATION_ID} (already applied)`);
} else {
  const pulled = dbx.custom_roles.updateMany(
    { 'WebsiteGrants.Permissions': { $in: DEAD_KEYS } },
    {
      $pull: { 'WebsiteGrants.$[].Permissions': { $in: DEAD_KEYS } },
      $set: { UpdatedAt: new Date() },
    });

  const emptied = dbx.custom_roles.updateMany(
    { WebsiteGrants: { $elemMatch: { WebsiteKey: 'admin', Permissions: { $size: 0 } } } },
    { $pull: { WebsiteGrants: { WebsiteKey: 'admin', Permissions: { $size: 0 } } } });

  const deactivated = dbx.permission_definitions.updateMany(
    { Key: { $in: DEAD_KEYS }, IsSystem: true, IsActive: true },
    { $set: { IsActive: false, UpdatedAt: new Date() } });

  dbx._migrations.insertOne({ _id: MIGRATION_ID, appliedAt: new Date() });
  print(`[done] ${MIGRATION_ID} — ${pulled.modifiedCount} role(s) pruned, ` +
        `${emptied.modifiedCount} empty admin grant(s) dropped, ` +
        `${deactivated.modifiedCount} permission definition(s) deactivated.`);
}
