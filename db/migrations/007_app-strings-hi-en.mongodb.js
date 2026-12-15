/**
 * Migration 007 — Hindi and English for app strings the family sites (content-blog, …) now render
 * through the shared LocalizationClient.
 *
 * Why this is needed: those sites read their strings from this API's catalogue (AdminDb.translations).
 * A key the catalogue does not have renders as the key name itself, so each row must exist in BOTH
 * languages for a Hindi page to be fully Hindi and an English page fully English.
 *
 * Key shape: the client asks for "<namespace>.<key>" (e.g. "blog.library.loadFailed"); the row stores
 * Namespace "blog" and Key "library.loadFailed" — the same split as Localization/PublicSiteSeeds.cs.
 *
 * What this does: upserts each key x 2 languages ('en' and 'hi') keyed on (Locale, Namespace, Key) —
 * the collection's unique index. Every field is written with $setOnInsert, so a string an editor has
 * already changed on the Localization screen is never overwritten, and re-running is safe.
 *
 * After applying: the API caches the catalogue in memory. Press "Refresh server caches" on the admin
 * Localization screen (or restart the service) so the new strings are served.
 *
 * Tracked + idempotent (see 001). No secrets and no personal data — UI wording only.
 *
 * Run:  mongosh "<connection string>" db/migrations/007_app-strings-hi-en.mongodb.js
 */

const dbx = db.getSiblingDB('AdminDb');
const MIGRATION_ID = '007_app-strings-hi-en';

// [namespace, key, English, Hindi]
const STRINGS = [
  // ---- content-blog (keshavsingh3197/content-blog) ----
  ["blog", "library.loadFailed", "Couldn't load your library.", "आपकी लाइब्रेरी लोड नहीं हो सकी।"],
  ["blog", "content.codeLanguage", "{language} code", "{language} कोड"],
  ["blog", "bookmarks.removed", "Bookmark removed.", "बुकमार्क हटा दिया गया।"],
];

if (dbx._migrations.findOne({ _id: MIGRATION_ID })) {
  print(`[skip] ${MIGRATION_ID} (already applied)`);
} else {
  const now = new Date();
  const ops = [];
  for (const [ns, key, en, hi] of STRINGS) {
    for (const [locale, value] of [['en', en], ['hi', hi]]) {
      ops.push({
        updateOne: {
          filter: { Locale: locale, Namespace: ns, Key: key },
          update: {
            $setOnInsert: {
              Locale: locale,
              Namespace: ns,
              Key: key,
              Value: value,
              Notes: '',
              NeedsReview: false,
              UpdatedAt: now,
              UpdatedBy: 'migration',
            },
          },
          upsert: true,
        },
      });
    }
  }

  const result = dbx.translations.bulkWrite(ops, { ordered: false });
  const inserted = result.upsertedCount;
  print(`  translations: ${inserted} inserted, ${ops.length - inserted} already present (left as they are)`);

  dbx._migrations.insertOne({ _id: MIGRATION_ID, appliedAt: now });
  print(`[ok] ${MIGRATION_ID} — now press "Refresh server caches" on the Localization screen, or restart the API`);
}
