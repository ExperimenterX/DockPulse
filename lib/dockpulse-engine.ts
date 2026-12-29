import type {
  ContainerInfo,
  LogEntry,
  LogFilterOptions,
  LogLevel,
  LogSourceType,
  LogStorageFormat,
  ProcessInfo,
  TopologyEdgeData,
  TopologyGraph,
} from './types';

/**
 * Fixed-capacity ring buffer preserving insertion order without unbounded growth.
 * Mirrors internal/logs/hub.go per-service ring buffer behavior.
 */
export class RingBuffer<T> {
  private readonly capacity: number;
  private readonly buffer: Array<T | undefined>;
  private head = 0;
  private count = 0;

  constructor(capacity = 1000) {
    if (capacity <= 0) {
      throw new Error('RingBuffer capacity must be greater than zero');
    }
    this.capacity = capacity;
    this.buffer = new Array<T | undefined>(capacity);
  }

  push(item: T): void {
    const idx = (this.head + this.count) % this.capacity;
    this.buffer[idx] = item;
    if (this.count < this.capacity) {
      this.count += 1;
    } else {
      this.head = (this.head + 1) % this.capacity;
    }
  }

  toArray(): T[] {
    const result: T[] = [];
    for (let i = 0; i < this.count; i += 1) {
      const value = this.buffer[(this.head + i) % this.capacity];
      if (value !== undefined) {
        result.push(value);
      }
    }
    return result;
  }

  get size(): number {
    return this.count;
  }

  get maxCapacity(): number {
    return this.capacity;
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.head = 0;
    this.count = 0;
  }
}

/**
 * Detects normalized severity level from raw stdout/stderr lines.
 * Mirrors internal/logs/parser.go.
 */
export function detectLogLevel(line: string, fallback: LogLevel = 'INFO'): LogLevel {
  const trimmed = line.trim();
  if (!trimmed) return fallback;

  // Attempt JSON log level extraction first
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { level?: string; severity?: string };
      const raw = (parsed.level ?? parsed.severity ?? '').toUpperCase();
      if (raw === 'ERROR' || raw === 'ERR' || raw === 'FATAL' || raw === 'PANIC') return 'ERROR';
      if (raw === 'WARN' || raw === 'WARNING') return 'WARN';
      if (raw === 'DEBUG' || raw === 'TRACE') return 'DEBUG';
      if (raw === 'INFO') return 'INFO';
    } catch {
      // Fall through to pattern matching
    }
  }

  const upper = trimmed.toUpperCase();
  if (/\b(FATAL|PANIC|ERROR|ERR|EXCEPTION|TRACEBACK)\b/.test(upper)) return 'ERROR';
  if (/\b(WARN|WARNING|DEPRECATED|RETRYING|TIMEOUT)\b/.test(upper)) return 'WARN';
  if (/\b(DEBUG|TRACE)\b/.test(upper)) return 'DEBUG';
  if (/\b(INFO|STARTED|LISTENING|READY|CONNECTED|HTTP\/1\.\d"\s+20\d)\b/.test(upper)) return 'INFO';
  return fallback;
}

let entrySequence = 0;

export function normalizeLogEntry(input: {
  sourceType: LogSourceType;
  project: string;
  service: string;
  message: string;
  timestamp?: string;
  level?: LogLevel;
  id?: string;
}): LogEntry {
  entrySequence += 1;
  return {
    id: input.id ?? `log-${Date.now()}-${entrySequence}`,
    timestamp: input.timestamp ?? new Date().toISOString(),
    sourceType: input.sourceType,
    project: input.project || 'standalone',
    service: input.service,
    level: input.level ?? detectLogLevel(input.message),
    message: input.message.trimEnd(),
  };
}

export function compileSafeRegex(
  pattern: string
): { regex: RegExp | null; error: string | null } {
  const trimmed = pattern.trim();
  if (!trimmed) return { regex: null, error: null };
  try {
    return { regex: new RegExp(trimmed, 'i'), error: null };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : 'Invalid regular expression',
    };
  }
}

export function filterLogs(
  logs: LogEntry[],
  options: LogFilterOptions
): { entries: LogEntry[]; regexError: string | null } {
  const { regex, error } = compileSafeRegex(options.regex);
  if (error) {
    return { entries: logs, regexError: error };
  }

  const allowedLevels = new Set(options.levels);
  const sourceFilter = options.sourceType ?? 'all';
  const filtered = logs.filter((entry) => {
    if (sourceFilter !== 'all' && entry.sourceType !== sourceFilter) return false;
    if (options.project !== 'all' && entry.project !== options.project) return false;
    if (options.service !== 'all' && entry.service !== options.service) return false;
    if (allowedLevels.size > 0 && !allowedLevels.has(entry.level)) return false;
    if (regex) {
      const haystack = `${entry.sourceType} ${entry.project} ${entry.service} ${entry.level} ${entry.message}`;
      if (!regex.test(haystack)) return false;
    }
    return true;
  });

  return { entries: filtered, regexError: null };
}

