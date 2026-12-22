import React, { useMemo, useRef, useState } from 'react';
import GeoPixelsUserPicker, { Socials } from './GeoPixelsUserPicker';
import {
  UserColors,
  UserRef,
  combineColors,
  displayName,
  fetchColorsForUsers,
  loadSelectedUsers,
  saveSelectedUsers,
} from '../../utils/geopixelsUsers';

interface GeoPixelsPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddColors: (hexColors: string[]) => void;
}

const GeoPixelsPaletteModal: React.FC<GeoPixelsPaletteModalProps> = ({ isOpen, onClose, onAddColors }) => {
  const [selected, setSelected] = useState<UserRef[]>(loadSelectedUsers);
  const [isLoading, setIsLoading] = useState(false);
  const [results, setResults] = useState<UserColors[] | null>(null);
  const [mode, setMode] = useState<'any' | 'all'>('any');
  const [hovered, setHovered] = useState<{ color: string; x: number; y: number } | null>(null);
  const latestFetch = useRef(0);

  const changeSelection = (users: UserRef[]) => {
    setSelected(users);
    saveSelectedUsers(users);
    // Colors on screen always belong to the ticked players
    latestFetch.current++;
    setIsLoading(false);
    setResults(null);
    setHovered(null);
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
          <GeoPixelsUserPicker
            label="Find yourself or other players, then tick whose colors to get. Pin 📌 anyone you use often."
            selected={selected}
            onChange={changeSelection}
            onSubmit={fetchColors}
          >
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
          </GeoPixelsUserPicker>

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
