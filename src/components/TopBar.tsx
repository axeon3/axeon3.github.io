import { useState } from 'react';
import { User } from 'firebase/auth';
import { LogIn, LogOut } from 'lucide-react';
import { InspectorTab } from '../data/clpsMissions';
import { signInWithFirebaseGoogle, signOutFirebase } from '../firebase';

interface TopBarProps {
  activeTab: InspectorTab | null;
  onSelectTab: (tab: InspectorTab) => void;
  onResetGlobe: () => void;
  simpleMode?: boolean;
  onToggleSimpleMode?: () => void;
  firebaseUser?: User | null;
  firebaseAuthReady?: boolean;
  savedCount?: number;
}

const NAV_ITEMS: { id: InspectorTab; label: string; simpleLabel: string }[] = [
  { id: 'matrix', label: 'Missions', simpleLabel: 'Missions' },
  { id: 'ephemeris', label: 'Ephemeris', simpleLabel: 'Sun & Comms' },
  { id: 'pds', label: 'PDS Archive', simpleLabel: 'Moon Data' },
  { id: 'saved', label: 'Saved Sites', simpleLabel: 'Saved Spots' },
  { id: 'glossary', label: 'Glossary', simpleLabel: 'Glossary' },
  { id: 'thank-you', label: 'Thank You', simpleLabel: 'Thank You' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  onResetGlobe,
  simpleMode = true,
  onToggleSimpleMode,
  firebaseUser = null,
  firebaseAuthReady = false,
  savedCount = 0,
}: TopBarProps) {
  const [authBusy, setAuthBusy] = useState(false);

  const handleHeaderSignIn = async () => {
    setAuthBusy(true);
    try {
      const signedIn = await signInWithFirebaseGoogle();
      if (signedIn) {
        onSelectTab('saved');
      }
    } catch {
      // Open Saved Sites drawer so user sees detailed configuration / auth error diagnostics
      if (activeTab !== 'saved') {
        onSelectTab('saved');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleHeaderSignOut = async () => {
    setAuthBusy(true);
    try {
      await signOutFirebase();
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <header className="relative z-20 h-12 px-5 bg-[#090C14] border-b border-slate-800/90 flex items-center justify-between gap-4">
      {/* Zone 1: Single-line Brand Wordmark */}
      <span className="text-[15px] font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
        NASA CLPS Lunar Browser
      </span>

      {/* Zone 2: Navigation Links */}
      <nav className="hidden lg:flex items-center gap-5 text-[13px] font-medium" aria-label="Primary Views">
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          const baseLabel = simpleMode ? item.simpleLabel : item.label;
          const displayLabel =
            item.id === 'saved' && firebaseUser && savedCount > 0
              ? `${baseLabel} (${savedCount})`
              : baseLabel;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`py-3.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'border-amber-400 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {displayLabel}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Mode Toggle, Firebase Login & Primary Action */}
      <div className="flex items-center gap-2 shrink-0">
        {onToggleSimpleMode && (
          <button
            type="button"
            onClick={onToggleSimpleMode}
            className="hidden sm:inline-flex px-2.5 py-1.5 text-xs font-medium bg-slate-900 border border-slate-700/80 text-slate-300 hover:text-white hover:border-slate-600 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            {simpleMode ? 'Simple View' : 'Tech View'}
          </button>
        )}

        {firebaseAuthReady &&
          (firebaseUser ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSelectTab('saved')}
                title={firebaseUser.email || 'Signed in with Google'}
                className="px-2.5 py-1.5 text-xs font-medium bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 hover:border-emerald-400 rounded-md transition-colors max-w-[150px] truncate cursor-pointer"
              >
                {firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Account'}
              </button>
              <button
                type="button"
                onClick={handleHeaderSignOut}
                disabled={authBusy}
                title="Sign out of Firebase"
                aria-label="Sign out of Firebase"
                className="p-1.5 text-xs bg-slate-900 border border-slate-700/80 text-slate-300 hover:text-white hover:border-slate-600 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleHeaderSignIn}
              disabled={authBusy}
              className="px-3 py-1.5 text-xs font-medium bg-cyan-500/15 border border-cyan-500/50 text-cyan-200 hover:bg-cyan-500/25 rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{authBusy ? 'Signing in...' : 'Firebase Login'}</span>
            </button>
          ))}

        <button
          type="button"
          onClick={onResetGlobe}
          className="px-3.5 py-1.5 text-xs font-medium bg-amber-500 text-slate-950 rounded-md hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Reset Globe
        </button>
      </div>
    </header>
  );
}
