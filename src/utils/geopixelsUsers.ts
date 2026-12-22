/**
 * GeoPixels player lookup for the My Colors and Ownership dialogs.
 *
 * The searchable player list is the file behind the Users tab of
 * https://pixelcontools.github.io/stats/ (built by scripts/global_data.py in the
 * pixelcontools/stats repo). It is a snapshot from the last full scan; colors are
 * always fetched live from GeoPixels.
 */

const USER_DIRECTORY_URL = 'https://pixelcontools.github.io/stats/user_directory.json';
const GEOPIXELS_PROFILE_URL = 'https://geopixels.net/GetUserProfile';
const PINNED_KEY = 'geopixels_pinned_users';
const SELECTED_KEY = 'geopixels_selected_users';
const OWNERSHIP_KEY = 'geopixels_ownership_users';
/** Written by the earlier, single-ID version of the dialog */
const LAST_USER_ID_KEY = 'geopixels_last_user_id';
const MAX_PARALLEL_FETCHES = 4;

/** Enough to show and fetch a player when the directory is unavailable */
export interface UserRef {
  id: number;
  name: string;
}

export interface DirectoryUser extends UserRef {
  level: number;
  xp: number;
  discord: string;
  x: string;
  reddit: string;
  search: { name: string; id: string; socials: string[] };
}

export interface UserProfile {
  id: number;
  name: string;
  experience: number;
  level: number;
  discordUser?: string | null;
  xUser?: string | null;
  redditUser?: string | null;
  moderator: boolean;
  isGuildOwner: boolean;
  profileLevel: number;
  bannersLevel: number;
  colors?: string | null;
}

export type UserColors =
  | { user: UserRef; profile: UserProfile; colors: string[] }
  | { user: UserRef; error: string };

export const displayName = (user: UserRef) => user.name.trim() || '(no name)';

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

let directory: Promise<DirectoryUser[]> | null = null;

/** Loads the player list once per page load; a failed load can be retried. */
export function loadUserDirectory(): Promise<DirectoryUser[]> {
  if (!directory) {
    directory = fetchUserDirectory().catch(error => {
      directory = null;
      throw error;
    });
  }
  return directory;
}

async function fetchUserDirectory(): Promise<DirectoryUser[]> {
  const response = await fetch(USER_DIRECTORY_URL);
  if (!response.ok) throw new Error(`Player list returned ${response.status}`);
  const data: { fields: string[]; users: unknown[][] } = await response.json();
  const column = (name: string) => {
    const index = data.fields.indexOf(name);
    if (index === -1) throw new Error(`Player list has no "${name}" column`);
    return index;
  };
  const at = {
    id: column('id'), name: column('name'), level: column('level'), xp: column('xp'),
    discord: column('discord'), x: column('x'), reddit: column('reddit'),
  };
  // Empty text is stored as either "" or 0
  const text = (value: unknown) => (value ? String(value) : '');
  return data.users.map(row => {
    const id = Number(row[at.id]);
    const name = text(row[at.name]);
    const socials = [text(row[at.discord]), text(row[at.x]), text(row[at.reddit])];
    return {
      id,
      name,
      level: Number(row[at.level]) || 0,
      xp: Number(row[at.xp]) || 0,
      discord: socials[0],
      x: socials[1],
      reddit: socials[2],
      search: { name: normalize(name), id: String(id), socials: socials.map(normalize).filter(Boolean) },
    };
  });
}

/**
 * Lower is better, null is no match: exact, prefix, substring, then letters in
 * order with gaps ("lpp" finds "lupophile"), tightest run first. Same rules as
 * the stats site's Users tab.
 */
function fuzzyScore(text: string, query: string): number | null {
  if (text === query) return 0;
  const at = text.indexOf(query);
  if (at === 0) return 1;
  if (at > 0) return 2;
  let best: number | null = null;
  for (let start = text.indexOf(query[0]); start !== -1; start = text.indexOf(query[0], start + 1)) {
    let pos = start;
    for (let i = 1; i < query.length && pos !== -1; i++) pos = text.indexOf(query[i], pos + 1);
    if (pos === -1) break; // later starts cannot match either
    if (best === null || pos - start < best) best = pos - start;
  }
  return best === null ? null : 3 + best;
}

