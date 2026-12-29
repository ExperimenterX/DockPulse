import { useEffect, useState } from 'react';
import type { LogEntry } from '../types';

export function LogViewer() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [regex, setRegex] = useState('');
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/logs`);
    ws.onmessage = (event) => {
      if (paused) return;
      const entry = JSON.parse(event.data) as LogEntry;
      setEntries((prev) => [...prev.slice(-999), entry]);
    };
    return () => ws.close();
  }, [paused]);

  let matcher: RegExp | null = null;
  try {
    if (regex.trim()) matcher = new RegExp(regex, 'i');
  } catch {
    matcher = null;
  }

  const visible = matcher
    ? entries.filter((e) => matcher!.test(`${e.service} ${e.message}`))
    : entries;

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3">
        <input
          value={regex}
          onChange={(e) => setRegex(e.target.value)}
          placeholder="Filter with regex..."
          className="flex-1 bg-[#12161D] border border-[#232A36] rounded-md px-3 py-2 text-sm font-mono"
        />
        <button onClick={() => setPaused((p) => !p)} className="px-4 py-2 text-sm bg-[#181D26] border border-[#232A36] rounded-md">
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button onClick={() => setEntries([])} className="px-4 py-2 text-sm bg-[#181D26] border border-[#232A36] rounded-md">
          Clear
        </button>
      </div>
      <div className="bg-[#12161D] border border-[#232A36] rounded-lg p-4 font-mono text-xs space-y-1 max-h-[70vh] overflow-auto">
        {visible.map((e, i) => (
          <div key={i} className="flex gap-3">
            <span className="text-[#8E98A8]">{e.timestamp.slice(11, 23)}</span>
            <span className={e.level === 'ERROR' ? 'text-red-400' : e.level === 'WARN' ? 'text-amber-400' : 'text-emerald-400'}>{e.level}</span>
            <span className="text-blue-400">{e.service}</span>
            <span>{e.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