/**
 * Inspects container env vars for hostnames/URLs matching other known container
 * names or Compose service names (e.g. KAFKA_BROKERS=kafka:9092).
 */
export function inferEnvDependencies(
  containers: ContainerInfo[]
): TopologyEdgeData[] {
  const edges: TopologyEdgeData[] = [];
  const seen = new Set<string>();

  const targetsByName = new Map<string, ContainerInfo>();
  for (const c of containers) {
    targetsByName.set(c.service.toLowerCase(), c);
    targetsByName.set(c.name.toLowerCase(), c);
  }

  const hostPortPattern = /(?:[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]+@)?)?([a-zA-Z0-9_-]+):(\d{2,5})/g;

  for (const source of containers) {
    for (const [envKey, envValue] of Object.entries(source.env)) {
      if (!envValue) continue;

      let matched = false;
      hostPortPattern.lastIndex = 0;
      let match: RegExpExecArray | null = hostPortPattern.exec(envValue);

      while (match !== null) {
        const candidateHost = match[1].toLowerCase();
        const port = match[2];
        const target = targetsByName.get(candidateHost);

        if (target && target.id !== source.id) {
          const edgeKey = `${source.id}->${target.id}:${port}`;
          if (!seen.has(edgeKey)) {
            seen.add(edgeKey);
            const protocolMatch = envValue.match(/^([a-z][a-z0-9+.-]*):\/\//i);
            const label = protocolMatch
              ? `${protocolMatch[1].toLowerCase()}:${port}`
              : `tcp:${port}`;
            edges.push({
              id: `env-${source.shortId}-${target.shortId}-${port}`,
              source: `docker:${source.id}`,
              target: `docker:${target.id}`,
              label,
              kind: 'env',
              envKey,
            });
          }
          matched = true;
        }

        match = hostPortPattern.exec(envValue);
      }

      if (!matched) {
        // Fallback: exact hostname token match inside env var (e.g. REDIS_HOST=redis-cache)
        const lowerVal = envValue.toLowerCase().trim();
        const target = targetsByName.get(lowerVal);
        if (target && target.id !== source.id) {
          const edgeKey = `${source.id}->${target.id}:${envKey}`;
          if (!seen.has(edgeKey)) {
            seen.add(edgeKey);
            edges.push({
              id: `env-${source.shortId}-${target.shortId}-${envKey}`,
              source: `docker:${source.id}`,
              target: `docker:${target.id}`,
              label: envKey.toLowerCase().replace(/_host$/, ''),
              kind: 'env',
              envKey,
            });
          }
        }
      }
    }
  }

  return edges;
}

/**
 * Builds a deterministic, layered topology graph grouping Docker Compose
 * stacks inside visual cluster bounds and attaching bare-metal local processes.
 */
