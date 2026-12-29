'use client';

import React, { useMemo, useState } from 'react';
import {
  Play,
  Square,
  RotateCw,
  ScrollText,
  AlertTriangle,
  Search,
  Terminal,
  Network,
} from 'lucide-react';
import { formatUptime } from '@/lib/dockpulse-engine';
import type { ContainerInfo, ProcessInfo } from '@/lib/types';

interface ServicesViewProps {
  containers: ContainerInfo[];
  processes: ProcessInfo[];
  dockerOnline: boolean;
  onToggleDocker: () => void;
  onContainerAction: (id: string, action: 'start' | 'stop' | 'restart') => void;
  onInspectLogs: (project: string, service: string, sourceType?: 'docker' | 'process') => void;
  onOpenTopology: (nodeId: string) => void;
}

export function ServicesView({
  containers,
  processes,
  dockerOnline,
  onToggleDocker,
  onContainerAction,
  onInspectLogs,
  onOpenTopology,
}: ServicesViewProps) {
  const [query, setQuery] = useState('');

  const normalizedQuery = query.trim().toLowerCase();

  const filteredContainers = useMemo(() => {
    if (!dockerOnline) return [];
    if (!normalizedQuery) return containers;
    return containers.filter(
      (c) =>
        c.name.toLowerCase().includes(normalizedQuery) ||
        c.service.toLowerCase().includes(normalizedQuery) ||
        c.project.toLowerCase().includes(normalizedQuery) ||
        c.image.toLowerCase().includes(normalizedQuery)
    );
  }, [containers, dockerOnline, normalizedQuery]);

  const filteredProcesses = useMemo(() => {
    if (!normalizedQuery) return processes;
    return processes.filter(
      (p) =>
        p.name.toLowerCase().includes(normalizedQuery) ||
        p.runtime.toLowerCase().includes(normalizedQuery) ||
        p.command.toLowerCase().includes(normalizedQuery) ||
        (p.label ?? '').toLowerCase().includes(normalizedQuery)
    );
  }, [processes, normalizedQuery]);

  const runningCount = dockerOnline
    ? containers.filter((c) => c.state === 'running').length
    : 0;
  const totalContainerRAM = dockerOnline
    ? containers.reduce((sum, c) => sum + c.memoryMB, 0)
    : 0;
  const totalProcessRAM = processes.reduce((sum, p) => sum + p.memoryMB, 0);

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-[1400px] mx-auto">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pb-5 border-b border-[#232A36]">
        <div>
          <div className="text-xs text-[#8E98A8]">Running Containers</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#EDF0F5] mt-1">
            {runningCount}
            <span className="text-sm text-[#64748B] font-normal">
              /{dockerOnline ? containers.length : 0}
            </span>
          </div>
        </div>
        <div>
          <div className="text-xs text-[#8E98A8]">Container Memory</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#EDF0F5] mt-1">
            {(totalContainerRAM / 1024).toFixed(2)}{' '}
            <span className="text-sm text-[#64748B] font-normal">GB</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-[#8E98A8]">Host Dev Processes</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#EDF0F5] mt-1">
            {processes.length}
          </div>
        </div>
        <div>
          <div className="text-xs text-[#8E98A8]">Host Process Memory</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#EDF0F5] mt-1">
            {totalProcessRAM.toFixed(0)}{' '}
            <span className="text-sm text-[#64748B] font-normal">MB</span>
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Search containers and processes"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by service, image, runtime, or project..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#12161D] border border-[#232A36] rounded-md text-[#EDF0F5] placeholder-[#64748B] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
          />
        </div>

        <button
          type="button"
          onClick={onToggleDocker}
          className="px-3 py-2 text-xs font-medium bg-[#12161D] hover:bg-[#181D26] border border-[#232A36] rounded-md text-[#CBD5E1] transition-colors whitespace-nowrap shrink-0"
        >
          {dockerOnline ? 'Simulate Docker Offline' : 'Reconnect Docker'}
        </button>
      </div>

      {/* Docker Daemon Degraded Banner */}
      {!dockerOnline && (
        <div className="px-4 py-3.5 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 flex items-start gap-3 text-sm text-[#FDE68A]">
          <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Docker daemon is not running</p>
            <p className="text-xs text-[#FCD34D]/80 mt-0.5">
              Start Docker Desktop (Windows named pipe <code className="font-mono">npipe:////./pipe/docker_engine</code>) or the Linux daemon (<code className="font-mono">/var/run/docker.sock</code>). Bare-metal process monitoring continues unaffected below.
            </p>
          </div>
        </div>
      )}

      {/* Docker Containers Table */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-[#EDF0F5]">
            Docker Containers
          </h2>
          <span className="text-xs font-mono text-[#8E98A8] tabular-nums">
            {filteredContainers.length} items
          </span>
        </div>

        <div className="border border-[#232A36] rounded-lg overflow-x-auto bg-[#12161D]">
          <table className="w-full text-left border-collapse text-xs min-w-[780px]">
            <thead>
              <tr className="border-b border-[#232A36] text-[#8E98A8] font-medium">
                <th className="py-2.5 px-4">Service</th>
                <th className="py-2.5 px-3">Project</th>
                <th className="py-2.5 px-3">State</th>
                <th className="py-2.5 px-3">Ports</th>
                <th className="py-2.5 px-3 text-right">Uptime</th>
                <th className="py-2.5 px-3 text-right">CPU</th>
                <th className="py-2.5 px-3 text-right">Memory</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredContainers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 px-4 text-center text-[#8E98A8]">
                    {dockerOnline
                      ? 'No containers match your search query.'
                      : 'Docker containers unavailable while daemon is offline.'}
                  </td>
                </tr>
              ) : (
                filteredContainers.map((c) => {
                  const running = c.state === 'running';
                  return (
                    <tr
                      key={c.id}
                      className="border-b border-[#1A202B] last:border-b-0 hover:bg-[#171C26] transition-colors h-[44px]"
                    >
                      <td className="px-4 py-2">
                        <div className="font-mono font-medium text-[#EDF0F5]">
                          {c.service}
                        </div>
                        <div className="text-[11px] font-mono text-[#64748B] truncate max-w-[220px]">
                          {c.image}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[#94A3B8]">{c.project}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`font-mono font-medium ${
                            running ? 'text-[#10B981]' : 'text-[#EF4444]'
                          }`}
                        >
                          {c.state}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-[#CBD5E1]">
                        {c.ports.length > 0
                          ? c.ports.map((p) => `${p.hostPort}:${p.containerPort}`).join(', ')
                          : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-[#94A3B8]">
                        {formatUptime(c.uptimeSeconds)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-[#EDF0F5]">
                        {c.cpuPercent.toFixed(1)}%
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-[#EDF0F5]">
                        {c.memoryMB.toFixed(1)} MB
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          {running ? (
                            <button
                              type="button"
                              aria-label={`Stop ${c.service}`}
                              onClick={() => onContainerAction(c.id, 'stop')}
                              className="px-2 py-1 rounded text-[11px] font-medium text-[#FCA5A5] hover:bg-[#EF4444]/15 transition-colors inline-flex items-center gap-1"
                            >
                              <Square className="w-3 h-3" />
                              Stop
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Start ${c.service}`}
                              onClick={() => onContainerAction(c.id, 'start')}
                              className="px-2 py-1 rounded text-[11px] font-medium text-[#6EE7B7] hover:bg-[#10B981]/15 transition-colors inline-flex items-center gap-1"
                            >
                              <Play className="w-3 h-3" />
                              Start
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Restart ${c.service}`}
                            onClick={() => onContainerAction(c.id, 'restart')}
                            className="px-2 py-1 rounded text-[11px] font-medium text-[#93C5FD] hover:bg-[#3B82F6]/15 transition-colors inline-flex items-center gap-1"
                          >
                            <RotateCw className="w-3 h-3" />
                            Restart
                          </button>
                          <button
                            type="button"
                            aria-label={`Topology for ${c.service}`}
                            onClick={() => onOpenTopology(`docker:${c.id}`)}
                            className="p-1.5 rounded text-[#8E98A8] hover:text-[#93C5FD] hover:bg-[#232A36] transition-colors"
                          >
                            <Network className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Logs for ${c.service}`}
                            onClick={() => onInspectLogs(c.project, c.service, 'docker')}
                            className="p-1.5 rounded text-[#8E98A8] hover:text-[#EDF0F5] hover:bg-[#232A36] transition-colors"
                          >
                            <ScrollText className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bare-Metal Processes Table */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold text-[#EDF0F5]">
            Bare-Metal Developer Processes
          </h2>
          <span className="text-xs font-mono text-[#8E98A8] tabular-nums">
            gopsutil scanner · {filteredProcesses.length} matched
          </span>
        </div>

        <div className="border border-[#232A36] rounded-lg overflow-x-auto bg-[#12161D]">
          <table className="w-full text-left border-collapse text-xs min-w-[720px]">
            <thead>
              <tr className="border-b border-[#232A36] text-[#8E98A8] font-medium">
                <th className="py-2.5 px-4">PID</th>
                <th className="py-2.5 px-3">Runtime</th>
                <th className="py-2.5 px-3">Command</th>
                <th className="py-2.5 px-3">Listening Ports</th>
                <th className="py-2.5 px-3 text-right">CPU</th>
                <th className="py-2.5 px-3 text-right">RSS Memory</th>
                <th className="py-2.5 px-4 text-right">Logs</th>
              </tr>
            </thead>
            <tbody>
              {filteredProcesses.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-[#8E98A8]">
                    No local developer runtimes match your search query.
                  </td>
                </tr>
              ) : (
                filteredProcesses.map((p) => (
                  <tr
                    key={p.pid}
                    className="border-b border-[#1A202B] last:border-b-0 hover:bg-[#171C26] transition-colors h-[44px]"
                  >
                    <td className="px-4 py-2 font-mono tabular-nums text-[#CBD5E1]">
                      {p.pid}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-mono text-[#EDF0F5] flex items-center gap-1.5">
                        <Terminal className="w-3 h-3 text-[#8E98A8]" />
                        {p.runtime}
                      </div>
                      {p.wrapped && (
                        <div className="text-[11px] text-[#93C5FD] mt-0.5">
                          wrapped · {p.label}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-[#94A3B8] max-w-[340px] truncate">
                      {p.command}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-[#CBD5E1]">
                      {p.ports.length > 0 ? p.ports.map((port) => `:${port}`).join(', ') : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#EDF0F5]">
                      {p.cpuPercent.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#EDF0F5]">
                      {p.memoryMB.toFixed(1)} MB
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Topology for ${p.label ?? p.name}`}
                          onClick={() => onOpenTopology(`proc:${p.pid}`)}
                          className="p-1.5 rounded text-[#8E98A8] hover:text-[#93C5FD] hover:bg-[#232A36] transition-colors"
                        >
                          <Network className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Logs for ${p.label ?? p.name}`}
                          onClick={() =>
                            onInspectLogs('local-host', p.label ?? p.name, 'process')
                          }
                          className="p-1.5 rounded text-[#8E98A8] hover:text-[#EDF0F5] hover:bg-[#232A36] transition-colors"
                        >
                          <ScrollText className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