/** The player ID in "2009", "#2009" or "Lupophile#2009", if the text ends in one */
export function parseUserId(query: string): number | null {
  const match = /(?:^|#)(\d{1,9})$/.exec(query.trim());
  const id = match ? parseInt(match[1], 10) : 0;
  return id > 0 ? id : null;
}

/** Best matches first; the directory is in XP order, so ties stay highest XP first. */
export function searchUsers(users: DirectoryUser[], rawQuery: string): DirectoryUser[] {
  const query = normalize(rawQuery).replace(/^[@#]+/, '');
  if (!query) return [];
  const taggedId = rawQuery.includes('#') ? parseUserId(rawQuery) : null;
  if (taggedId !== null) return users.filter(user => user.id === taggedId);

  const isNumber = /^\d+$/.test(query);
  const matches: { user: DirectoryUser; score: number }[] = [];
  for (const user of users) {
    let score = fuzzyScore(user.search.name, query);
    for (const social of user.search.socials) {
      const socialScore = fuzzyScore(social, query);
      // At equal quality a name match comes before a social one
      if (socialScore !== null && (score === null || socialScore + 0.5 < score)) score = socialScore + 0.5;
    }
    if (isNumber && user.search.id.startsWith(query)) {
      score = user.search.id === query ? -1 : Math.min(score ?? 1, 1);
    }
    if (score !== null) matches.push({ user, score });
  }
  return matches.sort((a, b) => a.score - b.score).map(match => match.user);
}

function readUsers(key: string): UserRef[] | null {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!Array.isArray(stored)) return null;
    return stored
      .filter(user => Number.isInteger(user?.id) && user.id > 0)
      .map(user => ({ id: user.id, name: String(user.name ?? '') }));
  } catch {
    return null;
  }
}

function writeUsers(key: string, users: UserRef[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(users.map(({ id, name }) => ({ id, name }))));
  } catch (error) {
    console.warn('Could not save GeoPixels users:', error);
  }
}

export const loadPinnedUsers = (): UserRef[] => readUsers(PINNED_KEY) ?? [];
export const savePinnedUsers = (users: UserRef[]) => writeUsers(PINNED_KEY, users);
export const saveSelectedUsers = (users: UserRef[]) => writeUsers(SELECTED_KEY, users);

export const loadOwnershipUsers = (): UserRef[] => readUsers(OWNERSHIP_KEY) ?? [];
export const saveOwnershipUsers = (users: UserRef[]) => writeUsers(OWNERSHIP_KEY, users);

/** The last ticked players, or the last ID typed into the earlier version of the dialog */
export function loadSelectedUsers(): UserRef[] {
  const selected = readUsers(SELECTED_KEY);
  if (selected) return selected;
  try {
    const id = parseUserId(localStorage.getItem(LAST_USER_ID_KEY) ?? '');
    return id === null ? [] : [{ id, name: '' }];
  } catch {
    return [];
  }
}

/** 16777215 -> "#FFFFFF" */
function decimalToHex(dec: number): string {
  return '#' + Math.max(0, Math.min(16777215, dec)).toString(16).padStart(6, '0').toUpperCase();
}

async function fetchUserColors(user: UserRef): Promise<UserColors> {
  try {
    const response = await fetch(GEOPIXELS_PROFILE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId: user.id }),
    });
    if (response.status === 404) return { user, error: 'No player has this ID.' };
    if (!response.ok) return { user, error: `GeoPixels returned an error (${response.status}).` };
    const profile: UserProfile = await response.json();
    if (!profile?.id) return { user, error: 'GeoPixels sent an unexpected reply.' };
    const colors = (profile.colors ?? '')
      .split(',')
      .map(value => parseInt(value, 10))
      .filter(value => !isNaN(value))
      .map(decimalToHex);
    return { user: { id: profile.id, name: profile.name ?? '' }, profile, colors: [...new Set(colors)] };
  } catch {
    return { user, error: 'Could not reach GeoPixels.' };
  }
}

/** Fetches live colors for each player, a few at a time, in the given order. */
export async function fetchColorsForUsers(users: UserRef[]): Promise<UserColors[]> {
  const results: UserColors[] = new Array(users.length);
  let next = 0;
  const worker = async () => {
    while (next < users.length) {
      const index = next++;
      results[index] = await fetchUserColors(users[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_FETCHES, users.length) }, worker));
  return results;
}

/** Colors owned by any of the players, or only those owned by every one of them */
export function combineColors(palettes: string[][], mode: 'any' | 'all'): string[] {
  if (palettes.length === 0) return [];
  if (mode === 'any') return [...new Set(palettes.flat())];
  const others = palettes.slice(1).map(palette => new Set(palette));
  return palettes[0].filter(color => others.every(palette => palette.has(color)));
}