export function buildTopologyGraph(
  containers: ContainerInfo[],
  processes: ProcessInfo[],
  dockerOnline = true
): TopologyGraph {
  const nodes: TopologyGraph['nodes'] = [];
  const edges: TopologyGraph['edges'] = [];

  if (dockerOnline) {
    const composeGroups = new Map<string, ContainerInfo[]>();
    const standaloneContainers: ContainerInfo[] = [];

    for (const c of containers) {
      if (c.project && c.project !== 'standalone') {
        const list = composeGroups.get(c.project) ?? [];
        list.push(c);
        composeGroups.set(c.project, list);
      } else {
        standaloneContainers.push(c);
      }
    }

    // Place Compose project clusters with clean left-to-right layered coordinates
    const ORDHUB_SLOTS: Record<string, { col: number; row: number }> = {
      frontend: { col: 0, row: 0 },
      'ai-gateway': { col: 1, row: 0 },
      'email-orchestration': { col: 1, row: 1 },
      kafka: { col: 2, row: 0 },
      postgres: { col: 2, row: 1 },
    };

    let clusterX = 36;
    for (const [project, members] of composeGroups.entries()) {
      const cardW = 228;
      const cardH = 88;
      const gapX = 104;
      const gapY = 86;
      const padX = 32;
      const padTop = 56;
      const padBottom = 36;

      const slotMap = new Map<string, { col: number; row: number }>();
      let maxCol = 0;
      let maxRow = 0;

      if (project === 'orchhub') {
        members.forEach((c, index) => {
          const slot = ORDHUB_SLOTS[c.service] ?? {
            col: index % 3,
            row: Math.floor(index / 3),
          };
          slotMap.set(c.id, slot);
          maxCol = Math.max(maxCol, slot.col);
          maxRow = Math.max(maxRow, slot.row);
        });
      } else {
        const cols = Math.min(3, Math.max(2, Math.ceil(Math.sqrt(members.length))));
        members.forEach((c, index) => {
          const slot = { col: index % cols, row: Math.floor(index / cols) };
          slotMap.set(c.id, slot);
          maxCol = Math.max(maxCol, slot.col);
          maxRow = Math.max(maxRow, slot.row);
        });
      }

      const cols = maxCol + 1;
      const rows = maxRow + 1;
      const clusterW = padX * 2 + cols * cardW + (cols - 1) * gapX;
      const clusterH = padTop + padBottom + rows * cardH + (rows - 1) * gapY;

      nodes.push({
        id: `cluster:${project}`,
        type: 'groupNode',
        position: { x: clusterX, y: 32 },
        width: clusterW,
        height: clusterH,
        data: {
          id: `cluster:${project}`,
          label: project,
          kind: 'cluster',
          project,
          service: project,
          state: 'group',
          subtitle: `${members.length} services`,
        },
      });

      members.forEach((c) => {
        const slot = slotMap.get(c.id) ?? { col: 0, row: 0 };
        nodes.push({
          id: `docker:${c.id}`,
          type: 'serviceNode',
          parentId: `cluster:${project}`,
          extent: 'parent',
          position: {
            x: padX + slot.col * (cardW + gapX),
            y: padTop + slot.row * (cardH + gapY),
          },
          data: {
            id: `docker:${c.id}`,
            label: c.service,
            kind: 'docker',
            project: c.project,
            service: c.service,
            state: c.state,
            subtitle: c.image.split(':')[0],
            cpuPercent: c.cpuPercent,
            memoryMB: c.memoryMB,
            ports: c.ports.map((p) => `${p.hostPort}:${p.containerPort}`),
            image: c.image,
            env: c.env,
            networks: c.networks,
          },
        });
      });

      clusterX += clusterW + 88;
    }

    // Standalone containers column
    let standaloneY = 88;
    for (const c of standaloneContainers) {
      nodes.push({
        id: `docker:${c.id}`,
        type: 'serviceNode',
        position: { x: clusterX, y: standaloneY },
        data: {
          id: `docker:${c.id}`,
          label: c.name,
          kind: 'docker',
          project: 'standalone',
          service: c.name,
          state: c.state,
          subtitle: c.image.split(':')[0],
          cpuPercent: c.cpuPercent,
          memoryMB: c.memoryMB,
          ports: c.ports.map((p) => `${p.hostPort}:${p.containerPort}`),
          image: c.image,
          env: c.env,
          networks: c.networks,
        },
      });
      standaloneY += 126;
    }

    // High-signal env-var edges
    const envEdges = inferEnvDependencies(containers);
    const connectedPairs = new Set<string>();
    for (const edge of envEdges) {
      edges.push(edge);
      connectedPairs.add(`${edge.source}|${edge.target}`);
      connectedPairs.add(`${edge.target}|${edge.source}`);
    }

    // Fallback Docker bridge network links only for containers sharing a non-default network without env edge
    for (let i = 0; i < containers.length; i += 1) {
      for (let j = i + 1; j < containers.length; j += 1) {
        const a = containers[i];
        const b = containers[j];
        const pairKey = `docker:${a.id}|docker:${b.id}`;
        if (connectedPairs.has(pairKey)) continue;
        const shared = a.networks.find(
          (n) => n !== 'bridge' && b.networks.includes(n)
        );
        if (shared && a.project === b.project && a.project !== 'standalone') {
          edges.push({
            id: `net-${a.shortId}-${b.shortId}`,
            source: `docker:${a.id}`,
            target: `docker:${b.id}`,
            label: shared,
            kind: 'network',
          });
        }
      }
    }
  }

  // Bare-metal host processes arranged cleanly below
  let procX = 36;
  const procY = dockerOnline ? 430 : 60;
  for (const proc of processes) {
    nodes.push({
      id: `proc:${proc.pid}`,
      type: 'serviceNode',
      position: { x: procX, y: procY },
      data: {
        id: `proc:${proc.pid}`,
        label: proc.label ?? proc.name,
        kind: 'process',
        project: 'local-host',
        service: proc.label ?? proc.name,
        state: 'running',
        subtitle: `${proc.runtime} · pid ${proc.pid}`,
        cpuPercent: proc.cpuPercent,
        memoryMB: proc.memoryMB,
        ports: proc.ports.map((p) => `localhost:${p}`),
        pid: proc.pid,
      },
    });
    procX += 264;
  }

  return { nodes, edges };
}

