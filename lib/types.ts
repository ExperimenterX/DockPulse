export type ContainerState = 'running' | 'exited' | 'restarting' | 'paused';

export type LogSourceType = 'docker' | 'process';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

export interface PortMapping {
  hostPort: number;
  containerPort: number;
  protocol: 'tcp' | 'udp';
}

export interface ContainerInfo {
  id: string;
  shortId: string;
  name: string;
  image: string;
  project: string; // com.docker.compose.project or 'standalone'
  service: string; // com.docker.compose.service or container name
  state: ContainerState;
  statusText: string;
  uptimeSeconds: number;
  cpuPercent: number;
  memoryMB: number;
  memoryLimitMB: number;
  networks: string[];
  ports: PortMapping[];
  env: Record<string, string>;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  runtime: 'python' | 'node' | 'go' | 'java' | 'uvicorn' | 'next';
  command: string;
  cpuPercent: number;
  memoryMB: number;
  ports: number[];
  wrapped: boolean;
  label?: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  sourceType: LogSourceType;
  project: string;
  service: string;
  level: LogLevel;
  message: string;
}

export interface TopologyNodeData {
  [key: string]: unknown;
  id: string;
  label: string;
  kind: 'docker' | 'process' | 'cluster';
  project: string;
  service: string;
  state: string;
  subtitle: string;
  cpuPercent?: number;
  memoryMB?: number;
  ports?: string[];
  image?: string;
  pid?: number;
  env?: Record<string, string>;
  networks?: string[];
}

export interface TopologyEdgeData {
  id: string;
  source: string;
  target: string;
  label: string;
  kind: 'env' | 'network';
  envKey?: string;
}

export interface TopologyGraph {
  nodes: Array<{
    id: string;
    type: 'serviceNode' | 'groupNode';
    position: { x: number; y: number };
    parentId?: string;
    extent?: 'parent';
    width?: number;
    height?: number;
    data: TopologyNodeData;
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    label: string;
    kind: 'env' | 'network';
    envKey?: string;
  }>;
}

export type BrowserKind = 'chrome' | 'edge' | 'brave' | 'firefox';

export interface BrowserEndpoint {
  id: string;
  browser: BrowserKind;
  profile: string;
  port: number;
  protocol: 'cdp' | 'bidi';
  connected: boolean;
}

export interface BrowserTab {
  id: string;
  browser: BrowserKind;
  profile: string;
  port: number;
  title: string;
  url: string;
  type: 'page' | 'background_page';
  memoryMB: number;
  pid: number;
  canClose: boolean;
  active?: boolean;
  lastGcReclaimedMB?: number;
}

export interface ParkedTab {
  id: string;
  browser: BrowserKind;
  profile: string;
  port: number;
  title: string;
  url: string;
  savedMemoryMB: number;
  parkedAt: string;
}

export type ChromeTab = BrowserTab;

export type LogSourceFilter = 'all' | 'docker' | 'process';

export type LogStorageFormat = 'json' | 'jsonl' | 'text' | 'csv';

export interface LogStorageConfig {
  enabled: boolean;
  directory: string;
  autoCreate: boolean;
  format: LogStorageFormat;
}

export interface LogFilterOptions {
  sourceType?: LogSourceFilter;
  project: string;
  service: string;
  levels: LogLevel[];
  regex: string;
}

export type ActiveTab =
  | 'services'
  | 'logs'
  | 'chrome'
  | 'topology'
  | 'tui';
