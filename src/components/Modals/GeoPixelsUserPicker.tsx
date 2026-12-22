import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  DirectoryUser,
  UserRef,
  displayName,
  loadPinnedUsers,
  loadUserDirectory,
  parseUserId,
  savePinnedUsers,
  searchUsers,
} from '../../utils/geopixelsUsers';

const MAX_RESULTS = 50;

export const Socials: React.FC<{ discord?: string | null; x?: string | null; reddit?: string | null }> = ({ discord, x, reddit }) => (
  <>
    {discord && <span title="Discord">💬 {discord}</span>}
    {x && <span title="X / Twitter">🐦 {x}</span>}
    {reddit && <span title="Reddit">🤖 {reddit}</span>}
  </>
);

interface UserRowProps {
  user: UserRef;
  details?: DirectoryUser;
  isSelected: boolean;
  isPinned: boolean;
  onToggleSelected: () => void;
  onTogglePinned: () => void;
}

const UserRow: React.FC<UserRowProps> = ({ user, details, isSelected, isPinned, onToggleSelected, onTogglePinned }) => {
  const name = details || user.name ? displayName(details ?? user) : 'Player';
  return (
    <li className={`flex items-center ${isSelected ? 'bg-blue-900/30' : 'hover:bg-gray-800'}`}>
      <label className="flex-1 min-w-0 flex items-center gap-3 pl-3 py-2 cursor-pointer">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={onToggleSelected}
          className="w-4 h-4 flex-shrink-0 accent-blue-500"
        />
        <span className="min-w-0">
          <span className="block text-sm text-gray-200 break-words">
            {name} <span className="text-gray-500">#{user.id}</span>
            {details && <span className="text-xs text-yellow-400 ml-2 whitespace-nowrap">Lvl {details.level}</span>}
          </span>
          {details && (details.discord || details.x || details.reddit) && (
            <span className="flex flex-wrap gap-x-3 text-xs text-gray-400 break-all">
              <Socials discord={details.discord} x={details.x} reddit={details.reddit} />
            </span>
          )}
        </span>
      </label>
      <button
        type="button"
        onClick={onTogglePinned}
        aria-pressed={isPinned}
        aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${name} #${user.id}`}
        title={isPinned ? 'Unpin' : 'Pin to the top of this list'}
        className={`px-3 py-2 text-sm flex-shrink-0 transition ${isPinned ? '' : 'grayscale opacity-40 hover:opacity-100'}`}
      >
        📌
      </button>
    </li>
  );
};

interface GeoPixelsUserPickerProps {
  label: string;
  selected: UserRef[];
  onChange: (users: UserRef[]) => void;
  /** Enter on a typed ID, or on an empty search box */
  onSubmit?: (users: UserRef[]) => void;
  /** Shown beside the "N selected" count */
  children?: React.ReactNode;
}

/**
 * Player search with checkboxes and pins, shared by My Colors and Ownership.
 * Render it only while its dialog is open: it reads the shared pins on mount.
 */
