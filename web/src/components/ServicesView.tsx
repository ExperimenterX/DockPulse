import { useEffect, useState } from 'react';
import type { ContainerInfo, ProcessInfo } from '../types';

export function ServicesView() {
  const [containers, setContainers] = useState<ContainerInfo[]>([]);
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [dockerOnline, setDockerOnline] = useState(true);

  const load = async () => {
    const [cRes, pRes] = await Promise.all([
      fetch('/api/containers').then((r) => r.json()),
      fetch('/api/processes').then((r) => r.json()),
    ]);
    setDockerOnline(Boolean(cRes.available));
    setContainers(cRes.containers ?? []);
    setProcesses(pRes.processes ?? []);
  };

  useEffect(() => {
    load();
  }, []);

  const act = async (id: string, action: 'start' | 'stop' | 'restart') => {
    await fetch(`/api/containers/${id}/${action}`, { method: 'POST' });
    load();
  };

  return (
    <div className="p-6 space-y-6">
      {!dockerOnline && (
        <div className="border border-amber-500/40 bg-amber-500/10 rounded-lg px-4 py-3 text-sm text-amber-200">
          Docker daemon is unavailable. Start Docker Desktop to inspect and control containers.
        </div>
      )}
      <section>
        <h2 className="text-lg font-semibold mb-3">Docker Containers</h2>
        <div className="border border-[#232A36] rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[#12161D] text-left text-[#8E98A8]">
              <tr>
                <th className="px-4 py-2">Service</th>
                <th className="px-4 py-2">Project</th>
                <th className="px-4 py-2">State</th>
                <th className="px-4 py-2 text-right">CPU</th>
                <th className="px-4 py-2 text-right">RAM</th>
                <th className="px-4 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {containers.map((c) => (
                <tr key={c.id} className="border-t border-[#232A36]">
                  <td className="px-4 py-2 font-mono">{c.service}</td>
                  <td className="px-4 py-2 text-[#8E98A8]">{c.project}</td>
                  <td className="px-4 py-2">{c.state}</td>
                  <td className="px-4 py-2 text-right font-mono">{c.cpuPercent.toFixed(1)}%</td>
                  <td className="px-4 py-2 text-right font-mono">{c.memoryMB.toFixed(1)} MB</td>
                  <td className="px-4 py-2 text-right space-x-2">
                    <button onClick={() => act(c.id, 'start')} className="text-emerald-400">Start</button>
                    <button onClick={() => act(c.id, 'stop')} className="text-red-400">Stop</button>
                    <button onClick={() => act(c.id, 'restart')} className="text-blue-400">Restart</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <h2 className="text-lg font-semibold mb-3">Bare-Metal Processes</h2>
        <div className="border border-[#232A36] rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-[#12161D] text-left text-[#8E98A8]">
              <tr>
                <th className="px-4 py-2">PID</th>
                <th className="px-4 py-2">Runtime</th>
                <th className="px-4 py-2">Ports</th>
                <th className="px-4 py-2 text-right">RAM</th>
              </tr>
            </thead>
            <tbody>
              {processes.map((p) => (
                <tr key={p.pid} className="border-t border-[#232A36]">
                  <td className="px-4 py-2 font-mono">{p.pid}</td>
                  <td className="px-4 py-2">{p.runtime}</td>
                  <td className="px-4 py-2 font-mono">{p.ports.join(', ') || '—'}</td>
                  <td className="px-4 py-2 text-right font-mono">{p.memoryMB.toFixed(1)} MB</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
