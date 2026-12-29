'use client';

import React, { useMemo, useState } from 'react';
import {
  X,
  RotateCcw,
  Copy,
  Check,
  Terminal,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Bookmark,
  ExternalLink,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { BrowserKind, BrowserTab, ParkedTab } from '@/lib/types';
import { DEFAULT_BROWSER_ENDPOINTS } from '@/lib/seed-data';

interface BrowserTabsViewProps {
  tabs: BrowserTab[];
  parkedTabs: ParkedTab[];
  cdpOnline: boolean;
  reclaimedMB: number;
  statusMessage?: string | null;
  onToggleCdp: () => void;
  onTrimTab: (id: string) => void;
  onParkTab: (id: string) => void;
  onReopenParkedTab: (id: string) => void;
  onRemoveParkedTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onRestoreTabs: () => void;
}

const BROWSER_LABELS: Record<BrowserKind, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  brave: 'Brave',
  firefox: 'Firefox',
};

const BROWSER_TEXT_COLORS: Record<BrowserKind, string> = {
  chrome: 'text-[#60A5FA]',
  edge: 'text-[#38BDF8]',
  brave: 'text-[#FB923C]',
  firefox: 'text-[#F59E0B]',
};

const LAUNCH_COMMANDS = [
  {
    label: 'Chrome · Work Profile (port 9222)',
    protocol: 'CDP',
    command:
      '& "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\\Google\\Chrome\\Work"',
  },
  {
    label: 'Chrome · Personal Profile (port 9223)',
    protocol: 'CDP',
    command:
      '& "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=9223 --user-data-dir="$env:LOCALAPPDATA\\Google\\Chrome\\Personal"',
  },
  {
    label: 'Microsoft Edge (port 9224)',
    protocol: 'CDP',
    command:
      '& "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" --remote-debugging-port=9224',
  },
  {
    label: 'Brave Browser (port 9225)',
    protocol: 'CDP',
    command:
      '& "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe" --remote-debugging-port=9225',
  },
  {
    label: 'Firefox · WebDriver BiDi (port 9226)',
    protocol: 'BiDi',
    command:
      '& "C:\\Program Files\\Mozilla Firefox\\firefox.exe" --remote-debugging-port=9226',
  },
];

