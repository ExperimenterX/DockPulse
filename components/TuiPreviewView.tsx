'use client';

import React, { useState, useRef } from 'react';
import type { ContainerInfo, LogEntry, ProcessInfo } from '@/lib/types';

interface TuiPreviewViewProps {
  containers: ContainerInfo[];
  processes: ProcessInfo[];
  logs: LogEntry[];
  onRestartContainer: (id: string) => void;
}

export function TuiPreviewView({
  containers,
  processes,
  logs,
  onRestartContainer,
}: TuiPreviewViewProps) {
  const [focusPane, setFocusPane] = useState<'services' | 'logs'>('services');
  const [cursor, setCursor] = useState(0);
  const [filterText, setFilterText] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);

  const safeCursor =
    containers.length === 0 ? 0 : Math.min(cursor, containers.length - 1);

  const visibleLogs = logs
    .filter((entry) => {
      if (!filterText.trim()) return true;
      const q = filterText.toLowerCase();
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.service.toLowerCase().includes(q) ||
        entry.level.toLowerCase().includes(q)
      );
    })
    .slice(-18);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filtering) {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        setFiltering(false);
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      setFocusPane((prev) => (prev === 'services' ? 'logs' : 'services'));
    } else if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      setCursor((prev) => Math.min(Math.max(0, containers.length - 1), prev + 1));
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      setCursor((prev) => Math.max(0, prev - 1));
    } else if (e.key === '/') {
      e.preventDefault();
      setFiltering(true);
      setTimeout(() => filterInputRef.current?.focus(), 0);
    } else if (e.key === 'r' && containers[safeCursor]) {
      e.preventDefault();
      const target = containers[safeCursor];
      onRestartContainer(target.id);
      setNotice(`Sent restart to ${target.service}`);
      setTimeout(() => setNotice(null), 2000);
    } else if (e.key === 'q') {
      setFilterText('');
      setNotice('Filter cleared (press Ctrl+C in real terminal to exit)');
      setTimeout(() => setNotice(null), 2000);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-[1400px] mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#EDF0F5]">
            Interactive Terminal UI Preview (<code className="font-mono text-xs text-[#93C5FD]">dockpulse --tui</code>)
          </h2>
          <p className="text-xs text-[#8E98A8] mt-0.5">
            Click inside the terminal frame and use <kbd className="font-mono text-[#CBD5E1]">Tab</kbd>,{' '}
            <kbd className="font-mono text-[#CBD5E1]">j</kbd>/<kbd className="font-mono text-[#CBD5E1]">k</kbd>,{' '}
            <kbd className="font-mono text-[#CBD5E1]">r</kbd> to restart, or{' '}
            <kbd className="font-mono text-[#CBD5E1]">/</kbd> to filter logs.
          </p>
        </div>
        {notice && (
          <span className="text-xs font-mono text-[#10B981]">{notice}</span>
        )}
      </div>

      {/* Split-Pane Terminal Simulation */}
      <div
        tabIndex={0}
        onKeyDown={handleKeyDown}
        aria-label="Interactive DockPulse TUI preview"
        className="rounded-lg border border-[#232A36] bg-[#080A0E] p-4 font-mono text-xs leading-6 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
      >
        <div className="flex items-center justify-between text-[#64748B] pb-3 mb-3 border-b border-[#1A202B]">
          <span>PS C:\dev\dockpulse&gt; .\dockpulse.exe --tui</span>
          <span>Terminal UI</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 min-h-[430px]">
          {/* Left Pane */}
          <div
            className={`rounded-md border p-3.5 overflow-auto ${
              focusPane === 'services' ? 'border-[#3B82F6]' : 'border-[#232A36]'
            }`}
          >
            <div className="text-[#CBD5E1] font-semibold mb-2">
              DOCKER CONTAINERS
            </div>
            <div className="space-y-0.5">
              {containers.map((c, idx) => {
                const selected = idx === safeCursor;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setFocusPane('services');
                      setCursor(idx);
                    }}
                    className={`w-full text-left px-1.5 py-0.5 rounded flex items-center justify-between gap-2 transition-colors ${
                      selected
                        ? 'bg-[#182030] text-white'
                        : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                    }`}
                  >
                    <span className="truncate">
                      {selected ? '> ' : '  '}
                      {c.service}
                    </span>
                    <span className="tabular-nums shrink-0 flex items-center gap-2">
                      <span
                        className={
                          c.state === 'running' ? 'text-[#10B981]' : 'text-[#EF4444]'
                        }
                      >
                        {c.state}
                      </span>
                      <span className="text-[#64748B] w-12 text-right">
                        {c.cpuPercent.toFixed(1)}%
                      </span>
                      <span className="text-[#CBD5E1] w-14 text-right">
                        {c.memoryMB.toFixed(0)}MB
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="text-[#CBD5E1] font-semibold mt-5 mb-2">
              LOCAL PROCESSES
            </div>
            <div className="space-y-0.5 text-[#94A3B8]">
              {processes.map((p) => (
                <div
                  key={p.pid}
                  className="px-1.5 py-0.5 flex items-center justify-between gap-2"
                >
                  <span className="truncate">
                    {'  '}
                    {p.runtime} ({p.label ?? p.name})
                  </span>
                  <span className="tabular-nums shrink-0 text-[#64748B]">
                    {p.memoryMB.toFixed(0)}MB
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Right Pane */}
          <div
            className={`rounded-md border p-3.5 overflow-auto ${
              focusPane === 'logs' ? 'border-[#3B82F6]' : 'border-[#232A36]'
            }`}
            onClick={() => setFocusPane('logs')}
          >
            <div className="flex items-center justify-between text-[#CBD5E1] font-semibold mb-2">
              <span>UNIFIED LOG STREAM</span>
              {filterText && (
                <span className="text-[#93C5FD] font-normal">
                  filter: {filterText}
                </span>
              )}
            </div>
            <div className="space-y-0.5">
              {visibleLogs.map((entry) => (
                <div key={entry.id} className="flex gap-2.5">
                  <span
                    className={`w-12 shrink-0 font-semibold ${
                      entry.level === 'ERROR'
                        ? 'text-[#EF4444]'
                        : entry.level === 'WARN'
                        ? 'text-[#F59E0B]'
                        : entry.level === 'DEBUG'
                        ? 'text-[#94A3B8]'
                        : 'text-[#10B981]'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-[#93C5FD] shrink-0 w-36 truncate">
                    {entry.service}
                  </span>
                  <span className="text-[#E2E8F0] break-words flex-1">
                    {entry.message}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Shortcut Strip */}
        <div className="mt-3 pt-2.5 border-t border-[#1A202B] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
          {filtering ? (
            <div className="flex items-center gap-2 w-full">
              <span className="text-[#3B82F6]">/</span>
              <input
                ref={filterInputRef}
                type="text"
                aria-label="Filter TUI logs"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                onBlur={() => setFiltering(false)}
                placeholder="Type filter text and press Enter..."
                className="flex-1 bg-transparent text-[#EDF0F5] focus:outline-none"
              />
            </div>
          ) : (
            <>
              <span>
                tab: switch pane · j/k: select · r: restart container · /: filter logs · q: clear filter
              </span>
              <button
                type="button"
                onClick={() => {
                  setFiltering(true);
                  setTimeout(() => filterInputRef.current?.focus(), 0);
                }}
                className="text-[#93C5FD] hover:underline"
              >
                Focus filter (/)
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
