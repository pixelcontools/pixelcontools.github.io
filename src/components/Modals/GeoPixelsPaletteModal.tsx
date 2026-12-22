import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  DirectoryUser,
  UserColors,
  UserRef,
  combineColors,
  fetchColorsForUsers,
  loadPinnedUsers,
  loadSelectedUsers,
  loadUserDirectory,
  parseUserId,
  savePinnedUsers,
  saveSelectedUsers,
  searchUsers,
} from '../../utils/geopixelsUsers';

interface GeoPixelsPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddColors: (hexColors: string[]) => void;
}

const MAX_RESULTS = 50;

const displayName = (user: UserRef) => user.name.trim() || '(no name)';

const Socials: React.FC<{ discord?: string | null; x?: string | null; reddit?: string | null }> = ({ discord, x, reddit }) => (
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

const GeoPixelsPaletteModal: React.FC<GeoPixelsPaletteModalProps> = ({ isOpen, onClose, onAddColors }) => {
  const [directory, setDirectory] = useState<DirectoryUser[] | null>(null);
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [pinned, setPinned] = useState<UserRef[]>(loadPinnedUsers);
  const [selected, setSelected] = useState<UserRef[]>(loadSelectedUsers);
  // Everyone ticked since the page loaded, so unticking someone doesn't make their row vanish
  const [recent, setRecent] = useState<UserRef[]>(selected);
  const [isLoading, setIsLoading] = useState(false);
  const [results, setResults] = useState<UserColors[] | null>(null);
  const [mode, setMode] = useState<'any' | 'all'>('any');
  const [hovered, setHovered] = useState<{ color: string; x: number; y: number } | null>(null);
  const latestFetch = useRef(0);

  useEffect(() => {
    if (!isOpen || directory) return;
    let cancelled = false;
    setDirectoryFailed(false);
    loadUserDirectory().then(
      users => { if (!cancelled) setDirectory(users); },
      error => {
        console.warn('GeoPixels player list unavailable:', error);
        if (!cancelled) setDirectoryFailed(true);
      },
    );
    return () => { cancelled = true; };
  }, [isOpen, directory]);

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

  const changeSelection = (users: UserRef[]) => {
    setSelected(users);
    saveSelectedUsers(users);
    setRecent([...recent, ...users.filter(user => !recent.some(other => other.id === user.id))]);
    // Colors on screen always belong to the ticked players
    latestFetch.current++;
    setIsLoading(false);
    setResults(null);
    setHovered(null);
  };

  const toggleSelected = (user: UserRef) => {
    changeSelection(
      selected.some(other => other.id === user.id)
        ? selected.filter(other => other.id !== user.id)
        : [...selected, { id: user.id, name: user.name }],
    );
  };

  const togglePinned = (user: UserRef) => {
    const next = pinned.some(other => other.id === user.id)
      ? pinned.filter(other => other.id !== user.id)
      : [...pinned, { id: user.id, name: user.name }];
    setPinned(next);
    savePinnedUsers(next);
  };

  const fetchColors = async (users: UserRef[]) => {
    if (users.length === 0) return;
    const request = ++latestFetch.current;
    setIsLoading(true);
    setResults(null);
    const fetched = await fetchColorsForUsers(users);
    if (request !== latestFetch.current) return; // the selection changed meanwhile
    setResults(fetched);
    setIsLoading(false);
  };

  // Enter ticks the top match; on an exact ID it also fetches, like the old ID box
  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    if (query.trim() === '') {
      fetchColors(selected);
      return;
    }
    const id = parseUserId(query);
    const user = id !== null
      ? detailsById.get(id) ?? { id, name: '' }
      : searchUsers(directory ?? [], query)[0];
    if (!user) return;
    const isTicked = selected.some(other => other.id === user.id);
    const next = isTicked ? selected : [...selected, { id: user.id, name: user.name }];
    if (!isTicked) changeSelection(next);
    if (id !== null) fetchColors(next);
  };

  const loaded = useMemo(
    () => (results ?? []).flatMap(result => ('profile' in result ? [result] : [])),
    [results],
  );
  const failed = (results ?? []).flatMap(result => ('error' in result ? [result] : []));
  const palette = useMemo(() => combineColors(loaded.map(result => result.colors), mode), [loaded, mode]);

  const handleAddPalette = () => {
    if (palette.length > 0) {
      onAddColors(palette);
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />

      {/* Modal */}
      <div className="relative bg-gray-800 border border-gray-600 rounded-lg shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-gray-900 border-b border-gray-700 flex-shrink-0">
          <h2 className="text-sm font-semibold text-gray-200">🎨 GeoPixels — Get Owned Colors</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white text-lg leading-none px-1"
            title="Close"
          >
            ×
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="space-y-2">
            <label htmlFor="geopixels-user-search" className="text-xs text-gray-400 block">
              Find yourself or other players, then tick whose colors to get. Pin 📌 anyone you use often.
            </label>
            <input
              id="geopixels-user-search"
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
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
                <button type="button" onClick={() => { changeSelection([]); setRecent([]); }} className="text-xs text-blue-400 hover:underline">
                  Clear
                </button>
              )}
              <button
                onClick={() => fetchColors(selected)}
                disabled={isLoading || selected.length === 0}
                className="ml-auto px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm font-medium rounded transition-colors flex items-center gap-2"
              >
                {isLoading ? (
                  <>
                    <div className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Fetching...
                  </>
                ) : (
                  'Get Colors'
                )}
              </button>
            </div>
          </div>

          {/* Errors */}
          {failed.length > 0 && (
            <div className="bg-red-900/30 border border-red-700 rounded p-3 text-xs text-red-300 space-y-1">
              {failed.map(({ user, error }) => (
                <div key={user.id}>{user.name ? `${user.name} #${user.id}` : `#${user.id}`}: {error}</div>
              ))}
              {loaded.length > 0 && <div>The colors below leave {failed.length === 1 ? 'this player' : 'these players'} out.</div>}
            </div>
          )}

          {/* Players + colors */}
          {loaded.length > 0 && (
            <div className="space-y-4">
              <ul className="max-h-48 overflow-y-auto bg-gray-900 border border-gray-700 rounded-lg divide-y divide-gray-800">
                {loaded.map(({ user, profile, colors }) => (
                  <li key={user.id} className="px-4 py-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-sm font-bold text-white break-words">{displayName(user)}</span>{' '}
                        <span className="text-xs text-gray-400">#{user.id}</span>
                        <div className="text-xs text-gray-400">{colors.length.toLocaleString()} colors</div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <div className="text-sm font-semibold text-yellow-400">Level {profile.level}</div>
                        <div className="text-xs text-gray-500">{profile.experience.toLocaleString()} XP</div>
                      </div>
                    </div>
                    <div className="flex gap-x-3 gap-y-1 flex-wrap text-xs text-gray-400 break-all">
                      <span>Profile Lvl {profile.profileLevel}</span>
                      <span>Banners Lvl {profile.bannersLevel}</span>
                      {profile.moderator && <span className="text-red-300 font-semibold">🛡️ Moderator</span>}
                      {profile.isGuildOwner && <span className="text-amber-300 font-semibold">👑 Guild Owner</span>}
                      <Socials discord={profile.discordUser} x={profile.xUser} reddit={profile.redditUser} />
                    </div>
                  </li>
                ))}
              </ul>

              {loaded.length > 1 && (
                <div className="flex gap-2" role="group" aria-label="Which colors to use">
                  {([['any', 'Owned by any'], ['all', 'Owned by all']] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={mode === value}
                      onClick={() => setMode(value)}
                      className={`flex-1 px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                        mode === value ? 'bg-blue-600 text-white' : 'bg-gray-700 hover:bg-gray-600 text-gray-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {palette.length === 0 ? (
                <p className="text-xs text-gray-400">
                  {loaded.length > 1 && mode === 'all' ? 'These players have no colors in common.' : 'No owned colors found.'}
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-gray-400 uppercase">
                      Owned Colors <span className="text-gray-500 font-normal">({palette.length.toLocaleString()} unique)</span>
                    </h4>
                    <button
                      onClick={() => navigator.clipboard.writeText(palette.join(', '))}
                      className="text-gray-400 hover:text-white p-1 rounded hover:bg-gray-700 transition-colors"
                      title="Copy hex palette to clipboard"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m2 4h3a2 2 0 012 2v3m-3-3V5a2 2 0 012-2h3.071a2 2 0 011.414.586l1.414 1.414A2 2 0 0118 6.414V9m-3-3h3" />
                      </svg>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-0 bg-gray-900 p-1.5 rounded border border-gray-700">
                    {palette.map(color => (
                      <div
                        key={color}
                        className="w-5 h-5 cursor-crosshair hover:z-10 hover:scale-150 transition-transform duration-75 border border-transparent hover:border-white"
                        style={{ backgroundColor: color }}
                        title={color}
                        onMouseEnter={e => setHovered({ color, x: e.clientX, y: e.clientY })}
                        onMouseMove={e => setHovered({ color, x: e.clientX, y: e.clientY })}
                        onMouseLeave={() => setHovered(null)}
                      />
                    ))}
                  </div>

                  {/* Hover Tooltip */}
                  {hovered && (
                    <div
                      style={{
                        position: 'fixed',
                        left: hovered.x + 15,
                        top: hovered.y + 15,
                        zIndex: 99999,
                        pointerEvents: 'none',
                      }}
                      className="bg-gray-900 border border-gray-600 rounded p-2 shadow-xl text-xs min-w-[100px]"
                    >
                      <div className="flex items-center gap-2">
                        <div
                          className="w-4 h-4 border border-gray-500 rounded-sm"
                          style={{ backgroundColor: hovered.color }}
                        />
                        <span className="font-mono font-bold text-white">{hovered.color}</span>
                      </div>
                    </div>
                  )}

                  {/* Add button */}
                  <button
                    onClick={handleAddPalette}
                    className="w-full px-4 py-2.5 bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold rounded transition-colors flex items-center justify-center gap-2"
                  >
                    <span>🎨</span>
                    Add Palette to Pixelator
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default GeoPixelsPaletteModal;
