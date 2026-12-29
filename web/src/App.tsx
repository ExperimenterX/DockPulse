import { useEffect, useState } from 'react';
import { TopologyView } from './components/TopologyView';
import { LogViewer } from './components/LogViewer';
import { ServicesView } from './components/ServicesView';
import { BrowserTabsView } from './components/BrowserTabsView';

type Tab = 'topology' | 'logs' | 'services' | 'chrome';

interface HostIdentity {
  hostUser: string;
  hostName: string;
}

export function App() {
  const [tab, setTab] = useState<Tab>('services');
  const [host, setHost] = useState<HostIdentity>({ hostUser: '', hostName: '' });

  useEffect(() => {
    fetch('/api/status')
      .then((r) => r.json())
      .then((data) => {
        setHost({
          hostUser: typeof data.hostUser === 'string' ? data.hostUser : '',
          hostName: typeof data.hostName === 'string' ? data.hostName : '',
        });
      })
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0D11] text-[#EDF0F5]">
      <header className="h-14 px-6 border-b border-[#232A36] flex items-center justify-between gap-4">
        <div className="flex items-center gap-6 min-w-0">
          <span className="font-semibold tracking-tight whitespace-nowrap">DockPulse</span>
          <nav className="flex items-center gap-6 text-sm">
            {(['services', 'logs', 'chrome', 'topology'] as Tab[]).map((id) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`whitespace-nowrap ${tab === id ? 'text-white font-medium' : 'text-[#8E98A8] hover:text-white'}`}
              >
                {id === 'chrome' ? 'Browser Tabs' : id.charAt(0).toUpperCase() + id.slice(1)}
              </button>
            ))}
          </nav>
        </div>

        {host.hostUser && (
          <div
            title={host.hostName ? `${host.hostUser} (${host.hostName})` : host.hostUser}
            className="text-xs text-[#CBD5E1] whitespace-nowrap shrink-0"
          >
            <span className="font-medium">{host.hostUser}</span>
            {host.hostName && (
              <span className="hidden sm:inline text-[#64748B]"> · {host.hostName}</span>
            )}
          </div>
        )}
      </header>
      <main className="flex-1">
        {tab === 'topology' && <TopologyView />}
        {tab === 'logs' && <LogViewer />}
        {tab === 'services' && <ServicesView />}
        {tab === 'chrome' && <BrowserTabsView />}
      </main>
    </div>
  );
}
