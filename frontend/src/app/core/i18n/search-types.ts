/**
 * `/api/search` names each hit's type in English ("Note", "Short link", …) because the type is also
 * its grouping key. These are the translation keys for showing that type in the active language; an
 * unknown type is shown as the server sent it.
 */
const SEARCH_TYPE_KEYS: Record<string, string> = {
  'note': 'admin.search.type.note',
  'short link': 'admin.search.type.shortLink',
  'user': 'admin.search.type.user',
  'website': 'admin.search.type.website',
  'role': 'admin.search.type.role',
  'group': 'admin.search.type.group',
};

export function searchTypeLabel(type: string, t: (key: string) => string): string {
  const key = SEARCH_TYPE_KEYS[(type ?? '').trim().toLowerCase()];
  if (!key) return type;
  const text = t(key);
  return text === key ? type : text;
}
