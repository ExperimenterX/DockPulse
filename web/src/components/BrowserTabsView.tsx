import { useEffect, useState } from 'react';
import type { ChromeTab, ParkedTab } from '../types';

export function BrowserTabsView() {
  const [connected, setConnected] = useState(false);
  const [tabs, setTabs] = useState<ChromeTab[]>([]);
  const [parked, setParked] = useState<ParkedTab[]>([]);
  const [message, setMessage] = useState('');

  const load = async () => {
    const [tabRes, parkedRes] = await Promise.all([
      fetch('/api/chrome/tabs').then((r) => r.json()),
      fetch('/api/chrome/parked').then((r) => r.json()),
    ]);
    setConnected(Boolean(tabRes.connected));
    setTabs(tabRes.tabs ?? []);
    setParked(parkedRes.tabs ?? []);
    setMessage(tabRes.message ?? '');
  };

  useEffect(() => {
    load();
  }, []);

  const trimTab = async (id: string, port: number) => {
    const res = await fetch(`/api/chrome/tabs/${id}/gc?port=${port}`, { method: 'POST' });
    setMessage(res.ok ? `Triggered HeapProfiler.collectGarbage on ${id}` : 'GC failed for target');
    load();
  };

  const parkTab = async (t: ChromeTab) => {
    await fetch('/api/chrome/parked', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: t.id,
        browser: t.browser,
        profile: t.profile,
        port: t.port,
        title: t.title,
        url: t.url,
        savedMemoryMB: t.memoryMB,
      }),
    });
    load();
  };

  const reopenParked = async (id: string) => {
    await fetch(`/api/chrome/parked/${id}/reopen`, { method: 'POST' });
    load();
  };

  const removeParked = async (id: string) => {
    await fetch(`/api/chrome/parked/${id}`, { method: 'DELETE' });
    load();
  };

  const closeTab = async (id: string, port: number) => {
    await fetch(`/api/chrome/tabs/${id}/close?port=${port}`, { method: 'POST' });
    load();
  };

  if (!connected) {
    return (
      <div className="p-6">
        <div className="border border-[#232A36] bg-[#12161D] rounded-lg p-6 max-w-2xl space-y-2">
          <h2 className="text-lg font-semibold">No browser debugging endpoints detected</h2>
          <p className="text-sm text-[#8E98A8]">{message || 'Launch Chrome, Edge, or Brave with --remote-debugging-port (one port per user profile), or Firefox with WebDriver BiDi.'}</p>
          <pre className="bg-[#0B0D11] border border-[#232A36] rounded p-3 text-xs font-mono overflow-auto">
chrome.exe --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\Google\Chrome\Work"
msedge.exe --remote-debugging-port=9224
brave.exe  --remote-debugging-port=9225
firefox.exe --remote-debugging-port=9226
          </pre>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {message && <div className="text-xs text-[#CBD5E1]">{message}</div>}
      <div className="border border-[#232A36] rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-[#12161D] text-left text-[#8E98A8]">
            <tr>
              <th className="px-4 py-2">Browser / Profile</th>
              <th className="px-4 py-2">Title</th>
              <th className="px-4 py-2">URL</th>
              <th className="px-4 py-2 text-right">RAM</th>
              <th className="px-4 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {tabs.map((t) => (
              <tr key={`${t.port}:${t.id}`} className="border-t border-[#232A36]">
                <td className="px-4 py-2 whitespace-nowrap">{t.browser} · {t.profile} (:{t.port})</td>
                <td className="px-4 py-2">{t.title}</td>
                <td className="px-4 py-2 text-[#8E98A8] truncate max-w-xs">{t.url}</td>
                <td className="px-4 py-2 text-right font-mono">{t.memoryMB.toFixed(1)} MB</td>
                <td className="px-4 py-2 text-right space-x-3 whitespace-nowrap">
                  {t.canClose ? (
                    <>
                      <button onClick={() => trimTab(t.id, t.port)} className="text-blue-400">Trim</button>
                      <button onClick={() => parkTab(t)} className="text-slate-300">Park</button>
                      <button onClick={() => closeTab(t.id, t.port)} className="text-red-400">Close</button>
                    </>
                  ) : (
                    <span className="text-xs font-mono text-[#64748B]">BiDi read-only</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {parked.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Parked Tabs ({parked.length})</h3>
          <div className="border border-[#232A36] rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-[#12161D] text-left text-[#8E98A8]">
                <tr>
                  <th className="px-4 py-2">Browser / Profile</th>
                  <th className="px-4 py-2">Saved Tab</th>
                  <th className="px-4 py-2 text-right">Freed RAM</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {parked.map((pt) => (
                  <tr key={`${pt.port}:${pt.id}`} className="border-t border-[#232A36]">
                    <td className="px-4 py-2 whitespace-nowrap">{pt.browser} · {pt.profile} (:{pt.port})</td>
                    <td className="px-4 py-2">{pt.title}</td>
                    <td className="px-4 py-2 text-right font-mono text-emerald-400">{pt.savedMemoryMB.toFixed(1)} MB</td>
                    <td className="px-4 py-2 text-right space-x-3 whitespace-nowrap">
                      <button onClick={() => reopenParked(pt.id)} className="text-blue-400">Reopen</button>
                      <button onClick={() => removeParked(pt.id)} className="text-[#8E98A8]">Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
