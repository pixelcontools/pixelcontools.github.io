import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DraggableModal from './DraggableModal';
import GeoPixelsUserPicker from './GeoPixelsUserPicker';
import useCompositorStore from '../../store/compositorStore';
import { usePortraitMode } from '../../hooks/usePortraitMode';
import { Layer } from '../../types/compositor.types';
import {
  UserColors,
  UserRef,
  displayName,
  fetchColorsForUsers,
  loadOwnershipUsers,
  saveOwnershipUsers,
} from '../../utils/geopixelsUsers';
import {
  ImageColors,
  OwnershipPlayer,
  computeOwnership,
  downloadPart,
  drawPixels,
  partFileName,
  readImageColors,
  toHex,
} from '../../utils/ownership';

interface OwnershipModalProps {
  onClose: () => void;
  layer: Layer;
}

/** What the preview shows; everything else in the image turns black */
type Highlight =
  | { kind: 'player'; id: number }
  | { kind: 'missing' }
  | { kind: 'color'; color: number };

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 40;
const PREVIEW_PADDING = 20;
const LIST_STEP = 50;
/** More colors than this means the image was probably never pixelated */
const MANY_COLORS = 5000;

const sameHighlight = (a: Highlight | null, b: Highlight | null) => JSON.stringify(a) === JSON.stringify(b);

function formatShare(pixels: number, total: number): string {
  if (total === 0) return '0%';
  const percent = (pixels / total) * 100;
  // Never round an incomplete share up to 100%, or a small one down to 0%
  if (pixels < total && percent > 99.95) return '99.9%';
  if (pixels > 0 && percent < 0.1) return '<0.1%';
  return `${percent.toFixed(1).replace(/\.0$/, '')}%`;
}

const Swatch: React.FC<{ value: number }> = ({ value }) => (
  <span className="w-4 h-4 flex-shrink-0 rounded-sm border border-gray-500" style={{ backgroundColor: toHex(value) }} />
);

const Stat: React.FC<{ label: string; title?: string; children: React.ReactNode }> = ({ label, title, children }) => (
  <span className="flex justify-between gap-2 text-xs" title={title}>
    <span className="text-gray-400">{label}</span>
    <span className="tabular-nums">{children}</span>
  </span>
);

/**
 * Shows which players can place which pixels of a layer, and exports one PNG per
 * player. Render it only while open.
 */
