import { useEffect, useState } from 'react';
import { Compass, LayoutDashboard, MessageSquare } from 'lucide-react';
import { api, HealthReady } from './api';
import CommandCenter from './components/CommandCenter';
import CustomerReceptionist from './components/CustomerReceptionist';

export default function App() {
  const [view, setView] = useState<'customer' | 'owner'>('customer');
  const [health, setHealth] = useState<HealthReady | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-950">
      <header className="bg-white/95 backdrop-blur-xs border-b border-slate-200/80 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
              <Compass className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-slate-900 leading-tight tracking-tight">
                OkGhumo
              </h1>
              <p className="text-xs text-slate-500">
                Ganga Rapids Adventure Co. · Rishikesh
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {health && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                <span className={`w-2 h-2 rounded-full ${health.status === 'ready' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                DB: {health.database.status} · Mode: {health.backend.mode}
              </span>
            )}
            <nav className="flex bg-slate-100 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setView('customer')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                  view === 'customer' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Customer AI Receptionist
              </button>
              <button
                type="button"
                onClick={() => setView('owner')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                  view === 'owner' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                Saturday Command Center
              </button>
            </nav>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {view === 'customer' ? <CustomerReceptionist /> : <CommandCenter />}
      </main>
    </div>
  );
}
