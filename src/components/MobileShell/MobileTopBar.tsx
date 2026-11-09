import { useEffect, useRef, useState } from 'react';
import useCompositorStore from '../../store/compositorStore';
import { loadPreferences, savePreferences } from '../../hooks/useLocalStorage';
import FileOperations from '../Toolbar/FileOperations';

const iconButton =
  'w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-lg text-gray-300 hover:bg-gray-700 active:bg-gray-700 disabled:opacity-30 disabled:hover:bg-transparent';
const menuRow = 'w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left text-sm text-gray-200 hover:bg-gray-700 active:bg-gray-700';

/**
 * Phone top bar: logo, project name (tap to rename), undo, redo, and a ⋯
 * menu with New / Save / Load, the pixel grid and help.
 */
function MobileTopBar({ onHelpClick }: { onHelpClick: () => void }) {
  const projectName = useCompositorStore((state) => state.project.projectName);
  const setProjectName = useCompositorStore((state) => state.setProjectName);
  const canUndo = useCompositorStore((state) => state.history.past.length > 0);
  const canRedo = useCompositorStore((state) => state.history.future.length > 0);
  const undo = useCompositorStore((state) => state.undo);
  const redo = useCompositorStore((state) => state.redo);
  const gridEnabled = useCompositorStore((state) => state.project.grid.enabled);
  const gridDensity = useCompositorStore((state) => state.project.grid.density);
  const toggleGrid = useCompositorStore((state) => state.toggleGrid);

  const [menuOpen, setMenuOpen] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [tempName, setTempName] = useState(projectName);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close the menu on a tap outside it
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menuOpen]);

  // Remember the grid setting, as the desktop GridToggle does
  useEffect(() => {
    const preferences = loadPreferences();
    preferences.gridEnabled = gridEnabled;
    preferences.gridDensity = gridDensity;
    savePreferences(preferences);
  }, [gridEnabled, gridDensity]);

  const saveName = () => {
    if (tempName.trim()) setProjectName(tempName.trim());
    else setTempName(projectName);
    setIsEditingName(false);
  };

  return (
    <header
      data-region="mobile-topbar"
      className="relative z-[250] flex-shrink-0 flex items-center gap-1 bg-panel-bg border-b border-border"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.25rem, env(safe-area-inset-right))',
        minHeight: 'calc(3rem + env(safe-area-inset-top))',
      }}
    >
      <span className="text-lg font-semibold text-red-500 px-1" aria-hidden="true">Pi</span>
      {isEditingName ? (
        <input
          id="input-project-name"
          autoFocus
          type="text"
          value={tempName}
          onChange={(e) => setTempName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') saveName();
            if (e.key === 'Escape') {
              setTempName(projectName);
              setIsEditingName(false);
            }
          }}
          className="flex-1 min-w-0 h-9 px-2 bg-canvas-bg border border-blue-500 rounded text-base text-white focus:outline-none"
          aria-label="Project name"
        />
      ) : (
        <button
          id="btn-rename-project"
          onClick={() => {
            setTempName(projectName);
            setIsEditingName(true);
          }}
          className="flex-1 min-w-0 h-10 px-2 text-left text-sm text-gray-300 truncate rounded-lg hover:bg-gray-700"
          aria-label={`Rename project ${projectName}`}
        >
          {projectName}
        </button>
      )}

      <button id="btn-undo" onClick={undo} disabled={!canUndo} className={iconButton} aria-label="Undo">
        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 010 11H11" />
        </svg>
      </button>
      <button id="btn-redo" onClick={redo} disabled={!canRedo} className={iconButton} aria-label="Redo">
        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 000 11H13" />
        </svg>
      </button>

      <div ref={menuRef} className="relative">
        <button
          id="btn-mobile-menu"
          onClick={() => setMenuOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          className={iconButton}
          aria-label="More"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
        {/* Kept mounted while closed: the file input and saved-projects dialog live inside it */}
        <div
          role="menu"
          aria-label="More"
          className={`${menuOpen ? '' : 'hidden'} absolute right-0 top-full mt-1 w-64 max-h-[75vh] overflow-y-auto bg-panel-bg border border-border rounded-xl shadow-2xl py-1`}
        >
          <FileOperations variant="menu" onAction={() => setMenuOpen(false)} />
          <div className="border-t border-border my-1" />
          <button id="btn-toggle-grid" role="menuitemcheckbox" aria-checked={gridEnabled} onClick={toggleGrid} className={menuRow}>
            <span>Pixel grid</span>
            <span className={gridEnabled ? 'text-blue-400' : 'text-gray-500'}>{gridEnabled ? 'On' : 'Off'}</span>
          </button>
          <div className="border-t border-border my-1" />
          <button
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              onHelpClick();
            }}
            className={menuRow}
          >
            Tutorial
          </button>
          <a role="menuitem" href="/help/" target="_blank" rel="noopener noreferrer" onClick={() => setMenuOpen(false)} className={menuRow}>
            Help &amp; docs
          </a>
        </div>
      </div>
    </header>
  );
}

export default MobileTopBar;
