export interface PortMapping {
  hostPort: number;
  containerPort: number;
  protocol: string;
}

export interface ContainerInfo {
  id: string;
  shortId: string;
  name: string;
  image: string;
  project: string;
  service: string;
  state: string;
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
  runtime: string;
  command: string;
  cpuPercent: number;
  memoryMB: number;
  ports: number[];
}

export interface LogEntry {
  timestamp: string;
  sourceType: 'docker' | 'process';
  project: string;
  service: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  message: string;
}

export interface ChromeTab {
  id: string;
  browser: 'chrome' | 'edge' | 'brave' | 'firefox';
  profile: string;
  port: number;
  title: string;
  url: string;
  type: string;
  memoryMB: number;
  pid: number;
  canClose: boolean;
}

export interface ParkedTab {
  id: string;
  browser: 'chrome' | 'edge' | 'brave' | 'firefox';
  profile: string;
  port: number;
  title: string;
  url: string;
  savedMemoryMB: number;
  parkedAt: string;
}