const OwnershipModal: React.FC<OwnershipModalProps> = ({ onClose, layer }) => {
  const projectName = useCompositorStore((state) => state.project.projectName);
  const isPortrait = usePortraitMode();

  const [image, setImage] = useState<ImageColors | null>(null);
  const [imageError, setImageError] = useState(false);
  const [selected, setSelected] = useState<UserRef[]>(loadOwnershipUsers);
  const [results, setResults] = useState<ReadonlyMap<number, UserColors>>(new Map());
  const requested = useRef(new Set<number>());
  const [choices, setChoices] = useState<ReadonlyMap<number, number>>(new Map());
  const [splitShared, setSplitShared] = useState(true);
  const [hovered, setHovered] = useState<Highlight | null>(null);
  const [locked, setLocked] = useState<Highlight | null>(null);
  const [sharedShown, setSharedShown] = useState(LIST_STEP);
  const [missingShown, setMissingShown] = useState(LIST_STEP);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setImage(null);
    setImageError(false);
    readImageColors(layer.imageData).then(
      read => { if (!cancelled) setImage(read); },
      error => {
        console.error('Could not read the layer:', error);
        if (!cancelled) setImageError(true);
      },
    );
    return () => { cancelled = true; };
  }, [layer.imageData]);

  // Each player is fetched once, as soon as they are ticked
  const fetchMissing = useCallback(async (users: UserRef[]) => {
    const wanted = users.filter(user => !requested.current.has(user.id));
    if (wanted.length === 0) return;
    wanted.forEach(user => requested.current.add(user.id));
    const fetched = await fetchColorsForUsers(wanted);
    setResults(previous => {
      const next = new Map(previous);
      fetched.forEach((result, index) => next.set(wanted[index].id, result));
      return next;
    });
  }, []);

  useEffect(() => { fetchMissing(selected); }, [selected, fetchMissing]);

  const retry = (user: UserRef) => {
    requested.current.delete(user.id);
    setResults(previous => new Map([...previous].filter(([id]) => id !== user.id)));
    fetchMissing([user]);
  };

  const changeSelection = (users: UserRef[]) => {
    setSelected(users);
    saveOwnershipUsers(users);
    setHovered(null);
    if (locked?.kind !== 'missing') setLocked(null);
  };

  const group = useMemo<OwnershipPlayer[]>(() => selected.flatMap(({ id }) => {
    const result = results.get(id);
    if (!result || !('profile' in result)) return [];
    return [{ id, name: result.user.name, colors: new Set(result.colors.map(hex => parseInt(hex.slice(1), 16))) }];
  }), [selected, results]);
  const failed = selected.flatMap(user => {
    const result = results.get(user.id);
    return result && 'error' in result ? [{ user, error: result.error }] : [];
  });
  const isFetching = selected.some(user => !results.has(user.id));

  const ownership = useMemo(() => (image ? computeOwnership(image, group, choices) : null), [image, group, choices]);

  // ─── Preview ────────────────────────────────────────────────────────────

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  /** Image point to keep under a viewport point after the next zoom */
  const zoomAnchor = useRef<{ imageX: number; imageY: number; x: number; y: number } | null>(null);
  const highlight = hovered ?? locked;

  const partFilter = useCallback((playerIndex: number) => (color: number) => {
    if (!ownership) return false;
    return splitShared ? ownership.assigned[color] === playerIndex : ownership.players[playerIndex].owns[color] === 1;
  }, [ownership, splitShared]);
  const isMissing = useCallback((color: number) => ownership?.assigned[color] === -1, [ownership]);

  useEffect(() => {
    if (!image || !ownership || !canvasRef.current) return;
    let isShown: (color: number) => boolean = () => true;
    if (highlight?.kind === 'missing') isShown = isMissing;
    if (highlight?.kind === 'color') isShown = color => color === highlight.color;
    if (highlight?.kind === 'player') {
      const player = ownership.players.find(({ id }) => id === highlight.id);
      if (player) isShown = color => player.owns[color] === 1;
    }
    drawPixels(canvasRef.current, image, isShown, 'black');
  }, [image, ownership, highlight, isMissing]);

  const fitToScreen = useCallback(() => {
    const container = containerRef.current;
    if (!container || !image) return;
    const fit = Math.min(
      (container.clientWidth - PREVIEW_PADDING * 2) / image.width,
      (container.clientHeight - PREVIEW_PADDING * 2) / image.height,
    );
    setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fit)));
  }, [image]);

  useLayoutEffect(() => {
    // One frame later, once the dialog has its final size
    const frame = requestAnimationFrame(fitToScreen);
    return () => cancelAnimationFrame(frame);
  }, [fitToScreen]);

  const zoomBy = useCallback((factor: number, point?: { x: number; y: number }) => {
    const container = containerRef.current;
    if (!container) return;
    const x = point?.x ?? container.clientWidth / 2;
    const y = point?.y ?? container.clientHeight / 2;
    setZoom(previous => {
      zoomAnchor.current = {
        imageX: (container.scrollLeft + x - PREVIEW_PADDING) / previous,
        imageY: (container.scrollTop + y - PREVIEW_PADDING) / previous,
        x, y,
      };
      return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, previous * factor));
    });
  }, []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    if (!container || !anchor) return;
    container.scrollLeft = anchor.imageX * zoom + PREVIEW_PADDING - anchor.x;
    container.scrollTop = anchor.imageY * zoom + PREVIEW_PADDING - anchor.y;
  }, [zoom]);

  // React's own wheel listeners are passive, so the page would scroll as well
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = container.getBoundingClientRect();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [zoomBy]);

  // Mouse drags pan; touch already scrolls the preview natively
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // The container itself is only hit on its scrollbars or empty space
    if (e.pointerType !== 'mouse' || e.button > 1 || e.target === e.currentTarget) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop };
  };
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pan.current) return;
    e.currentTarget.scrollLeft = pan.current.left - (e.clientX - pan.current.x);
    e.currentTarget.scrollTop = pan.current.top - (e.clientY - pan.current.y);
  };
  const endPan = () => { pan.current = null; };

  /** Highlights while the mouse is over the element; a click or tap keeps it on */
  const highlightProps = (target: Highlight) => ({
    'aria-pressed': sameHighlight(locked, target),
    onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') setHovered(target); },
    onPointerLeave: () => setHovered(null),
    onClick: () => setLocked(sameHighlight(locked, target) ? null : target),
  });

  // ─── Export ─────────────────────────────────────────────────────────────

  const parts = useMemo(() => {
    if (!ownership) return [];
    const files = ownership.players.flatMap((player, index) => (
      (splitShared ? player.partPixels : player.ownedPixels) > 0
        ? [{ id: player.id as number | null, name: partFileName(projectName, player), isShown: partFilter(index) }]
        : []
    ));
    if (files.length > 0 && ownership.missingPixels > 0) {
      files.push({ id: null, name: partFileName(projectName), isShown: isMissing });
    }
    return files;
  }, [ownership, splitShared, projectName, partFilter, isMissing]);

  const exportParts = async (files: typeof parts) => {
    if (!image) return;
    setIsExporting(true);
    setExportError(null);
    try {
      for (const [index, file] of files.entries()) {
        // Browsers drop downloads that start at the same moment
        if (index > 0) await new Promise(resolve => setTimeout(resolve, 300));
        await downloadPart(image, file.isShown, file.name);
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const total = image?.totalPixels ?? 0;
  const hasGroup = group.length > 0;
  const highlightedPlayer = highlight?.kind === 'player' && ownership?.players.find(({ id }) => id === highlight.id);
  const caption = highlightedPlayer
    ? displayName(highlightedPlayer)
    : highlight?.kind === 'missing'
      ? 'Missing'
      : highlight?.kind === 'color' && image
        ? toHex(image.colors[highlight.color].value)
        : 'Full image';

  return (
    <DraggableModal isOpen onClose={onClose} title="Ownership" noPadding modalId="modal-ownership">
      <div className={`flex h-full w-full overflow-hidden text-gray-200 ${isPortrait ? 'flex-col-reverse' : ''}`}>
        {/* Controls */}
        <div className={`${isPortrait ? 'border-t h-[55%]' : 'w-80 border-r'} border-gray-700 flex-shrink-0 flex flex-col overflow-hidden`}>
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            <GeoPixelsUserPicker
              label="Tick players to compare"
              selected={selected}
              onChange={changeSelection}
            >
              {isFetching && <span className="ml-auto text-xs text-gray-400" role="status">Loading…</span>}
            </GeoPixelsUserPicker>

            {failed.map(({ user, error }) => (
              <div key={user.id} className="flex items-center justify-between gap-2 bg-red-900/30 border border-red-700 rounded p-2 text-xs text-red-300">
                <span>{user.name ? `${user.name} #${user.id}` : `#${user.id}`}: {error}</span>
                <button type="button" onClick={() => retry(user)} className="text-blue-300 hover:underline">Retry</button>
              </div>
            ))}

            {image && (image.softPixels > 0 || image.colors.length > MANY_COLORS) && (
              <p className="bg-amber-900/30 border border-amber-700 rounded p-2 text-xs text-amber-200">
                {image.softPixels > 0
                  ? `${image.softPixels.toLocaleString()} soft-edged pixels.`
                  : `${image.colors.length.toLocaleString()} colors.`}{' '}
                Use Pixelator first for exact matches.
              </p>
            )}

            {ownership && image && hasGroup && (
              <>
                {/* Coverage */}
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-gray-400 uppercase">Coverage</h3>
                  <div className="h-2 rounded bg-gray-700 overflow-hidden">
                    <div
                      className={ownership.missingPixels === 0 ? 'h-full bg-green-500' : 'h-full bg-blue-500'}
                      style={{ width: `${total ? ((total - ownership.missingPixels) / total) * 100 : 0}%` }}
                    />
                  </div>
                  <strong className={`block text-sm ${ownership.missingPixels === 0 ? 'text-green-400' : ''}`}>
                    {formatShare(total - ownership.missingPixels, total)}
                  </strong>
                  <Stat label="Pixels">{(total - ownership.missingPixels).toLocaleString()} / {total.toLocaleString()}</Stat>
                  {ownership.missingPixels > 0 && (
                    <button
                      type="button"
                      {...highlightProps({ kind: 'missing' })}
                      className="w-full flex justify-between text-left rounded border border-gray-700 px-3 py-2 text-xs text-amber-300 hover:bg-gray-700 aria-pressed:border-blue-500 aria-pressed:bg-blue-900/30"
                    >
                      <span>Missing</span>
                      <span className="tabular-nums">{ownership.missingPixels.toLocaleString()}</span>
                    </button>
                  )}
                </section>

                {/* Players */}
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-gray-400 uppercase">Players</h3>
                  <ul className="space-y-1.5">
                    {ownership.players.map(player => {
                      const file = parts.find(({ id }) => id === player.id);
                      return (
                        <li key={player.id} className="flex items-stretch gap-1">
                          <button
                            type="button"
                            {...highlightProps({ kind: 'player', id: player.id })}
                            className="flex-1 min-w-0 text-left rounded border border-gray-700 px-3 py-2 hover:bg-gray-700 aria-pressed:border-blue-500 aria-pressed:bg-blue-900/30"
                          >
                            <span className="flex justify-between gap-2 mb-1 text-sm">
                              <span className="min-w-0 break-words">
                                {displayName(player)} <span className="text-gray-500">#{player.id}</span>
                              </span>
                              <strong>{formatShare(player.ownedPixels, total)}</strong>
                            </span>
                            <Stat label="Pixels">{player.ownedPixels.toLocaleString()}</Stat>
                            <Stat label="Colors">{player.ownedColors.toLocaleString()} / {image.colors.length.toLocaleString()}</Stat>
                            {group.length > 1 && (
                              <Stat label="Unique" title="Pixels no other ticked player owns">
                                {player.exclusivePixels.toLocaleString()}
                              </Stat>
                            )}
                            {group.length > 1 && (
                              <Stat label="Shared" title="Pixels at least one other ticked player also owns">
                                {(player.ownedPixels - player.exclusivePixels).toLocaleString()}
                              </Stat>
                            )}
                            {group.length > 1 && splitShared && (
                              <Stat label="In their PNG" title="Unique pixels, plus the shared colors given to them">
                                {player.partPixels.toLocaleString()}
                              </Stat>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={!file || isExporting}
                            onClick={() => file && exportParts([file])}
                            aria-label={`Download the part for ${displayName(player)} #${player.id}`}
                            title={file ? `Download ${file.name}` : 'No pixels to download'}
                            className="px-2 rounded border border-gray-700 text-gray-300 hover:bg-gray-700 disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            ⬇
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>

                {/* Shared colors */}
                {splitShared && ownership.shared.length > 0 && (
                  <details className="space-y-2">
                    <summary className="text-xs font-semibold text-gray-400 uppercase cursor-pointer">
                      Shared colors ({ownership.shared.length.toLocaleString()})
                    </summary>
                    <ul className="space-y-1">
                      {ownership.shared.slice(0, sharedShown).map(({ color, owners }) => {
                        const { value, count } = image.colors[color];
                        return (
                          <li key={value} className="flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              {...highlightProps({ kind: 'color', color })}
                              className="flex items-center gap-2 rounded px-1 py-1 font-mono hover:bg-gray-700 aria-pressed:bg-blue-900/50"
                            >
                              <Swatch value={value} /> {toHex(value)}
                            </button>
                            <span className="text-gray-400">{count.toLocaleString()}</span>
                            <select
                              aria-label={`Who places ${toHex(value)}`}
                              value={ownership.players[ownership.assigned[color]].id}
                              onChange={e => setChoices(new Map(choices).set(value, Number(e.target.value)))}
                              className="ml-auto min-w-0 w-28 bg-gray-900 border border-gray-600 rounded px-1 py-1 text-gray-200"
                            >
                              {owners.map(index => (
                                <option key={ownership.players[index].id} value={ownership.players[index].id}>
                                  {displayName(ownership.players[index])} #{ownership.players[index].id}
                                </option>
                              ))}
                            </select>
                          </li>
                        );
                      })}
                    </ul>
                    <div className="flex gap-3 text-xs text-blue-400">
                      {ownership.shared.length > sharedShown && (
                        <button type="button" onClick={() => setSharedShown(sharedShown + LIST_STEP)} className="hover:underline">
                          Show {LIST_STEP} more
                        </button>
                      )}
                      {choices.size > 0 && (
                        <button type="button" onClick={() => setChoices(new Map())} className="hover:underline">
                          Reset
                        </button>
                      )}
                    </div>
                  </details>
                )}

                {/* Missing colors */}
                {ownership.missing.length > 0 && (
                  <details className="space-y-2">
                    <summary className="text-xs font-semibold text-gray-400 uppercase cursor-pointer">
                      Missing colors ({ownership.missing.length.toLocaleString()})
                    </summary>
                    <ul className="space-y-0.5">
                      {ownership.missing.slice(0, missingShown).map(color => {
                        const { value, count } = image.colors[color];
                        return (
                          <li key={value}>
                            <button
                              type="button"
                              {...highlightProps({ kind: 'color', color })}
                              className="w-full flex items-center gap-2 rounded px-1 py-1 text-xs hover:bg-gray-700 aria-pressed:bg-blue-900/50"
                            >
                              <Swatch value={value} /> <span className="font-mono">{toHex(value)}</span>
                              <span className="ml-auto text-gray-400">{count.toLocaleString()}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {ownership.missing.length > missingShown && (
                      <button type="button" onClick={() => setMissingShown(missingShown + LIST_STEP)} className="text-xs text-blue-400 hover:underline">
                        Show {LIST_STEP} more
                      </button>
                    )}
                  </details>
                )}
              </>
            )}
          </div>

          {/* Export */}
          {hasGroup && (
            <div className="p-4 border-t border-gray-700 space-y-2 flex-shrink-0">
              {group.length > 1 && (
                <label
                  className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer"
                  title="On: each pixel is in one file. Off: each file has everything that player owns."
                >
                  <input
                    type="checkbox"
                    checked={splitShared}
                    onChange={e => setSplitShared(e.target.checked)}
                    className="w-4 h-4 accent-blue-500"
                  />
                  Split shared colors
                </label>
              )}
              {exportError && <p className="text-xs text-red-300" role="alert">{exportError}</p>}
              <button
                type="button"
                id="btn-ownership-export"
                onClick={() => exportParts(parts)}
                disabled={parts.length === 0 || isExporting || isFetching}
                className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-sm font-medium rounded transition-colors"
              >
                {isExporting ? 'Exporting…' : `Export ${parts.length} ${parts.length === 1 ? 'PNG' : 'PNGs'}`}
              </button>
            </div>
          )}
        </div>

        {/* Preview */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col p-4 gap-2">
          <div className="flex items-center justify-between gap-2 text-xs text-gray-400">
            <span className="min-w-0 truncate" aria-live="polite">{caption}</span>
            <div className="flex items-center gap-1 flex-shrink-0">
              <button type="button" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out" className="px-2.5 py-1 bg-gray-700 hover:bg-gray-600 rounded">−</button>
              <span className="min-w-[45px] text-center">{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => zoomBy(1.5)} aria-label="Zoom in" className="px-2.5 py-1 bg-gray-700 hover:bg-gray-600 rounded">+</button>
              <button type="button" onClick={fitToScreen} className="px-2.5 py-1 bg-gray-700 hover:bg-gray-600 rounded">Fit</button>
            </div>
          </div>
          <div
            ref={containerRef}
            className="flex-1 min-h-0 flex overflow-auto bg-gray-900 rounded border border-gray-700 cursor-grab active:cursor-grabbing"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endPan}
            onPointerCancel={endPan}
          >
            {imageError ? (
              <p className="m-auto text-sm text-red-300">This layer could not be read.</p>
            ) : (
              <div className="m-auto flex-shrink-0" style={{ padding: PREVIEW_PADDING }}>
                <canvas
                  ref={canvasRef}
                  role="img"
                  aria-label={caption}
                  className="block"
                  style={{
                    width: image ? image.width * zoom : 0,
                    height: image ? image.height * zoom : 0,
                    imageRendering: 'pixelated',
                    background: 'repeating-conic-gradient(#4b5563 0% 25%, #374151 0% 50%) 0 0 / 16px 16px',
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </DraggableModal>
  );
};

export default OwnershipModal;
