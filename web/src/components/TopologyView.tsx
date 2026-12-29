import { useEffect, useState } from 'react';
import { ReactFlow, Background, Controls, type Node, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

export function TopologyView() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);

  useEffect(() => {
    fetch('/api/topology')
      .then((r) => r.json())
      .then((data) => {
        const laidOut = (data.nodes ?? []).map((n: Node, idx: number) => ({
          ...n,
          position: n.position ?? { x: (idx % 3) * 260 + 40, y: Math.floor(idx / 3) * 140 + 40 },
        }));
        setNodes(laidOut);
        setEdges(data.edges ?? []);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="h-[calc(100vh-3.5rem)] w-full">
      <ReactFlow nodes={nodes} edges={edges} fitView>
        <Background color="#232A36" gap={24} />
        <Controls />
      </ReactFlow>
    </div>
  );
}
