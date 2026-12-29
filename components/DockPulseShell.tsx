'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Network,
  ScrollText,
  Server,
  Globe,
  Terminal,
  User,
  Menu,
  X,
} from 'lucide-react';
import {
  DEFAULT_WINDOWS_LOG_DIR,
  RingBuffer,
  normalizeLogEntry,
} from '@/lib/dockpulse-engine';
import {
  INITIAL_BROWSER_TABS,
  INITIAL_CONTAINERS,
  INITIAL_LOGS,
  INITIAL_PROCESSES,
  SIMULATED_LOG_TEMPLATES,
} from '@/lib/seed-data';
import type {
  ActiveTab,
  BrowserTab,
  ContainerInfo,
  LogEntry,
  LogSourceFilter,
  LogStorageConfig,
  ParkedTab,
  ProcessInfo,
} from '@/lib/types';
import { TopologyView } from './TopologyView';
import { LogViewer } from './LogViewer';
import { ServicesView } from './ServicesView';
import { BrowserTabsView } from './BrowserTabsView';
import { TuiPreviewView } from './TuiPreviewView';

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'services', label: 'Services', title: 'Containers & Processes', icon: Server },
  { id: 'logs', label: 'Live Logs', title: 'Unified Log Stream', icon: ScrollText },
  { id: 'chrome', label: 'Browser Tabs', title: 'Browser Tab Memory', icon: Globe },
  { id: 'topology', label: 'Topology', title: 'Service Topology', icon: Network },
  { id: 'tui', label: 'TUI Preview', title: 'Terminal UI Preview', icon: Terminal },
];

const RING_CAPACITY_PER_SERVICE = 1000;

