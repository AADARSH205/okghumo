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
    <div className="min-h-screen bg-dots-subtle text-[#0B0B12]">
      <header className="bg-[#FFFFFF]/95 backdrop-blur-xs border-b border-[#E6E7EC] sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-[24px] py-[14px] flex flex-wrap items-center justify-between gap-[14px]">
          <div className="flex items-center gap-[14px]">
            <div className="w-9 h-9 rounded-[9px] bg-[#0B0B12] text-[#FFFFFF] flex items-center justify-center">
              <Compass className="w-4 h-4 text-[#FF7A26]" strokeWidth={2} />
            </div>
            <div>
              <h1 className="text-[16px] leading-[20px] font-semibold text-[#0B0B12] tracking-tight">
                OkGhumo
              </h1>
              <p className="text-[12px] leading-[16px] font-medium text-[#6B6F7C]">
                Ganga Rapids Adventure Co. · Rishikesh
              </p>
            </div>
          </div>

          <div className="flex items-center gap-[14px]">
            {health && (
              <span className="hidden sm:inline-flex items-center gap-[6px] text-[12px] leading-[16px] font-semibold px-[14px] py-[6px] rounded-full bg-[#F5F5F7] text-[#6B6F7C] border border-[#E6E7EC]">
                <span
                  className={`w-2 h-2 rounded-full ${
                    health.status === 'ready' ? 'bg-[#FF7A26]' : 'bg-[#E5484D]'
                  }`}
                />
                DB: {health.database.status} · Mode: {health.backend.mode}
              </span>
            )}
            <nav className="flex bg-[#F5F5F7] p-[6px] rounded-full border border-[#E6E7EC] gap-[6px]">
              <button
                type="button"
                onClick={() => setView('customer')}
                className={`inline-flex items-center gap-[6px] px-[14px] py-[8px] rounded-full text-[14px] leading-[20px] font-medium transition ${
                  view === 'customer'
                    ? 'bg-[#0B0B12] text-[#FFFFFF]'
                    : 'bg-transparent text-[#6B6F7C] hover:text-[#0B0B12]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Customer AI Receptionist
              </button>
              <button
                type="button"
                onClick={() => setView('owner')}
                className={`inline-flex items-center gap-[6px] px-[14px] py-[8px] rounded-full text-[14px] leading-[20px] font-medium transition ${
                  view === 'owner'
                    ? 'bg-[#0B0B12] text-[#FFFFFF]'
                    : 'bg-transparent text-[#6B6F7C] hover:text-[#0B0B12]'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                Saturday Command Center
              </button>
            </nav>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-[24px] py-[26px]">
        {view === 'customer' ? <CustomerReceptionist /> : <CommandCenter />}
      </main>
    </div>
  );
}
