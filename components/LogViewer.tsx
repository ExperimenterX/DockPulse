'use client';

import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  Pause,
  Play,
  Trash2,
  Copy,
  Check,
  Search,
  AlertCircle,
  HardDrive,
  Download,
  FolderOpen,
  ShieldCheck,
} from 'lucide-react';
import {
  filterLogs,
  formatTimestampTime,
  getLogFileExtension,
  getLogMimeType,
  serializeLogs,
} from '@/lib/dockpulse-engine';
import type {
  LogEntry,
  LogLevel,
  LogSourceFilter,
  LogStorageConfig,
  LogStorageFormat,
} from '@/lib/types';

interface DirectoryHandleLike {
  name: string;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<{
    createWritable: () => Promise<{
      write: (data: string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (options?: {
      mode?: 'read' | 'readwrite';
    }) => Promise<DirectoryHandleLike>;
  }
}

interface LogViewerProps {
  logs: LogEntry[];
  bufferCapacity: number;
  paused: boolean;
  storageConfig: LogStorageConfig;
  onUpdateStorageConfig: (next: LogStorageConfig) => void;
  onTogglePause: () => void;
  onClearLogs: () => void;
  initialSource?: LogSourceFilter;
  initialProject?: string;
  initialService?: string;
}

const ALL_LEVELS: LogLevel[] = ['INFO', 'WARN', 'ERROR', 'DEBUG'];

const LEVEL_COLORS: Record<LogLevel, string> = {
  INFO: 'text-[#10B981]',
  WARN: 'text-[#F59E0B]',
  ERROR: 'text-[#EF4444]',
  DEBUG: 'text-[#94A3B8]',
};

const STORAGE_FORMATS: Array<{
  id: LogStorageFormat;
  label: string;
  hint: string;
}> = [
  { id: 'jsonl', label: 'JSONL / NDJSON (.jsonl)', hint: 'Crash-safe default (append-only)' },
  { id: 'json', label: 'JSON (.json)', hint: 'Atomic .tmp + fsync + rename' },
  { id: 'text', label: 'Plain Log (.log)', hint: 'Classic readable stdout log' },
  { id: 'csv', label: 'CSV (.csv)', hint: 'Spreadsheet & pandas analysis' },
];

export function LogViewer({
  logs,
  bufferCapacity,
  paused,
  storageConfig,
  onUpdateStorageConfig,
  onTogglePause,
  onClearLogs,
  initialSource = 'all',
  initialProject = 'all',
  initialService = 'all',
}: LogViewerProps) {
  const [sourceType, setSourceType] = useState<LogSourceFilter>(initialSource);
  const [project, setProject] = useState(initialProject);
  const [service, setService] = useState(initialService);
  const [levels, setLevels] = useState<LogLevel[]>(ALL_LEVELS);
  const [regex, setRegex] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showStorage, setShowStorage] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [pickerNotice, setPickerNotice] = useState<string | null>(null);

  const dirHandleRef = useRef<DirectoryHandleLike | null>(null);
  const fallbackDirInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const projects = useMemo(
    () => Array.from(new Set(logs.map((l) => l.project))).sort(),
    [logs]
  );

  const services = useMemo(() => {
    const base = logs.filter((l) => {
      if (sourceType !== 'all' && l.sourceType !== sourceType) return false;
      if (project !== 'all' && l.project !== project) return false;
      return true;
    });
    return Array.from(new Set(base.map((l) => l.service))).sort();
  }, [logs, sourceType, project]);

  const { entries: visibleLogs, regexError } = useMemo(
    () => filterLogs(logs, { sourceType, project, service, levels, regex }),
    [logs, sourceType, project, service, levels, regex]
  );

  const processLogCount = useMemo(
    () => logs.filter((l) => l.sourceType === 'process').length,
    [logs]
  );
  const dockerLogCount = useMemo(
    () => logs.filter((l) => l.sourceType === 'docker').length,
    [logs]
  );

  useEffect(() => {
    if (!paused && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [visibleLogs.length, paused]);

  const toggleLevel = (lvl: LogLevel) => {
    setLevels((prev) => {
      if (prev.includes(lvl)) {
        const next = prev.filter((item) => item !== lvl);
        return next.length === 0 ? ALL_LEVELS : next;
      }
      return [...prev, lvl];
    });
  };

  const handleCopy = async (entry: LogEntry) => {
    const text = `${entry.timestamp} [${entry.level}] ${entry.sourceType}:${entry.project}/${entry.service}: ${entry.message}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId((cur) => (cur === entry.id ? null : cur)), 1500);
    } catch {
      // Clipboard blocked in some headless contexts
    }
  };

  const todayStamp = new Date().toISOString().slice(0, 10);
  const ext = getLogFileExtension(storageConfig.format);
  const targetFilename = `dockpulse-${todayStamp}.${ext}`;

  const handleBrowseFolder = async () => {
    setPickerNotice(null);
    if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') {
      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        dirHandleRef.current = handle;
        onUpdateStorageConfig({
          ...storageConfig,
          directory: handle.name,
          enabled: true,
        });
        setPickerNotice(`Selected folder "${handle.name}" — exports write directly here.`);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Embedded iframe or security restriction — fall back to directory input
        fallbackDirInputRef.current?.click();
        return;
      }
    }
    fallbackDirInputRef.current?.click();
  };

  const handleFallbackFolderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const rel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (rel && rel.includes('/')) {
      const folderName = rel.split('/')[0];
      dirHandleRef.current = null;
      onUpdateStorageConfig({
        ...storageConfig,
        directory: folderName,
        enabled: true,
      });
      setPickerNotice(`Selected folder "${folderName}" (browser downloads will save as ${targetFilename}).`);
    }
  };

  const handleSaveLogs = async () => {
    const payload = serializeLogs(visibleLogs, storageConfig.format);
    if (dirHandleRef.current) {
      try {
        const fileHandle = await dirHandleRef.current.getFileHandle(targetFilename, {
          create: true,
        });
        const writable = await fileHandle.createWritable();
        await writable.write(payload);
        await writable.close();
        setSavedNotice(
          `Saved ${visibleLogs.length} lines to ${dirHandleRef.current.name}/${targetFilename}`
        );
        setTimeout(() => setSavedNotice(null), 3000);
        return;
      } catch {
        // Fall through to standard browser download if permission expired
      }
    }

    const blob = new Blob([payload], { type: getLogMimeType(storageConfig.format) });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = targetFilename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setSavedNotice(`Exported ${visibleLogs.length} lines as ${targetFilename}`);
    setTimeout(() => setSavedNotice(null), 2600);
  };

  return (
    <div className="flex flex-col h-[calc(100vh-3.5rem)]">
      {/* Filter Toolbar */}
      <div className="px-4 sm:px-6 py-3.5 border-b border-[#232A36] bg-[#0B0D11] space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[#8E98A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Filter logs with regex"
              value={regex}
              onChange={(e) => setRegex(e.target.value)}
              placeholder="Regex filter (e.g. kafka|uvicorn|timeout)"
              className={`w-full pl-9 pr-3 py-2 text-xs font-mono bg-[#12161D] border rounded-md text-[#EDF0F5] placeholder-[#64748B] focus:outline-none focus-visible:ring-1 ${
                regexError
                  ? 'border-[#EF4444] focus-visible:ring-[#EF4444]'
                  : 'border-[#232A36] focus-visible:ring-[#3B82F6]'
              }`}
            />
          </div>

          <select
            aria-label="Filter by project"
            value={project}
            onChange={(e) => {
              setProject(e.target.value);
              setService('all');
            }}
            className="px-3 py-2 text-xs bg-[#12161D] border border-[#232A36] rounded-md text-[#EDF0F5] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
          >
            <option value="all">All projects</option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by service"
            value={service}
            onChange={(e) => setService(e.target.value)}
            className="px-3 py-2 text-xs bg-[#12161D] border border-[#232A36] rounded-md text-[#EDF0F5] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
          >
            <option value="all">All services</option>
            {services.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onTogglePause}
            className="px-3 py-2 text-xs font-medium bg-[#12161D] hover:bg-[#181D26] border border-[#232A36] rounded-md text-[#EDF0F5] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {paused ? 'Resume' : 'Pause'}
          </button>

          <button
            type="button"
            onClick={() => setShowStorage((v) => !v)}
            className={`px-3 py-2 text-xs font-medium border rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              showStorage
                ? 'bg-[#182030] border-[#3B82F6]/60 text-[#93C5FD]'
                : 'bg-[#12161D] hover:bg-[#181D26] border-[#232A36] text-[#EDF0F5]'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            Storage {storageConfig.enabled ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            onClick={onClearLogs}
            className="px-3 py-2 text-xs font-medium bg-[#12161D] hover:bg-[#181D26] border border-[#232A36] rounded-md text-[#94A3B8] hover:text-[#EDF0F5] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>

        {/* Source + Severity Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Filter log source"
              className="flex items-center gap-1 p-0.5 rounded-md bg-[#12161D] border border-[#232A36]"
            >
              {(
                [
                  { id: 'all', label: `All (${logs.length})` },
                  { id: 'docker', label: `Docker (${dockerLogCount})` },
                  { id: 'process', label: `Local Processes (${processLogCount})` },
                ] as const
              ).map((src) => {
                const active = sourceType === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSourceType(src.id);
                      setService('all');
                    }}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#1E2532] text-[#EDF0F5]'
                        : 'text-[#8E98A8] hover:text-[#CBD5E1]'
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#12161D] border border-[#232A36]">
              {ALL_LEVELS.map((lvl) => {
                const active = levels.includes(lvl);
                return (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => toggleLevel(lvl)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded transition-colors ${
                      active
                        ? `bg-[#1E2532] ${LEVEL_COLORS[lvl]} font-semibold`
                        : 'text-[#64748B] hover:text-[#CBD5E1]'
                    }`}
                  >
                    {lvl}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="text-xs font-mono tabular-nums text-[#8E98A8]">
            {visibleLogs.length} / {logs.length} shown · Cap {bufferCapacity}/service
            {storageConfig.enabled ? ` · ${storageConfig.format.toUpperCase()}` : ''}
            {paused ? ' · Paused' : ''}
          </div>
        </div>

        {regexError && (
          <div
            role="alert"
            className="flex items-center gap-2 text-xs text-[#FCA5A5] bg-[#EF4444]/10 border border-[#EF4444]/40 rounded-md px-3 py-2"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Invalid regex pattern: {regexError}</span>
          </div>
        )}

        {/* Log Output Persistence Settings Panel */}
        {showStorage && (
          <div className="p-4 rounded-lg border border-[#232A36] bg-[#12161D] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-[#EDF0F5]">
                  Persistent Log Output Storage
                </h3>
                <p className="text-[11px] text-[#8E98A8] mt-0.5">
                  Choose a folder via File Explorer or use the default Windows temp directory (<code className="font-mono text-[#CBD5E1]">%TEMP%\go\logs</code>, auto-created if missing).
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={storageConfig.enabled}
                  onChange={(e) =>
                    onUpdateStorageConfig({ ...storageConfig, enabled: e.target.checked })
                  }
                  className="accent-[#3B82F6] w-3.5 h-3.5"
                />
                Enable storage
              </label>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[1fr_250px_auto] gap-3 items-end">
              <div>
                <label
                  htmlFor="log-storage-dir"
                  className="block text-[11px] text-[#8E98A8] mb-1"
                >
                  Output folder
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="log-storage-dir"
                    type="text"
                    value={storageConfig.directory}
                    onChange={(e) => {
                      dirHandleRef.current = null;
                      onUpdateStorageConfig({
                        ...storageConfig,
                        directory: e.target.value,
                      });
                    }}
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs font-mono bg-[#0B0D11] border border-[#232A36] rounded-md text-[#EDF0F5] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseFolder}
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#181D26] hover:bg-[#232A36] border border-[#232A36] text-[#EDF0F5] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 h-[32px]"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#93C5FD]" />
                    Browse Folder
                  </button>
                  <input
                    ref={fallbackDirInputRef}
                    type="file"
                    aria-label="Choose log storage folder"
                    className="hidden"
                    webkitdirectory=""
                    onChange={handleFallbackFolderChange}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="log-storage-format"
                  className="block text-[11px] text-[#8E98A8] mb-1"
                >
                  Storage format
                </label>
                <select
                  id="log-storage-format"
                  value={storageConfig.format}
                  onChange={(e) =>
                    onUpdateStorageConfig({
                      ...storageConfig,
                      format: e.target.value as LogStorageFormat,
                    })
                  }
                  className="w-full px-3 py-1.5 text-xs bg-[#0B0D11] border border-[#232A36] rounded-md text-[#EDF0F5] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
                >
                  {STORAGE_FORMATS.map((fmt) => (
                    <option key={fmt.id} value={fmt.id}>
                      {fmt.label} — {fmt.hint}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleSaveLogs}
                className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 h-[32px]"
              >
                <Download className="w-3.5 h-3.5" />
                Save .{ext}
              </button>
            </div>

            {/* Crash-Safety Explanation */}
            <div className="pt-2.5 border-t border-[#232A36] flex flex-wrap items-start justify-between gap-3 text-[11px]">
              <div className="flex items-start gap-2 text-[#94A3B8] max-w-2xl leading-relaxed">
                <ShieldCheck className="w-3.5 h-3.5 text-[#10B981] shrink-0 mt-0.5" />
                <span>
                  <strong className="text-[#CBD5E1] font-medium">Crash protection:</strong>{' '}
                  {storageConfig.format === 'jsonl'
                    ? 'JSONL appends one self-contained object per line and fsyncs — a crash can only clip the final line, keeping all earlier logs valid and recoverable.'
                    : storageConfig.format === 'json'
                    ? 'JSON writes each snapshot to a sibling .tmp file, calls fsync, and atomically renames over the target — a crash never corrupts the previous valid JSON file.'
                    : 'Logs append sequentially with explicit flushes on shutdown so earlier lines remain intact if the process exits unexpectedly.'}
                </span>
              </div>

              <div className="text-right font-mono text-[#CBD5E1]">
                <div>{savedNotice ?? `${storageConfig.directory}\\${targetFilename}`}</div>
                {pickerNotice && (
                  <div className="text-[11px] font-sans text-[#93C5FD] mt-0.5">
                    {pickerNotice}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Log Stream Output */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-auto font-mono text-xs leading-6 bg-[#0B0D11]"
      >
        {visibleLogs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center">
            <p className="text-sm text-[#CBD5E1] font-sans">
              No log lines match the current filter
            </p>
            <p className="text-xs text-[#8E98A8] font-sans mt-1">
              Switch between All, Docker, and Local Processes or adjust your regex filter.
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {visibleLogs.map((entry) => (
                <tr
                  key={entry.id}
                  className="group border-b border-[#141923] hover:bg-[#12161D] transition-colors align-top"
                >
                  <td className="py-1 pl-4 sm:pl-6 pr-3 text-[#64748B] tabular-nums whitespace-nowrap select-none w-[108px]">
                    {formatTimestampTime(entry.timestamp)}
                  </td>
                  <td
                    className={`py-1 pr-3 font-semibold whitespace-nowrap w-[62px] ${
                      LEVEL_COLORS[entry.level]
                    }`}
                  >
                    {entry.level}
                  </td>
                  <td className="py-1 pr-3 whitespace-nowrap max-w-[200px] truncate">
                    <span
                      className={
                        entry.sourceType === 'process'
                          ? 'text-[#C4B5FD]'
                          : 'text-[#93C5FD]'
                      }
                    >
                      {entry.service}
                    </span>
                    <span className="text-[#475569]">
                      {' '}
                      · {entry.sourceType === 'process' ? 'local' : 'docker'}
                    </span>
                  </td>
                  <td className="py-1 pr-2 text-[#E2E8F0] break-words">
                    {entry.message}
                  </td>
                  <td className="py-1 pr-4 sm:pr-6 w-[36px] text-right">
                    <button
                      type="button"
                      aria-label={`Copy log line from ${entry.service}`}
                      onClick={() => handleCopy(entry)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded text-[#64748B] hover:text-[#EDF0F5] transition-opacity"
                    >
                      {copiedId === entry.id ? (
                        <Check className="w-3.5 h-3.5 text-[#10B981]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