export function DockPulseShell() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('services');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [dockerOnline, setDockerOnline] = useState(true);
  const [cdpOnline, setCdpOnline] = useState(true);
  const [containers, setContainers] = useState<ContainerInfo[]>(INITIAL_CONTAINERS);
  const [processes, setProcesses] = useState<ProcessInfo[]>(INITIAL_PROCESSES);
  const [browserTabs, setBrowserTabs] = useState<BrowserTab[]>(INITIAL_BROWSER_TABS);
  const [parkedTabs, setParkedTabs] = useState<ParkedTab[]>([]);
  const [browserStatusMsg, setBrowserStatusMsg] = useState<string | null>(null);
  const [reclaimedMB, setReclaimedMB] = useState(0);
  const [topologyFocusId, setTopologyFocusId] = useState<string | null>(null);
  const [hostIdentity, setHostIdentity] = useState<{
    hostUser: string;
    hostName: string;
  }>({ hostUser: '', hostName: '' });

  useEffect(() => {
    let active = true;
    fetch('/api/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const hostUser = typeof data.hostUser === 'string' ? data.hostUser.trim() : '';
        const hostName = typeof data.hostName === 'string' ? data.hostName.trim() : '';
        if (hostUser) {
          setHostIdentity({ hostUser, hostName });
        }
      })
      .catch(() => {
        // Expected in hosted preview without the local Go daemon.
      });
    return () => {
      active = false;
    };
  }, []);

  const [storageConfig, setStorageConfig] = useState<LogStorageConfig>({
    enabled: true,
    directory: DEFAULT_WINDOWS_LOG_DIR,
    autoCreate: true,
    format: 'jsonl',
  });

  const [logs, setLogs] = useState<LogEntry[]>(INITIAL_LOGS);
  const [logsPaused, setLogsPaused] = useState(false);
  const [logFilterTarget, setLogFilterTarget] = useState<{
    source: LogSourceFilter;
    project: string;
    service: string;
  }>({ source: 'all', project: 'all', service: 'all' });

  const ringBuffersRef = useRef<Map<string, RingBuffer<LogEntry>>>(new Map());
  const templateIndexRef = useRef(0);

  useEffect(() => {
    const map = ringBuffersRef.current;
    map.clear();
    for (const entry of INITIAL_LOGS) {
      const key = `${entry.sourceType}:${entry.project}:${entry.service}`;
      let rb = map.get(key);
      if (!rb) {
        rb = new RingBuffer<LogEntry>(RING_CAPACITY_PER_SERVICE);
        map.set(key, rb);
      }
      rb.push(entry);
    }
  }, []);

  const pushLogEntry = useCallback((entry: LogEntry) => {
    const map = ringBuffersRef.current;
    const key = `${entry.sourceType}:${entry.project}:${entry.service}`;
    let rb = map.get(key);
    if (!rb) {
      rb = new RingBuffer<LogEntry>(RING_CAPACITY_PER_SERVICE);
      map.set(key, rb);
    }
    rb.push(entry);

    const merged: LogEntry[] = [];
    for (const buffer of map.values()) {
      merged.push(...buffer.toArray());
    }
    merged.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    setLogs(merged.slice(-1500));
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!logsPaused) {
        const template =
          SIMULATED_LOG_TEMPLATES[
            templateIndexRef.current % SIMULATED_LOG_TEMPLATES.length
          ];
        templateIndexRef.current += 1;

        if (template.sourceType === 'process' || dockerOnline) {
          pushLogEntry(
            normalizeLogEntry({
              sourceType: template.sourceType,
              project: template.project,
              service: template.service,
              level: template.level,
              message: template.message,
            })
          );
        }
      }

      setContainers((prev) =>
        prev.map((c, idx) => {
          if (c.state !== 'running') return c;
          const drift = (((templateIndexRef.current + idx) % 3) - 1) * 0.3;
          return {
            ...c,
            cpuPercent: Math.max(0.2, Number((c.cpuPercent + drift).toFixed(1))),
            uptimeSeconds: c.uptimeSeconds + 3,
          };
        })
      );
      setProcesses((prev) =>
        prev.map((p, idx) => {
          const drift = (((templateIndexRef.current + idx) % 3) - 1) * 0.2;
          return {
            ...p,
            cpuPercent: Math.max(0.1, Number((p.cpuPercent + drift).toFixed(1))),
          };
        })
      );
    }, 3000);

    return () => window.clearInterval(timer);
  }, [logsPaused, dockerOnline, pushLogEntry]);

  const handleContainerAction = useCallback(
    (id: string, action: 'start' | 'stop' | 'restart') => {
      setContainers((prev) =>
        prev.map((c) => {
          if (c.id !== id) return c;
          if (action === 'stop') {
            pushLogEntry(
              normalizeLogEntry({
                sourceType: 'docker',
                project: c.project,
                service: c.service,
                level: 'WARN',
                message: `Container ${c.name} received SIGTERM and stopped gracefully`,
              })
            );
            return {
              ...c,
              state: 'exited',
              statusText: 'Exited (0) just now',
              uptimeSeconds: 0,
              cpuPercent: 0,
              memoryMB: 0,
            };
          }
          if (action === 'start') {
            pushLogEntry(
              normalizeLogEntry({
                sourceType: 'docker',
                project: c.project,
                service: c.service,
                level: 'INFO',
                message: `Container ${c.name} started on network ${c.networks[0] ?? 'bridge'}`,
              })
            );
            return {
              ...c,
              state: 'running',
              statusText: 'Up just now',
              uptimeSeconds: 5,
              cpuPercent: 2.4,
              memoryMB: Math.max(48, Number((c.memoryLimitMB * 0.14).toFixed(1))),
            };
          }
          pushLogEntry(
            normalizeLogEntry({
              sourceType: 'docker',
              project: c.project,
              service: c.service,
              level: 'INFO',
              message: `Container ${c.name} restarted successfully`,
            })
          );
          return {
            ...c,
            state: 'running',
            statusText: 'Up just now',
            uptimeSeconds: 2,
            cpuPercent: Math.max(1.5, c.cpuPercent),
            memoryMB:
              c.memoryMB > 0
                ? c.memoryMB
                : Math.max(48, Number((c.memoryLimitMB * 0.14).toFixed(1))),
          };
        })
      );
    },
    [pushLogEntry]
  );

  const handleInspectLogs = useCallback(
    (project: string, service: string, sourceType?: 'docker' | 'process') => {
      setLogFilterTarget({
        source: sourceType ?? 'all',
        project,
        service,
      });
      setActiveTab('logs');
    },
    []
  );

  const handleOpenTopology = useCallback((nodeId: string) => {
    setTopologyFocusId(nodeId);
    setActiveTab('topology');
  }, []);

  const handleClearLogs = useCallback(() => {
    ringBuffersRef.current.clear();
    setLogs([]);
  }, []);

  const handleTrimBrowserTab = useCallback(
    (id: string) => {
      const target = browserTabs.find((t) => t.id === id);
      if (!target || !target.canClose) return;
      const ratio = target.lastGcReclaimedMB ? 0.04 : 0.18;
      const freed = Math.max(4.0, Number((target.memoryMB * ratio).toFixed(1)));
      const nextMem = Math.max(48.0, Number((target.memoryMB - freed).toFixed(1)));
      const actualFreed = Number((target.memoryMB - nextMem).toFixed(1));
      if (actualFreed <= 0) {
        setBrowserStatusMsg(
          `Already trimmed "${target.title}" — use Park to reclaim the remaining ${target.memoryMB.toFixed(1)} MB.`
        );
        return;
      }
      setBrowserTabs((prev) =>
        prev.map((t) =>
          t.id === id
            ? {
                ...t,
                memoryMB: nextMem,
                lastGcReclaimedMB: Number(((t.lastGcReclaimedMB ?? 0) + actualFreed).toFixed(1)),
              }
            : t
        )
      );
      setReclaimedMB((total) => Number((total + actualFreed).toFixed(1)));
      setBrowserStatusMsg(
        `Trimmed ${actualFreed.toFixed(1)} MB from "${target.title}" via HeapProfiler.collectGarbage (tab kept open).`
      );
    },
    [browserTabs]
  );

  const handleParkBrowserTab = useCallback(
    (id: string) => {
      const target = browserTabs.find((t) => t.id === id);
      if (!target || !target.canClose) return;
      setBrowserTabs((prev) => prev.filter((t) => t.id !== id));
      setReclaimedMB((total) => Number((total + target.memoryMB).toFixed(1)));
      setParkedTabs((cur) => {
        if (cur.some((p) => p.id === target.id)) return cur;
        return [
          {
            id: target.id,
            browser: target.browser,
            profile: target.profile,
            port: target.port,
            title: target.title,
            url: target.url,
            savedMemoryMB: target.memoryMB,
            parkedAt: new Date().toISOString(),
          },
          ...cur,
        ];
      });
      setBrowserStatusMsg(
        `Parked "${target.title}" and freed ${target.memoryMB.toFixed(1)} MB. Reopen it anytime from Parked Tabs.`
      );
    },
    [browserTabs]
  );

  const handleReopenParkedTab = useCallback(
    (id: string) => {
      const target = parkedTabs.find((p) => p.id === id);
      if (!target) return;
      setParkedTabs((prev) => prev.filter((p) => p.id !== id));
      setBrowserTabs((cur) => {
        if (cur.some((t) => t.id === target.id)) return cur;
        return [
          {
            id: target.id,
            browser: target.browser,
            profile: target.profile,
            port: target.port,
            title: target.title,
            url: target.url,
            type: 'page',
            memoryMB: Math.max(96, Number((target.savedMemoryMB * 0.65).toFixed(1))),
            pid: 46000 + Math.floor(Math.random() * 2000),
            canClose: true,
          },
          ...cur,
        ];
      });
      setBrowserStatusMsg(
        `Reopened "${target.title}" in ${target.browser} (${target.profile} :${target.port}).`
      );
    },
    [parkedTabs]
  );

  const handleRemoveParkedTab = useCallback((id: string) => {
    setParkedTabs((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleCloseBrowserTab = useCallback(
    (id: string) => {
      const target = browserTabs.find((t) => t.id === id);
      if (!target) return;
      setBrowserTabs((prev) => prev.filter((t) => t.id !== id));
      setReclaimedMB((total) => Number((total + target.memoryMB).toFixed(1)));
      setBrowserStatusMsg(
        `Closed "${target.title}" permanently and freed ${target.memoryMB.toFixed(1)} MB.`
      );
    },
    [browserTabs]
  );

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-[#0B0D11] text-[#EDF0F5]">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-[232px] shrink-0 flex-col border-r border-[#232A36] bg-[#0E1117]">
        <div className="h-14 px-5 border-b border-[#232A36] flex items-center">
          <span className="text-[17px] font-bold tracking-tight text-[#EDF0F5] whitespace-nowrap">
            DockPulse
          </span>
        </div>

        <nav aria-label="Primary" className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'logs' && activeTab !== 'logs') {
                    setLogFilterTarget({ source: 'all', project: 'all', service: 'all' });
                  }
                  setActiveTab(item.id);
                }}
                aria-current={active ? 'page' : undefined}
                className={`w-full px-3 py-2 rounded-md text-[13px] font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#182030] text-[#EDF0F5]'
                    : 'text-[#8E98A8] hover:text-[#EDF0F5] hover:bg-[#141923]'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-[#3B82F6]' : 'text-[#64748B]'
                  }`}
                />
                {item.label}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-[#0E1117] border-r border-[#232A36] flex flex-col">
            <div className="h-14 px-5 border-b border-[#232A36] flex items-center justify-between">
              <span className="text-[17px] font-bold tracking-tight text-[#EDF0F5]">
                DockPulse
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded text-[#8E98A8] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav aria-label="Mobile" className="p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 rounded-md text-sm font-medium flex items-center gap-2.5 ${
                      active
                        ? 'bg-[#182030] text-white'
                        : 'text-[#8E98A8] hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 border-b border-[#232A36] bg-[#0B0D11] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 -ml-1.5 rounded text-[#8E98A8] hover:text-white"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm font-semibold text-[#EDF0F5] truncate">
              {currentNav.title}
            </h1>
          </div>

          <div
            title={
              hostIdentity.hostUser
                ? `${hostIdentity.hostUser}${hostIdentity.hostName ? ` (${hostIdentity.hostName})` : ''}`
                : 'Displays your laptop OS account name automatically when running dockpulse.exe locally'
            }
            className="flex items-center gap-2 text-xs text-[#CBD5E1] shrink-0 whitespace-nowrap"
          >
            <User className="w-3.5 h-3.5 text-[#8E98A8] shrink-0" />
            <span className="font-medium">
              {hostIdentity.hostUser || 'Local user'}
            </span>
            {hostIdentity.hostName && (
              <span className="hidden sm:inline text-[#64748B]">
                · {hostIdentity.hostName}
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-auto">
          {activeTab === 'services' && (
            <ServicesView
              containers={containers}
              processes={processes}
              dockerOnline={dockerOnline}
              onToggleDocker={() => setDockerOnline((v) => !v)}
              onContainerAction={handleContainerAction}
              onInspectLogs={handleInspectLogs}
              onOpenTopology={handleOpenTopology}
            />
          )}

          {activeTab === 'logs' && (
            <LogViewer
              key={`${logFilterTarget.source}:${logFilterTarget.project}:${logFilterTarget.service}`}
              logs={logs}
              bufferCapacity={RING_CAPACITY_PER_SERVICE}
              paused={logsPaused}
              storageConfig={storageConfig}
              onUpdateStorageConfig={setStorageConfig}
              onTogglePause={() => setLogsPaused((v) => !v)}
              onClearLogs={handleClearLogs}
              initialSource={logFilterTarget.source}
              initialProject={logFilterTarget.project}
              initialService={logFilterTarget.service}
            />
          )}

          {activeTab === 'chrome' && (
            <BrowserTabsView
              tabs={browserTabs}
              parkedTabs={parkedTabs}
              cdpOnline={cdpOnline}
              reclaimedMB={reclaimedMB}
              statusMessage={browserStatusMsg}
              onToggleCdp={() => setCdpOnline((v) => !v)}
              onTrimTab={handleTrimBrowserTab}
              onParkTab={handleParkBrowserTab}
              onReopenParkedTab={handleReopenParkedTab}
              onRemoveParkedTab={handleRemoveParkedTab}
              onCloseTab={handleCloseBrowserTab}
              onRestoreTabs={() => {
                setBrowserTabs(INITIAL_BROWSER_TABS);
                setParkedTabs([]);
                setBrowserStatusMsg(null);
              }}
            />
          )}

          {activeTab === 'topology' && (
            <TopologyView
              containers={containers}
              processes={processes}
              dockerOnline={dockerOnline}
              focusTargetId={topologyFocusId}
              onSelectFocusTarget={setTopologyFocusId}
              onToggleDocker={() => setDockerOnline((v) => !v)}
              onRestartContainer={(id) => handleContainerAction(id, 'restart')}
              onInspectLogs={handleInspectLogs}
            />
          )}

          {activeTab === 'tui' && (
            <TuiPreviewView
              containers={dockerOnline ? containers : []}
              processes={processes}
              logs={logs}
              onRestartContainer={(id) => handleContainerAction(id, 'restart')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
