'use client';

import React, { useMemo, useState, useCallback, useEffect } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  type NodeProps,
  type Node,
  type Edge,
  useNodesState,
  useEdgesState,
} from '@xyflow/react';
import {
  Box,
  Cpu,
  RotateCw,
  ScrollText,
  X,
  AlertTriangle,
  Network,
  Layers,
} from 'lucide-react';
import {
  buildFocusedTopologyGraph,
  buildTopologyGraph,
} from '@/lib/dockpulse-engine';
import type { ContainerInfo, ProcessInfo, TopologyNodeData } from '@/lib/types';

interface TopologyViewProps {
  containers: ContainerInfo[];
  processes: ProcessInfo[];
  dockerOnline: boolean;
  focusTargetId: string | null;
  onSelectFocusTarget: (nodeId: string | null) => void;
  onToggleDocker: () => void;
  onRestartContainer: (id: string) => void;
  onInspectLogs: (project: string, service: string) => void;
}

function GroupNode({ data }: NodeProps<Node<TopologyNodeData>>) {
  return (
    <div className="w-full h-full rounded-xl border border-dashed border-[#334155] bg-[#12161D]/45 pointer-events-none select-none">
      <div className="px-4 py-2.5 border-b border-[#232A36]/70 flex items-center justify-between text-xs">
        <span className="font-semibold text-[#CBD5E1] tracking-tight">
          Compose Stack · {data.label}
        </span>
        <span className="text-[#8E98A8] font-mono tabular-nums">
          {data.subtitle}
        </span>
      </div>
    </div>
  );
}

