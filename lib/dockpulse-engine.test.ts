import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RingBuffer,
  buildFocusedTopologyGraph,
  buildTopologyGraph,
  compileSafeRegex,
  detectLogLevel,
  filterLogs,
  inferEnvDependencies,
  normalizeLogEntry,
  recoverJsonlLogs,
  serializeLogs,
} from './dockpulse-engine';
import { INITIAL_CONTAINERS, INITIAL_LOGS, INITIAL_PROCESSES } from './seed-data';

test('RingBuffer evicts oldest items when capacity is reached', () => {
  const rb = new RingBuffer<number>(3);
  rb.push(1);
  rb.push(2);
  rb.push(3);
  assert.equal(rb.size, 3);
  assert.deepEqual(rb.toArray(), [1, 2, 3]);

  rb.push(4);
  rb.push(5);
  assert.equal(rb.size, 3);
  assert.deepEqual(rb.toArray(), [3, 4, 5]);

  rb.clear();
  assert.equal(rb.size, 0);
  assert.deepEqual(rb.toArray(), []);
});

test('detectLogLevel parses JSON and unstructured lines accurately', () => {
  assert.equal(detectLogLevel('{"level":"error","msg":"boom"}'), 'ERROR');
  assert.equal(detectLogLevel('{"severity":"warning","msg":"slow"}'), 'WARN');
  assert.equal(detectLogLevel('FATAL: cannot bind port 8080'), 'ERROR');
  assert.equal(detectLogLevel('Retrying connection to broker...'), 'WARN');
  assert.equal(detectLogLevel('DEBUG trace_id=abc123'), 'DEBUG');
  assert.equal(detectLogLevel('Server listening on :8080'), 'INFO');
});

test('compileSafeRegex handles valid and invalid patterns without throwing', () => {
  const ok = compileSafeRegex('kafka|timeout');
  assert.equal(ok.error, null);
  assert.ok(ok.regex?.test('Kafka broker timeout'));

  const bad = compileSafeRegex('[unclosed');
  assert.equal(bad.regex, null);
  assert.ok(bad.error && bad.error.length > 0);
});

test('filterLogs filters by sourceType, project, service, severity, and regex', () => {
  const res = filterLogs(INITIAL_LOGS, {
    sourceType: 'docker',
    project: 'orchhub',
    service: 'all',
    levels: ['ERROR'],
    regex: 'mailpit',
  });
  assert.equal(res.regexError, null);
  assert.equal(res.entries.length, 1);
  assert.equal(res.entries[0].service, 'email-orchestration');

  const procOnly = filterLogs(INITIAL_LOGS, {
    sourceType: 'process',
    project: 'all',
    service: 'all',
    levels: ['INFO', 'WARN', 'ERROR', 'DEBUG'],
    regex: '',
  });
  assert.ok(procOnly.entries.length >= 3);
  assert.ok(procOnly.entries.every((e) => e.sourceType === 'process'));

  const invalid = filterLogs(INITIAL_LOGS, {
    project: 'all',
    service: 'all',
    levels: ['INFO', 'WARN', 'ERROR', 'DEBUG'],
    regex: '[invalid',
  });
  assert.ok(invalid.regexError !== null);
  assert.equal(invalid.entries.length, INITIAL_LOGS.length);
});

test('inferEnvDependencies discovers service edges from URLs and hostnames', () => {
  const edges = inferEnvDependencies(INITIAL_CONTAINERS);
  const labels = edges.map((e) => `${e.envKey}:${e.label}`);
  assert.ok(labels.some((l) => l.includes('KAFKA_BROKERS:tcp:9092')));
  assert.ok(labels.some((l) => l.includes('DATABASE_URL:postgres:5432')));
  assert.ok(labels.some((l) => l.includes('EMAIL_SERVICE_URL:http:8082')));
  assert.ok(labels.some((l) => l.includes('REDIS_HOST')));
});

