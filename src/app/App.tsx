import { Background, Controls, ReactFlow } from "@xyflow/react";

// Skeleton canvas. Views load from .spatial/ once storage lands (next M0 task).
export function App() {
  return (
    <div className="sv-app">
      <header className="sv-header">Spatial Views</header>
      <main className="sv-canvas">
        <ReactFlow nodes={[]} edges={[]} fitView>
          <Background />
          <Controls />
        </ReactFlow>
      </main>
    </div>
  );
}
