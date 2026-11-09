export type MobileSheet = 'layers' | 'edit' | 'add' | 'tools';

interface MobileTabBarProps {
  active: MobileSheet | null;
  onSelect: (sheet: MobileSheet) => void;
  onFit: () => void;
}

const icon = (path: React.ReactNode) => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
);

const TABS: { key: MobileSheet; label: string; icon: React.ReactNode }[] = [
  { key: 'layers', label: 'Layers', icon: icon(<><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /></>) },
  { key: 'edit', label: 'Edit', icon: icon(<><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>) },
  { key: 'add', label: 'Add', icon: icon(<><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>) },
  { key: 'tools', label: 'Tools', icon: icon(<><path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8l1.4 1.4M17.8 6.2l1.4-1.4M12.2 6.2l-1.4-1.4" /><path d="M15 9l-12 12" /></>) },
];

/** Phone bottom navigation: each tab opens a bottom sheet; Fit fits the canvas to the screen. */
function MobileTabBar({ active, onSelect, onFit }: MobileTabBarProps) {
  const base = 'flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-14 text-[11px] font-medium transition-colors';
  return (
    <nav
      data-region="mobile-tabbar"
      className="relative z-[200] flex-shrink-0 flex bg-panel-bg border-t border-border select-none"
      style={{
        paddingBottom: 'env(safe-area-inset-bottom)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      {TABS.map((tab) => (
        <button
          key={tab.key}
          id={`btn-mobile-tab-${tab.key}`}
          onClick={() => onSelect(tab.key)}
          aria-pressed={active === tab.key}
          className={`${base} ${active === tab.key ? 'text-blue-400' : 'text-gray-400 active:text-gray-200'}`}
        >
          {tab.icon}
          <span>{tab.label}</span>
        </button>
      ))}
      <button id="btn-mobile-tab-fit" onClick={onFit} className={`${base} text-gray-400 active:text-gray-200`}>
        {icon(<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />)}
        <span>Fit</span>
      </button>
    </nav>
  );
}

export default MobileTabBar;