test('buildTopologyGraph groups Compose projects and attaches bare-metal processes', () => {
  const graph = buildTopologyGraph(INITIAL_CONTAINERS, INITIAL_PROCESSES, true);
  assert.ok(graph.nodes.some((n) => n.id === 'cluster:orchhub' && n.type === 'groupNode'));
  assert.ok(
    graph.nodes.some(
      (n) => n.id === 'docker:b22c7e1a5f44' && n.parentId === 'cluster:orchhub'
    )
  );
  assert.ok(graph.nodes.some((n) => n.id === 'proc:18420' && n.data.kind === 'process'));
  assert.ok(graph.edges.length >= 4);

  const offlineGraph = buildTopologyGraph(INITIAL_CONTAINERS, INITIAL_PROCESSES, false);
  assert.ok(!offlineGraph.nodes.some((n) => n.data.kind === 'docker'));
  assert.equal(offlineGraph.nodes.length, INITIAL_PROCESSES.length);
});

test('buildFocusedTopologyGraph shows only selected node and direct neighbors', () => {
  const empty = buildFocusedTopologyGraph(INITIAL_CONTAINERS, INITIAL_PROCESSES, null);
  assert.equal(empty.nodes.length, 0);
  assert.equal(empty.edges.length, 0);

  const focused = buildFocusedTopologyGraph(
    INITIAL_CONTAINERS,
    INITIAL_PROCESSES,
    'docker:b22c7e1a5f44',
    false,
    true
  );
  assert.ok(focused.nodes.some((n) => n.id === 'docker:b22c7e1a5f44'));
  assert.ok(focused.nodes.some((n) => n.id === 'docker:a91f4d2e8b01')); // frontend -> ai-gateway
  assert.ok(focused.nodes.some((n) => n.id === 'docker:c88a12b9d012')); // ai-gateway -> kafka
  assert.ok(
    focused.edges.every(
      (e) =>
        e.source === 'docker:b22c7e1a5f44' || e.target === 'docker:b22c7e1a5f44'
    )
  );
  assert.ok(focused.nodes.every((n) => n.type !== 'groupNode'));
});

test('serializeLogs formats JSON, JSONL, text, and escaped CSV correctly', () => {
  const sample = [
    normalizeLogEntry({
      id: 't-1',
      timestamp: '2026-12-28T10:00:00.000Z',
      sourceType: 'process',
      project: 'local-host',
      service: 'local-api',
      level: 'INFO',
      message: 'ready, "ok"',
    }),
  ];

  const jsonParsed = JSON.parse(serializeLogs(sample, 'json')) as Array<{ id: string }>;
  assert.equal(jsonParsed[0].id, 't-1');

  const jsonlLines = serializeLogs(sample, 'jsonl').trim().split('\n');
  assert.equal(jsonlLines.length, 1);
  assert.equal(JSON.parse(jsonlLines[0]).service, 'local-api');

  const text = serializeLogs(sample, 'text');
  assert.ok(text.includes('[INFO ] [process:local-host/local-api] ready, "ok"'));

  const csv = serializeLogs(sample, 'csv');
  assert.ok(csv.startsWith('timestamp,sourceType,project,service,level,message\n'));
  assert.ok(csv.includes('"ready, ""ok"""'));
});

test('recoverJsonlLogs keeps valid lines and skips truncated crash tail', () => {
  const validLine = JSON.stringify(
    normalizeLogEntry({
      id: 'ok-1',
      timestamp: '2026-12-28T10:00:00.000Z',
      sourceType: 'docker',
      project: 'orchhub',
      service: 'kafka',
      level: 'INFO',
      message: 'broker ready',
    })
  );
  const corruptTail = '{"id":"cut-off","timestamp":"2026-12-28T10:00:01';
  const result = recoverJsonlLogs(`${validLine}\n${corruptTail}\n`);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].id, 'ok-1');
  assert.equal(result.droppedLines, 1);
});

test('normalizeLogEntry produces structured JSON schema', () => {
  const entry = normalizeLogEntry({
    sourceType: 'process',
    project: 'local-host',
    service: 'api',
    message: 'WARN slow query 820ms\n',
  });
  assert.equal(entry.level, 'WARN');
  assert.equal(entry.message, 'WARN slow query 820ms');
  assert.ok(entry.id.startsWith('log-'));
});