const GeoPixelsUserPicker: React.FC<GeoPixelsUserPickerProps> = ({ label, selected, onChange, onSubmit, children }) => {
  const [directory, setDirectory] = useState<DirectoryUser[] | null>(null);
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [pinned, setPinned] = useState<UserRef[]>(loadPinnedUsers);
  // Everyone ticked since the dialog opened, so unticking someone doesn't make their row vanish
  const [recent, setRecent] = useState<UserRef[]>(selected);

  useEffect(() => {
    let cancelled = false;
    loadUserDirectory().then(
      users => { if (!cancelled) setDirectory(users); },
      error => {
        console.warn('GeoPixels player list unavailable:', error);
        if (!cancelled) setDirectoryFailed(true);
      },
    );
    return () => { cancelled = true; };
  }, []);

  const detailsById = useMemo(() => new Map(directory?.map(user => [user.id, user])), [directory]);
  const searchText = useDeferredValue(query);
  const matches = useMemo(() => searchUsers(directory ?? [], searchText), [directory, searchText]);

  const isSearching = searchText.trim() !== '';
  // Players newer than the list, or any player when it failed to load, can still be used by ID
  const typedId = parseUserId(searchText);
  const unlistedId = typedId !== null && !detailsById.has(typedId) && (directory || directoryFailed) ? typedId : null;
  const rows: UserRef[] = isSearching
    ? [...(unlistedId !== null ? [{ id: unlistedId, name: '' }] : []), ...matches.slice(0, MAX_RESULTS)]
    : [...pinned, ...recent.filter(user => !pinned.some(pin => pin.id === user.id))];

  const select = (user: UserRef): UserRef[] => {
    const next = [...selected, { id: user.id, name: user.name }];
    if (!recent.some(other => other.id === user.id)) setRecent([...recent, { id: user.id, name: user.name }]);
    onChange(next);
    return next;
  };

  const toggleSelected = (user: UserRef) => {
    if (selected.some(other => other.id === user.id)) onChange(selected.filter(other => other.id !== user.id));
    else select(user);
  };

  const togglePinned = (user: UserRef) => {
    const next = pinned.some(other => other.id === user.id)
      ? pinned.filter(other => other.id !== user.id)
      : [...pinned, { id: user.id, name: user.name }];
    setPinned(next);
    savePinnedUsers(next);
  };

  // Enter ticks the top match; an exact ID is submitted right away
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    if (query.trim() === '') {
      onSubmit?.(selected);
      return;
    }
    const id = parseUserId(query);
    const user = id !== null
      ? detailsById.get(id) ?? { id, name: '' }
      : searchUsers(directory ?? [], query)[0];
    if (!user) return;
    const next = selected.some(other => other.id === user.id) ? selected : select(user);
    if (id !== null) onSubmit?.(next);
  };

  return (
    <div className="space-y-2">
      <label htmlFor="geopixels-user-search" className="text-xs text-gray-400 block">{label}</label>
      <input
        id="geopixels-user-search"
        type="search"
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Name, ID, Discord, X or Reddit"
        autoComplete="off"
        spellCheck={false}
        className="w-full bg-gray-900 border border-gray-600 rounded px-3 py-2 text-sm text-gray-200 placeholder-gray-500 focus:border-blue-500 focus:outline-none"
        autoFocus
      />

      {directoryFailed && (
        <p className="text-xs text-amber-300">
          Search is unavailable right now. You can still type a GeoPixels user ID.
        </p>
      )}

      {rows.length > 0 ? (
        <ul className="max-h-60 overflow-y-auto bg-gray-900 border border-gray-700 rounded divide-y divide-gray-800">
          {rows.map(user => (
            <UserRow
              key={user.id}
              user={user}
              details={detailsById.get(user.id)}
              isSelected={selected.some(other => other.id === user.id)}
              isPinned={pinned.some(other => other.id === user.id)}
              onToggleSelected={() => toggleSelected(detailsById.get(user.id) ?? user)}
              onTogglePinned={() => togglePinned(detailsById.get(user.id) ?? user)}
            />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-gray-500">
          {!isSearching
            ? 'Pinned players will show up here.'
            : directory
              ? 'No players match.'
              : directoryFailed
                ? ''
                : 'Loading players…'}
        </p>
      )}
      {isSearching && matches.length > MAX_RESULTS && (
        <p className="text-xs text-gray-500">
          Showing the best {MAX_RESULTS} of {matches.length.toLocaleString()} matches.
        </p>
      )}

      <div className="flex items-center gap-3">
        <span className="text-xs text-gray-400">{selected.length} selected</span>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={() => { onChange([]); setRecent([]); }}
            className="text-xs text-blue-400 hover:underline"
          >
            Clear
          </button>
        )}
        {children}
      </div>
    </div>
  );
};

export default GeoPixelsUserPicker;
