import '@xyflow/react/dist/base.css';
import {
  type Connection,
  Controls,
  type Edge,
  MarkerType,
  MiniMap,
  ReactFlow,
  useNodesState,
} from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '@/theme/ThemeProvider.tsx';
import { move, type StepState } from '../StepList.tsx';
import type { StepDraft } from '../step-draft.ts';
import { chainOf, connect, orderFromEdges } from './canvas-order.ts';
import { defaultPosition, loadPositions, type Positions, savePositions } from './positions.ts';
import { type CanvasActions, CanvasContext, StepNode, type StepNodeType } from './StepNode.tsx';

const nodeTypes = { step: StepNode };

const ARIA = {
  'controls.ariaLabel': 'Canvas controls',
  'controls.zoomIn.ariaLabel': 'Zoom in',
  'controls.zoomOut.ariaLabel': 'Zoom out',
  'controls.fitView.ariaLabel': 'Fit view',
  'minimap.ariaLabel': 'Minimap',
  'handle.ariaLabel': 'Draw a line to the next step',
};

const nodesFor = (steps: StepDraft[], positions: Positions, readOnly: boolean): StepNodeType[] =>
  steps.map((step, i) => ({
    id: step.id,
    type: 'step',
    position: positions[step.id] ?? defaultPosition(i),
    data: { stepId: step.id },
    draggable: !readOnly,
    connectable: !readOnly,
    selectable: false,
    deletable: false,
  }));

// The workflow's steps as boxes joined in order. Drawing a line from one box to another sets the
// order; each box's menu does the same from the keyboard (WCAG 2.5.7). Positions are this
// browser's only.
export function WorkflowCanvas({
  workflowId,
  steps,
  selectedId,
  onSelect,
  onChange,
  stateOf,
  workflowName,
  readOnly,
}: {
  workflowId: string;
  steps: StepDraft[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChange: (steps: StepDraft[]) => void;
  stateOf: (index: number) => StepState;
  workflowName: (id: string) => string | undefined;
  readOnly: boolean;
}) {
  const { resolved } = useTheme();
  const positions = useRef<Positions>(loadPositions(workflowId));
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNodeType>(
    nodesFor(steps, positions.current, readOnly),
  );
  // Boxes follow the steps: a new order moves the boxes nobody placed.
  const ids = steps.map((s) => s.id).join('\n');
  // Only a change in which steps there are, or their order, rebuilds the boxes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the step ids, not the steps
  useEffect(() => {
    setNodes((current) => {
      const placed = new Map(current.map((n) => [n.id, n]));
      return nodesFor(steps, positions.current, readOnly).map((n) => {
        const kept = placed.get(n.id);
        return kept && positions.current[n.id] ? { ...n, ...kept, draggable: !readOnly } : n;
      });
    });
  }, [ids, readOnly]);

  const edges: Edge[] = useMemo(
    () =>
      chainOf(ids === '' ? [] : ids.split('\n')).map((l) => ({
        id: `${l.source}->${l.target}`,
        ...l,
        selectable: false,
        deletable: false,
        markerEnd: { type: MarkerType.ArrowClosed },
      })),
    [ids],
  );
  const [announce, setAnnounce] = useState('');

  const actions: CanvasActions = {
    steps,
    selectedId,
    readOnly,
    stateOf,
    workflowName,
    onSelect,
    onMove: (index, by) => {
      const to = index + by;
      if (to < 0 || to >= steps.length) return;
      onChange(move(steps, index, to));
      setAnnounce(`${steps[index]?.name ?? 'Step'} is now step ${to + 1}.`);
    },
    onToggle: (index) =>
      onChange(steps.map((s, j) => (j === index ? { ...s, enabled: !s.enabled } : s))),
    onRemove: (index) => onChange(steps.filter((_, j) => j !== index)),
  };

  const onConnect = (c: Connection) => {
    if (readOnly) return;
    const order = orderFromEdges(
      steps.map((s) => s.id),
      connect(edges, { source: c.source, target: c.target }),
    );
    const byId = new Map(steps.map((s) => [s.id, s]));
    onChange(order.flatMap((id) => byId.get(id) ?? []));
  };

  return (
    <CanvasContext.Provider value={actions}>
      <section
        aria-label="Workflow canvas"
        className="runvey-canvas relative h-[720px] min-w-0 overflow-hidden rounded-lg border border-border bg-surface"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onConnect={onConnect}
          onNodeDragStop={(_e, _node, dragged) => {
            for (const n of dragged) positions.current[n.id] = { ...n.position };
            savePositions(workflowId, positions.current);
          }}
          nodesConnectable={!readOnly}
          nodesDraggable={!readOnly}
          edgesFocusable={false}
          deleteKeyCode={null}
          forceColorMode={resolved}
          ariaLabelConfig={ARIA}
          fitView
          // Opens at 100% so every box's controls keep their full size; zoom out to see more.
          fitViewOptions={{ minZoom: 1, maxZoom: 1 }}
          minZoom={0.25}
        >
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable />
        </ReactFlow>
        <p aria-live="polite" className="sr-only">
          {announce}
        </p>
      </section>
    </CanvasContext.Provider>
  );
}