export function BrowserTabsView({
  tabs,
  parkedTabs,
  cdpOnline,
  reclaimedMB,
  statusMessage,
  onToggleCdp,
  onTrimTab,
  onParkTab,
  onReopenParkedTab,
  onRemoveParkedTab,
  onCloseTab,
  onRestoreTabs,
}: BrowserTabsViewProps) {
  const [browserFilter, setBrowserFilter] = useState<'all' | BrowserKind>('all');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [sortDesc, setSortDesc] = useState(true);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const profiles = useMemo(() => {
    const base =
      browserFilter === 'all'
        ? tabs
        : tabs.filter((t) => t.browser === browserFilter);
    return Array.from(new Set(base.map((t) => t.profile))).sort();
  }, [tabs, browserFilter]);

  const filteredTabs = useMemo(() => {
    const matched = tabs.filter((t) => {
      if (browserFilter !== 'all' && t.browser !== browserFilter) return false;
      if (profileFilter !== 'all' && t.profile !== profileFilter) return false;
      return true;
    });
    matched.sort((a, b) => (sortDesc ? b.memoryMB - a.memoryMB : a.memoryMB - b.memoryMB));
    return matched;
  }, [tabs, browserFilter, profileFilter, sortDesc]);

  const totalMemoryMB = useMemo(
    () => filteredTabs.reduce((sum, t) => sum + t.memoryMB, 0),
    [filteredTabs]
  );

  const counts = useMemo(() => {
    const c: Record<'all' | BrowserKind, number> = {
      all: tabs.length,
      chrome: 0,
      edge: 0,
      brave: 0,
      firefox: 0,
    };
    for (const t of tabs) c[t.browser] += 1;
    return c;
  }, [tabs]);

  const handleCopyCommand = async (label: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(label);
      setTimeout(() => setCopiedCmd((cur) => (cur === label ? null : cur)), 1500);
    } catch {
      // Clipboard may be restricted in headless contexts
    }
  };

  const renderSetupGuide = () => (
    <div className="border border-[#232A36] bg-[#12161D] rounded-lg p-5 space-y-4">
      <div className="flex items-start gap-3">
        <Terminal className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[#EDF0F5]">
            Multiple profiles &amp; browser launch commands (Windows PowerShell)
          </h2>
          <p className="text-xs text-[#94A3B8] leading-relaxed max-w-3xl">
            <strong className="text-[#CBD5E1] font-medium">Same profile across multiple windows</strong> shares one port (e.g. <code className="font-mono text-[#CBD5E1]">9222</code>).{' '}
            <strong className="text-[#CBD5E1] font-medium">Different user profiles</strong> run as separate processes, so give each its own <code className="font-mono text-[#CBD5E1]">--remote-debugging-port</code> and <code className="font-mono text-[#CBD5E1]">--user-data-dir</code>.{' '}
            <strong className="text-[#CBD5E1] font-medium">Trim</strong> runs CDP <code className="font-mono text-[#CBD5E1]">HeapProfiler.collectGarbage</code> without closing the tab; <strong className="text-[#CBD5E1] font-medium">Park</strong> saves the URL in DockPulse and closes the tab to free 100% RAM (with one-click Reopen). For native tab discarding inside the tab strip, use <code className="font-mono text-[#CBD5E1]">chrome://discards</code>, <code className="font-mono text-[#CBD5E1]">edge://discards</code>, or <code className="font-mono text-[#CBD5E1]">brave://discards</code>.
          </p>
        </div>
      </div>

      <div className="space-y-2">
        {LAUNCH_COMMANDS.map((item) => (
          <div
            key={item.label}
            className="rounded-md border border-[#232A36] bg-[#0B0D11] px-3 py-2.5 flex items-start justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#8E98A8] mb-1">
                {item.label} · {item.protocol}
              </div>
              <code className="text-xs font-mono text-[#E2E8F0] break-all">
                {item.command}
              </code>
            </div>
            <button
              type="button"
              aria-label={`Copy ${item.label} command`}
              onClick={() => handleCopyCommand(item.label, item.command)}
              className="p-1.5 rounded text-[#8E98A8] hover:text-[#EDF0F5] hover:bg-[#181D26] shrink-0 transition-colors"
            >
              {copiedCmd === item.label ? (
                <Check className="w-4 h-4 text-[#10B981]" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-[1400px] mx-auto">
      {/* Header Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pb-5 border-b border-[#232A36]">
        <div>
          <div className="text-xs text-[#8E98A8]">Monitored Tabs</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#EDF0F5] mt-1">
            {cdpOnline ? filteredTabs.length : 0}
          </div>
        </div>
        <div>
          <div className="text-xs text-[#8E98A8]">Active Endpoints</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#EDF0F5] mt-1">
            {cdpOnline ? DEFAULT_BROWSER_ENDPOINTS.length : 0}
            <span className="text-sm text-[#64748B] font-normal">
              /{DEFAULT_BROWSER_ENDPOINTS.length}
            </span>
          </div>
        </div>
        <div>
          <div className="text-xs text-[#8E98A8]">Estimated Renderer RAM</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#EDF0F5] mt-1">
            {cdpOnline ? `${(totalMemoryMB / 1024).toFixed(2)}` : '0.00'}{' '}
            <span className="text-sm text-[#64748B] font-normal">GB</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-[#8E98A8]">Reclaimed This Session</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-[#10B981] mt-1">
            {reclaimedMB.toFixed(1)}{' '}
            <span className="text-sm text-[#64748B] font-normal">MB</span>
          </div>
        </div>
      </div>

      {/* Filters & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Filter by browser"
            className="flex flex-wrap items-center gap-1 p-0.5 rounded-md bg-[#12161D] border border-[#232A36]"
          >
            {(['all', 'chrome', 'edge', 'brave', 'firefox'] as const).map((b) => {
              const active = browserFilter === b;
              const label = b === 'all' ? 'All' : BROWSER_LABELS[b];
              return (
                <button
                  key={b}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setBrowserFilter(b);
                    setProfileFilter('all');
                  }}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1E2532] text-[#EDF0F5]'
                      : 'text-[#8E98A8] hover:text-[#CBD5E1]'
                  }`}
                >
                  {label} ({counts[b]})
                </button>
              );
            })}
          </div>

          <select
            aria-label="Filter by browser profile"
            value={profileFilter}
            onChange={(e) => setProfileFilter(e.target.value)}
            className="px-3 py-1.5 text-xs bg-[#12161D] border border-[#232A36] rounded-md text-[#EDF0F5] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
          >
            <option value="all">All profiles</option>
            {profiles.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cdpOnline && tabs.length + parkedTabs.length < 6 && (
            <button
              type="button"
              onClick={onRestoreTabs}
              className="px-3 py-1.5 text-xs font-medium bg-[#12161D] hover:bg-[#181D26] border border-[#232A36] rounded-md text-[#EDF0F5] flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore Sample Tabs
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSetupGuide((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium bg-[#12161D] hover:bg-[#181D26] border border-[#232A36] rounded-md text-[#CBD5E1] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            Profile &amp; Launch Guide
            {showSetupGuide ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSortDesc((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium bg-[#12161D] hover:bg-[#181D26] border border-[#232A36] rounded-md text-[#CBD5E1] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            Memory {sortDesc ? 'High → Low' : 'Low → High'}
          </button>
          <button
            type="button"
            onClick={onToggleCdp}
            className="px-3 py-1.5 text-xs font-medium bg-[#12161D] hover:bg-[#181D26] border border-[#232A36] rounded-md text-[#CBD5E1] transition-colors whitespace-nowrap"
          >
            {cdpOnline ? 'Simulate Offline' : 'Reconnect Browsers'}
          </button>
        </div>
      </div>

      {/* Inline Action Feedback */}
      {statusMessage && (
        <div
          role="status"
          className="text-xs text-[#CBD5E1] border border-[#232A36] bg-[#12161D] rounded-md px-3.5 py-2"
        >
          {statusMessage}
        </div>
      )}

      {/* Collapsible Multi-Profile & Multi-Browser Guide */}
      {(showSetupGuide || !cdpOnline) && renderSetupGuide()}

      {/* Browser Tabs Table */}
      {cdpOnline && filteredTabs.length === 0 ? (
        <div className="border border-[#232A36] bg-[#12161D] rounded-lg p-10 text-center space-y-3">
          <p className="text-sm text-[#EDF0F5] font-medium">
            No open tabs match this browser/profile filter
          </p>
          <p className="text-xs text-[#8E98A8]">
            You reclaimed {reclaimedMB.toFixed(1)} MB across this session.
          </p>
          <button
            type="button"
            onClick={onRestoreTabs}
            className="px-4 py-2 text-xs font-medium bg-[#3B82F6] hover:bg-[#2563EB] text-white rounded-md transition-colors"
          >
            Restore Sample Tabs
          </button>
        </div>
      ) : cdpOnline ? (
        <div className="border border-[#232A36] rounded-lg overflow-x-auto bg-[#12161D]">
          <table className="w-full text-left border-collapse text-xs min-w-[920px]">
            <thead>
              <tr className="border-b border-[#232A36] text-[#8E98A8] font-medium">
                <th className="py-2.5 px-4">Browser &amp; Profile</th>
                <th className="py-2.5 px-3">Tab Title &amp; URL</th>
                <th className="py-2.5 px-3">Port / Target</th>
                <th className="py-2.5 px-3 text-right">PID</th>
                <th className="py-2.5 px-3 text-right">RSS Memory</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTabs.map((tab) => {
                const memRatio = Math.min(100, (tab.memoryMB / 800) * 100);
                const heavy = tab.memoryMB >= 500;
                return (
                  <tr
                    key={tab.id}
                    className="border-b border-[#1A202B] last:border-b-0 hover:bg-[#171C26] transition-colors h-[56px]"
                  >
                    <td className="px-4 py-2 whitespace-nowrap">
                      <div className={`font-medium ${BROWSER_TEXT_COLORS[tab.browser]}`}>
                        {BROWSER_LABELS[tab.browser]}
                      </div>
                      <div className="text-[11px] text-[#8E98A8] mt-0.5">
                        {tab.profile}
                      </div>
                    </td>
                    <td className="px-3 py-2 max-w-[340px]">
                      <div className="font-medium text-[#EDF0F5] truncate">
                        {tab.title}
                      </div>
                      <div className="text-[11px] font-mono text-[#64748B] truncate mt-0.5">
                        {tab.url}
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-[#94A3B8] whitespace-nowrap">
                      :{tab.port} · {tab.id}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#94A3B8]">
                      {tab.pid}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex flex-col items-end gap-1 min-w-[110px]">
                        <span
                          className={`font-mono tabular-nums font-medium ${
                            heavy ? 'text-[#F59E0B]' : 'text-[#EDF0F5]'
                          }`}
                        >
                          {tab.memoryMB.toFixed(1)} MB
                        </span>
                        <div className="w-24 h-1 rounded-full bg-[#1E2532] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              heavy ? 'bg-[#F59E0B]' : 'bg-[#3B82F6]'
                            }`}
                            style={{ width: `${memRatio}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {tab.canClose ? (
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            title="Run CDP HeapProfiler.collectGarbage without closing the tab"
                            aria-label={`Trim RAM for ${tab.title}`}
                            onClick={() => onTrimTab(tab.id)}
                            className="px-2 py-1.5 rounded-md text-[11px] font-medium text-[#93C5FD] hover:bg-[#3B82F6]/15 border border-transparent hover:border-[#3B82F6]/30 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            Trim
                          </button>
                          <button
                            type="button"
                            title="Save URL in DockPulse, close tab to reclaim full RAM, and reopen later"
                            aria-label={`Park tab ${tab.title}`}
                            onClick={() => onParkTab(tab.id)}
                            className="px-2 py-1.5 rounded-md text-[11px] font-medium text-[#CBD5E1] hover:bg-[#1E2532] border border-transparent hover:border-[#2E3847] transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Bookmark className="w-3.5 h-3.5" />
                            Park
                          </button>
                          <button
                            type="button"
                            title="Close tab permanently via CDP"
                            aria-label={`Close tab ${tab.title}`}
                            onClick={() => onCloseTab(tab.id)}
                            className="px-2 py-1.5 rounded-md text-[11px] font-medium text-[#FCA5A5] hover:bg-[#EF4444]/15 border border-transparent hover:border-[#EF4444]/30 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <X className="w-3.5 h-3.5" />
                            Close
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] font-mono text-[#64748B]">
                          BiDi read-only
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Parked Tabs Section (only shown when user has parked at least one tab) */}
      {parkedTabs.length > 0 && (
        <section aria-label="Parked Tabs" className="space-y-2.5 pt-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#EDF0F5]">
              Parked Tabs ({parkedTabs.length})
            </h2>
            <span className="text-xs text-[#8E98A8]">
              Closed to free RAM · reopen in one click on the same browser &amp; profile
            </span>
          </div>
          <div className="border border-[#232A36] rounded-lg overflow-x-auto bg-[#12161D]">
            <table className="w-full text-left border-collapse text-xs min-w-[760px]">
              <thead>
                <tr className="border-b border-[#232A36] text-[#8E98A8] font-medium">
                  <th className="py-2.5 px-4">Browser &amp; Profile</th>
                  <th className="py-2.5 px-3">Saved Tab</th>
                  <th className="py-2.5 px-3 text-right">Freed RAM</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {parkedTabs.map((pt) => (
                  <tr
                    key={pt.id}
                    className="border-b border-[#1A202B] last:border-b-0 hover:bg-[#171C26] transition-colors h-[52px]"
                  >
                    <td className="px-4 py-2 whitespace-nowrap">
                      <span className={`font-medium ${BROWSER_TEXT_COLORS[pt.browser]}`}>
                        {BROWSER_LABELS[pt.browser]}
                      </span>
                      <span className="text-[#8E98A8]"> · {pt.profile} (:{pt.port})</span>
                    </td>
                    <td className="px-3 py-2 max-w-[400px]">
                      <div className="font-medium text-[#EDF0F5] truncate">
                        {pt.title}
                      </div>
                      <div className="text-[11px] font-mono text-[#64748B] truncate mt-0.5">
                        {pt.url}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#10B981] whitespace-nowrap">
                      {pt.savedMemoryMB.toFixed(1)} MB
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          aria-label={`Reopen parked tab ${pt.title}`}
                          onClick={() => onReopenParkedTab(pt.id)}
                          className="px-2.5 py-1.5 rounded-md text-[11px] font-medium bg-[#182030] hover:bg-[#1E2A40] text-[#93C5FD] border border-[#2B3A55] transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Reopen
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove parked tab ${pt.title}`}
                          onClick={() => onRemoveParkedTab(pt.id)}
                          className="p-1.5 rounded-md text-[#8E98A8] hover:text-[#FCA5A5] hover:bg-[#EF4444]/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