export function formatUptime(seconds: number): string {
  if (seconds <= 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatTimestampTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().slice(11, 23);
}

/**
 * Builds an on-demand focused topology centered around a single selected
 * container or bare-metal process, showing only direct upstream/downstream peers.
 */
export function buildFocusedTopologyGraph(
  containers: ContainerInfo[],
  processes: ProcessInfo[],
  focusNodeId: string | null,
  includeBridgeLinks = false,
  dockerOnline = true
): TopologyGraph {
  if (!focusNodeId) {
    return { nodes: [], edges: [] };
  }

  const full = buildTopologyGraph(containers, processes, dockerOnline);
  const focusNode = full.nodes.find(
    (n) => n.id === focusNodeId && n.type === 'serviceNode'
  );
  if (!focusNode) {
    return { nodes: [], edges: [] };
  }

  const relevantEdges = full.edges.filter((edge) => {
    if (!includeBridgeLinks && edge.kind === 'network') return false;
    return edge.source === focusNodeId || edge.target === focusNodeId;
  });

  const upstreamIds = Array.from(
    new Set(
      relevantEdges.filter((e) => e.target === focusNodeId).map((e) => e.source)
    )
  );
  const downstreamIds = Array.from(
    new Set(
      relevantEdges
        .filter((e) => e.source === focusNodeId && !upstreamIds.includes(e.target))
        .map((e) => e.target)
    )
  );

  const byId = new Map(full.nodes.map((n) => [n.id, n]));
  const layoutNodes: TopologyGraph['nodes'] = [];

  const placeColumn = (ids: string[], x: number) => {
    const gapY = 128;
    const totalH = (ids.length - 1) * gapY;
    const startY = Math.max(48, 200 - totalH / 2);
    ids.forEach((id, idx) => {
      const node = byId.get(id);
      if (!node) return;
      layoutNodes.push({
        ...node,
        parentId: undefined,
        extent: undefined,
        position: { x, y: startY + idx * gapY },
      });
    });
  };

  const centerX = upstreamIds.length > 0 ? 380 : 120;
  if (upstreamIds.length > 0) placeColumn(upstreamIds, 40);
  layoutNodes.push({
    ...focusNode,
    parentId: undefined,
    extent: undefined,
    position: { x: centerX, y: 200 },
  });
  if (downstreamIds.length > 0) placeColumn(downstreamIds, centerX + 340);

  return { nodes: layoutNodes, edges: relevantEdges };
}

export const DEFAULT_WINDOWS_LOG_DIR = '%TEMP%\\go\\logs';

export function getLogFileExtension(format: LogStorageFormat): string {
  switch (format) {
    case 'jsonl':
      return 'jsonl';
    case 'text':
      return 'log';
    case 'csv':
      return 'csv';
    case 'json':
    default:
      return 'json';
  }
}

export function getLogMimeType(format: LogStorageFormat): string {
  switch (format) {
    case 'jsonl':
      return 'application/x-ndjson;charset=utf-8';
    case 'text':
      return 'text/plain;charset=utf-8';
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'json':
    default:
      return 'application/json;charset=utf-8';
  }
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializeLogs(entries: LogEntry[], format: LogStorageFormat): string {
  switch (format) {
    case 'jsonl':
      return entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : '');
    case 'text':
      return entries
        .map(
          (e) =>
            `${e.timestamp} [${e.level.padEnd(5)}] [${e.sourceType}:${e.project}/${e.service}] ${e.message}`
        )
        .join('\n') + (entries.length ? '\n' : '');
    case 'csv': {
      const header = 'timestamp,sourceType,project,service,level,message';
      const rows = entries.map((e) =>
        [e.timestamp, e.sourceType, e.project, e.service, e.level, e.message]
          .map(escapeCsvCell)
          .join(',')
      );
      return [header, ...rows].join('\n') + '\n';
    }
    case 'json':
    default:
      return JSON.stringify(entries, null, 2);
  }
}

/**
 * Parses append-only JSONL content safely after an unexpected crash:
 * skips any incomplete/corrupt trailing line while keeping every valid entry.
 */
export function recoverJsonlLogs(raw: string): {
  entries: LogEntry[];
  droppedLines: number;
} {
  const lines = raw.split(/\r?\n/);
  const entries: LogEntry[] = [];
  let droppedLines = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as LogEntry;
      if (parsed && typeof parsed.message === 'string' && typeof parsed.service === 'string') {
        entries.push(parsed);
      } else {
        droppedLines += 1;
      }
    } catch {
      droppedLines += 1;
    }
  }

  return { entries, droppedLines };
}