function ServiceNode({ data, selected }: NodeProps<Node<TopologyNodeData>>) {
  const isRunning = data.state === 'running';
  const isProcess = data.kind === 'process';

  return (
    <div
      className={`w-[228px] rounded-lg border px-3.5 py-2.5 transition-colors cursor-pointer ${
        selected
          ? 'bg-[#182030] border-[#3B82F6]'
          : 'bg-[#12161D] border-[#232A36] hover:border-[#3B475C]'
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2 !h-2 !bg-[#3B82F6] !border-[#0B0D11]"
      />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[#EDF0F5] truncate">
            {data.label}
          </div>
          <div className="text-[11px] text-[#8E98A8] truncate mt-0.5 font-mono">
            {data.subtitle}
          </div>
        </div>
        <span
          className={`text-[10px] font-mono font-medium shrink-0 ${
            isRunning ? 'text-[#10B981]' : 'text-[#EF4444]'
          }`}
        >
          {data.state}
        </span>
      </div>

      <div className="mt-2.5 pt-2 border-t border-[#232A36] flex items-center justify-between text-[11px] font-mono tabular-nums text-[#94A3B8]">
        <span>{isProcess ? 'host' : 'docker'}</span>
        <span>
          {(data.cpuPercent ?? 0).toFixed(1)}% · {(data.memoryMB ?? 0).toFixed(0)} MB
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!w-2 !h-2 !bg-[#3B82F6] !border-[#0B0D11]"
      />
    </div>
  );
}

const nodeTypes = {
  serviceNode: ServiceNode,
  groupNode: GroupNode,
};

export function TopologyView({
  containers,
  processes,
  dockerOnline,
  focusTargetId,
  onSelectFocusTarget,
  onToggleDocker,
  onRestartContainer,
  onInspectLogs,
}: TopologyViewProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showNetworkEdges, setShowNetworkEdges] = useState(false);
  const [showFullStack, setShowFullStack] = useState(false);
  const [layoutVersion, setLayoutVersion] = useState(0);

  const selectableItems = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      subtitle: string;
      kind: 'docker' | 'process';
      state: string;
      project: string;
    }> = [];

    if (dockerOnline) {
      for (const c of containers) {
        items.push({
          id: `docker:${c.id}`,
          label: c.service,
          subtitle: c.image,
          kind: 'docker',
          state: c.state,
          project: c.project,
        });
      }
    }

    for (const p of processes) {
      items.push({
        id: `proc:${p.pid}`,
        label: p.label ?? p.name,
        subtitle: `${p.runtime} · pid ${p.pid}`,
        kind: 'process',
        state: 'running',
        project: 'local-host',
      });
    }
    return items;
  }, [containers, processes, dockerOnline]);

  const activeFocusId = showFullStack ? null : focusTargetId;

  const built = useMemo(() => {
    if (showFullStack) {
      return buildTopologyGraph(containers, processes, dockerOnline);
    }
    return buildFocusedTopologyGraph(
      containers,
      processes,
      focusTargetId,
      showNetworkEdges,
      dockerOnline
    );
  }, [containers, processes, dockerOnline, showFullStack, focusTargetId, showNetworkEdges]);

  const flowNodes = useMemo<Node<TopologyNodeData>[]>(
    () =>
      built.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        parentId: n.parentId,
        extent: n.extent,
        width: n.width,
        height: n.height,
        draggable: n.type !== 'groupNode',
        selectable: n.type !== 'groupNode',
        style:
          n.type === 'groupNode'
            ? { width: n.width, height: n.height, zIndex: 0 }
            : { zIndex: 10 },
        data: n.data,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [built.nodes, layoutVersion]
  );

  const flowEdges = useMemo<Edge[]>(
    () =>
      built.edges
        .filter((e) => showNetworkEdges || e.kind === 'env')
        .map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          type: 'smoothstep',
          label: e.label,
          animated: e.kind === 'env' && dockerOnline,
          style:
            e.kind === 'env'
              ? { stroke: '#3B82F6', strokeWidth: 1.75 }
              : { stroke: '#475569', strokeWidth: 1.25, strokeDasharray: '4 4' },
          labelStyle: {
            fill: '#E2E8F0',
            fontSize: 10,
            fontFamily: 'var(--font-jetbrains-mono)',
          },
          labelBgStyle: { fill: '#0E1117', stroke: '#232A36' },
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 4,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: e.kind === 'env' ? '#3B82F6' : '#475569',
            width: 14,
            height: 14,
          },
        })),
    [built.edges, showNetworkEdges, dockerOnline]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<TopologyNodeData>>(flowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(flowEdges);

  useEffect(() => {
    setNodes(flowNodes);
  }, [flowNodes, setNodes]);

  useEffect(() => {
    setEdges(flowEdges);
  }, [flowEdges, setEdges]);

  const effectiveSelectedId = selectedNodeId ?? activeFocusId;

  const selectedNode = useMemo(
    () =>
      built.nodes.find((n) => n.id === effectiveSelectedId && n.type !== 'groupNode') ??
      null,
    [built.nodes, effectiveSelectedId]
  );

  const selectedContainer = useMemo(() => {
    if (!selectedNode || selectedNode.data.kind !== 'docker') return null;
    const rawId = selectedNode.id.replace(/^docker:/, '');
    return containers.find((c) => c.id === rawId) ?? null;
  }, [selectedNode, containers]);

  const selectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return built.edges.filter(
      (e) => e.source === selectedNode.id || e.target === selectedNode.id
    );
  }, [built.edges, selectedNode]);

  const handleNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    if (node.type === 'groupNode') return;
    setSelectedNodeId(node.id);
  }, []);

  const hasActiveGraph = showFullStack || Boolean(focusTargetId);

  return (
    <div className="flex flex-col h-full min-h-[calc(100vh-3.5rem)]">
      {!dockerOnline && (
        <div className="mx-4 mt-4 sm:mx-6 px-4 py-3 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-[#FDE68A]">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#F59E0B]" />
            <span>
              Docker daemon unreachable on{' '}
              <code className="font-mono text-xs">npipe:////./pipe/docker_engine</code>.
              Only bare-metal host processes are available to inspect.
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleDocker}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#181D26] hover:bg-[#232A36] border border-[#334155] text-[#EDF0F5] transition-colors whitespace-nowrap shrink-0"
          >
            Reconnect Docker
          </button>
        </div>
      )}

      {/* Selection & Control Toolbar */}
      <div className="px-4 sm:px-6 py-3 border-b border-[#232A36] flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <label htmlFor="topology-target" className="text-[#8E98A8] shrink-0">
            Target service:
          </label>
          <select
            id="topology-target"
            value={showFullStack ? '__all__' : focusTargetId ?? ''}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedNodeId(null);
              if (val === '__all__') {
                setShowFullStack(true);
              } else if (val === '') {
                setShowFullStack(false);
                onSelectFocusTarget(null);
              } else {
                setShowFullStack(false);
                onSelectFocusTarget(val);
              }
            }}
            className="px-3 py-1.5 text-xs font-mono bg-[#12161D] border border-[#232A36] rounded-md text-[#EDF0F5] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#3B82F6]"
          >
            <option value="">Choose a container or process...</option>
            {selectableItems.map((item) => (
              <option key={item.id} value={item.id}>
                [{item.kind === 'docker' ? item.project : 'host'}] {item.label}
              </option>
            ))}
            <option value="__all__">Full stack view (all services)</option>
          </select>

          {hasActiveGraph && (
            <button
              type="button"
              onClick={() => {
                setShowFullStack(false);
                setSelectedNodeId(null);
                onSelectFocusTarget(null);
              }}
              className="px-2.5 py-1.5 rounded-md text-[#94A3B8] hover:text-[#EDF0F5] hover:bg-[#181D26] transition-colors whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>

        {hasActiveGraph && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNetworkEdges((v) => !v)}
              className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                showNetworkEdges
                  ? 'bg-[#182030] border-[#3B82F6]/60 text-[#93C5FD]'
                  : 'bg-[#12161D] border-[#232A36] text-[#8E98A8] hover:text-[#EDF0F5]'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Bridge links
            </button>
            <button
              type="button"
              onClick={() => setShowFullStack((v) => !v)}
              className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                showFullStack
                  ? 'bg-[#182030] border-[#3B82F6]/60 text-[#93C5FD]'
                  : 'bg-[#12161D] border-[#232A36] text-[#8E98A8] hover:text-[#EDF0F5]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              {showFullStack ? 'Focus selected' : 'Show full stack'}
            </button>
            <button
              type="button"
              onClick={() => setLayoutVersion((v) => v + 1)}
              className="px-3 py-1.5 rounded-md border border-[#232A36] bg-[#12161D] hover:bg-[#181D26] text-[#EDF0F5] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              Reset layout
            </button>
          </div>
        )}
      </div>

      {/* Empty On-Demand Picker State */}
      {!hasActiveGraph ? (
        <div className="flex-1 p-6 sm:p-10 max-w-4xl mx-auto w-full flex flex-col justify-center">
          <div className="space-y-2 mb-6">
            <h2 className="text-lg font-semibold text-[#EDF0F5]">
              Choose a container or process to build its topology
            </h2>
            <p className="text-sm text-[#8E98A8] max-w-2xl leading-relaxed">
              Instead of displaying every service at once, DockPulse builds a focused dependency graph around the single container or local process you select — showing only its direct upstream callers and downstream connections.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {selectableItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setShowFullStack(false);
                  setSelectedNodeId(null);
                  onSelectFocusTarget(item.id);
                }}
                className="text-left p-4 rounded-lg border border-[#232A36] bg-[#12161D] hover:border-[#3B82F6]/70 hover:bg-[#161C26] transition-colors flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold font-mono text-[#EDF0F5] truncate">
                    {item.label}
                  </span>
                  <span
                    className={`text-[10px] font-mono shrink-0 ${
                      item.state === 'running' ? 'text-[#10B981]' : 'text-[#EF4444]'
                    }`}
                  >
                    {item.state}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-[#8E98A8] truncate">
                  {item.subtitle}
                </div>
                <div className="text-[11px] text-[#64748B] mt-1">
                  {item.kind === 'docker' ? `Docker · ${item.project}` : 'Local process'}
                </div>
              </button>
            ))}
          </div>

          <div className="mt-6 pt-5 border-t border-[#232A36] flex items-center justify-between gap-4 text-xs text-[#8E98A8]">
            <span>Need the entire architecture across all stacks?</span>
            <button
              type="button"
              onClick={() => setShowFullStack(true)}
              className="px-3 py-1.5 rounded-md border border-[#232A36] bg-[#12161D] hover:bg-[#181D26] text-[#CBD5E1] font-medium transition-colors whitespace-nowrap"
            >
              Show full stack
            </button>
          </div>
        </div>
      ) : (
        /* Interactive Focused Graph + Side Inspector */
        <div className="flex-1 flex flex-col lg:flex-row relative min-h-[540px]">
          <div className="flex-1 relative min-h-[480px]" data-testid="topology-canvas">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeClick={handleNodeClick}
              onPaneClick={() => setSelectedNodeId(null)}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.4}
              maxZoom={1.8}
            >
              <Background color="#1D2430" gap={24} size={1} />
              <Controls showInteractive={false} />
            </ReactFlow>

            <div className="pointer-events-none hidden sm:flex items-center gap-4 absolute bottom-8 right-4 px-3 py-2 rounded-md border border-[#232A36] bg-[#12161D]/95 text-[11px] text-[#94A3B8]">
              <span className="flex items-center gap-1.5">
                <span className="w-4 h-0.5 bg-[#3B82F6] inline-block" />
                Env dependency
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-4 border-t border-dashed border-[#64748B] inline-block" />
                Shared network
              </span>
            </div>
          </div>

          {selectedNode && (
            <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#232A36] bg-[#12161D] p-5 overflow-y-auto flex flex-col gap-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-[#8E98A8]">
                    {selectedNode.data.kind === 'docker' ? (
                      <Box className="w-3.5 h-3.5" />
                    ) : (
                      <Cpu className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {selectedNode.data.kind === 'docker' ? 'Container' : 'Host Process'} ·{' '}
                      {selectedNode.data.project}
                    </span>
                  </div>
                  <h2 className="text-base font-semibold text-[#EDF0F5] mt-1 truncate">
                    {selectedNode.data.label}
                  </h2>
                  <p className="text-xs font-mono text-[#8E98A8] mt-0.5 truncate">
                    {selectedNode.data.subtitle}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close inspector"
                  onClick={() => setSelectedNodeId(null)}
                  className="p-1.5 rounded-md text-[#8E98A8] hover:text-[#EDF0F5] hover:bg-[#181D26] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-4 border-t border-[#232A36]">
                <div>
                  <div className="text-[11px] text-[#8E98A8]">CPU</div>
                  <div className="text-sm font-mono tabular-nums font-medium text-[#EDF0F5] mt-0.5">
                    {(selectedNode.data.cpuPercent ?? 0).toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E98A8]">Memory</div>
                  <div className="text-sm font-mono tabular-nums font-medium text-[#EDF0F5] mt-0.5">
                    {(selectedNode.data.memoryMB ?? 0).toFixed(1)} MB
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E98A8]">State</div>
                  <div
                    className={`text-sm font-mono font-medium mt-0.5 ${
                      selectedNode.data.state === 'running'
                        ? 'text-[#10B981]'
                        : 'text-[#EF4444]'
                    }`}
                  >
                    {selectedNode.data.state}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E98A8]">Ports</div>
                  <div className="text-sm font-mono tabular-nums text-[#EDF0F5] mt-0.5 truncate">
                    {selectedNode.data.ports?.join(', ') || '—'}
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-[#232A36]">
                <h3 className="text-xs font-semibold text-[#CBD5E1] mb-2">
                  Direct Connections ({selectedEdges.length})
                </h3>
                {selectedEdges.length === 0 ? (
                  <p className="text-xs text-[#8E98A8]">
                    No direct environment-variable dependencies detected for this service.
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-xs font-mono">
                    {selectedEdges.map((edge) => {
                      const isOutgoing = edge.source === selectedNode.id;
                      const peerId = isOutgoing ? edge.target : edge.source;
                      const peer = built.nodes.find((n) => n.id === peerId);
                      return (
                        <li
                          key={edge.id}
                          className="flex items-center justify-between gap-2 text-[#94A3B8]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setShowFullStack(false);
                              setSelectedNodeId(null);
                              onSelectFocusTarget(peerId);
                            }}
                            className="truncate hover:text-[#93C5FD] transition-colors text-left"
                          >
                            {isOutgoing ? '→ ' : '← '}
                            {peer?.data.label ?? peerId}
                          </button>
                          <span className="text-[#CBD5E1] shrink-0">{edge.label}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {selectedContainer && Object.keys(selectedContainer.env).length > 0 && (
                <div className="pt-4 border-t border-[#232A36]">
                  <h3 className="text-xs font-semibold text-[#CBD5E1] mb-2">
                    Environment Variables
                  </h3>
                  <dl className="space-y-1.5 text-[11px] font-mono">
                    {Object.entries(selectedContainer.env).map(([k, v]) => (
                      <div key={k} className="break-all">
                        <dt className="text-[#93C5FD]">{k}</dt>
                        <dd className="text-[#8E98A8]">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              <div className="pt-4 border-t border-[#232A36] flex items-center gap-2 mt-auto">
                <button
                  type="button"
                  onClick={() =>
                    onInspectLogs(selectedNode.data.project, selectedNode.data.service)
                  }
                  className="flex-1 px-3 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <ScrollText className="w-3.5 h-3.5" />
                  View Logs
                </button>
                {selectedContainer && (
                  <button
                    type="button"
                    onClick={() => onRestartContainer(selectedContainer.id)}
                    className="px-3 py-2 rounded-md bg-[#181D26] hover:bg-[#232A36] border border-[#232A36] text-[#EDF0F5] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    Restart
                  </button>
                )}
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
