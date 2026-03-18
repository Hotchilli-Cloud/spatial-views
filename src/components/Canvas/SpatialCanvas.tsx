'use client';

import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  ZoomIn, ZoomOut, Maximize2, Grid, Server, Database, Monitor, Zap,
  ListOrdered, HardDrive, Globe, FileText, Box, LayoutTemplate, Link,
  Cog, Route, Clock, Table, FileCode, FolderOpen, Package, Cloud,
  Layers, Layout, Filter, ArrowUpDown, Grid3X3, FormInput, Square,
  GitBranch, Brain, ScrollText, FileQuestion, Shield, ShoppingCart,
  CreditCard, Users, Search, Settings, Bell, Mail
} from 'lucide-react';
import {
  SpatialModule, Connection, ToolboxModule, BendPoint, HandleType,
  CANVAS_SETTINGS, DEFAULT_MODULE_WIDTH, DEFAULT_MODULE_HEIGHT, hexToGradient
} from '@/types/spatial';

interface SpatialCanvasProps {
  modules: SpatialModule[];
  connections: Connection[];
  selectedModuleId: string | null;
  onModulesChange: (modules: SpatialModule[]) => void;
  onConnectionsChange: (connections: Connection[]) => void;
  onModuleSelect: (moduleId: string | null) => void;
  onModuleDrop: (module: ToolboxModule, x: number, y: number) => void;
  onModuleDoubleClick?: (moduleId: string) => void;
  onModuleRename?: (moduleId: string, newLabel: string) => void;
  onCreateFeature?: (moduleIds: string[]) => void;
  onCreateTicket?: (moduleIds: string[]) => void;
}

// Handle colors - Cyan glow style
const HANDLE_COLORS: Record<HandleType, string> = {
  top: '#22d3ee',
  right: '#22d3ee',
  bottom: '#22d3ee',
  left: '#22d3ee',
};

// Connection line colors (gradient)
const CONNECTION_COLOR_START = '#3b82f6';
const CONNECTION_COLOR_END = '#22d3ee';
const CONNECTION_DOT_COLOR = '#22d3ee';

// Icon mapping
const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Server, Database, Monitor, Zap, ListOrdered, HardDrive, Globe,
  FileText, Box, LayoutTemplate, Link, Cog, Route, Clock, Table,
  FileCode, FolderOpen, Package, Cloud, Layers, Layout, Filter,
  ArrowUpDown, Grid3X3, FormInput, Square, GitBranch, Brain, ScrollText, FileQuestion,
  Shield, ShoppingCart, CreditCard, Users, Search, Settings, Bell, Mail,
  // Aliases for demo icons
  'monitor': Monitor,
  'router': Route,
  'shield': Shield,
  'package': Package,
  'shopping-cart': ShoppingCart,
  'credit-card': CreditCard,
  'database': Database,
};

export default function SpatialCanvas({
  modules,
  connections,
  selectedModuleId,
  onModulesChange,
  onConnectionsChange,
  onModuleSelect,
  onModuleDrop,
  onModuleDoubleClick,
  onModuleRename,
  onCreateFeature,
  onCreateTicket,
}: SpatialCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [draggingModule, setDraggingModule] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState(true);
  const [hoveredModule, setHoveredModule] = useState<string | null>(null);
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);

  // Multi-selection
  const [selectedModules, setSelectedModules] = useState<Set<string>>(new Set());

  // Lasso selection
  const [lassoActive, setLassoActive] = useState(false);
  const [lassoStart, setLassoStart] = useState<{ x: number; y: number } | null>(null);
  const [lassoEnd, setLassoEnd] = useState<{ x: number; y: number } | null>(null);

  // Group drag
  const [groupDragStart, setGroupDragStart] = useState<{ x: number; y: number } | null>(null);
  const [groupDragOffsets, setGroupDragOffsets] = useState<Map<string, { x: number; y: number }>>(new Map());

  // Connection drawing state
  const [drawingConnection, setDrawingConnection] = useState<{
    fromModuleId: string;
    fromHandle: HandleType;
    mouseX: number;
    mouseY: number;
  } | null>(null);

  // Bend point dragging
  const [draggingBendPoint, setDraggingBendPoint] = useState<{
    connectionId: string;
    pointIndex: number;
  } | null>(null);

  // Inline editing
  const [editingModuleId, setEditingModuleId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');

  // Connection label editing
  const [editingConnectionId, setEditingConnectionId] = useState<string | null>(null);
  const [editingConnectionLabel, setEditingConnectionLabel] = useState('');

  // Module resizing
  const [resizingModule, setResizingModule] = useState<{
    moduleId: string;
    corner: 'se' | 'sw' | 'ne' | 'nw';
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);

  // Context menu
  const [contextMenu, setContextMenu] = useState<{
    moduleId: string;
    x: number;
    y: number;
  } | null>(null);

  // Sync single selection with multi-selection
  useEffect(() => {
    if (selectedModuleId) {
      setSelectedModules(new Set([selectedModuleId]));
    }
  }, [selectedModuleId]);

  // Handle keyboard events for arrow key movement
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Only handle arrow keys when modules are selected and not typing in an input
      if (selectedModules.size === 0) return;
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;

      const moveAmount = e.shiftKey ? 1 : CANVAS_SETTINGS.gridSize; // Shift = 1px (granular), normal = grid size
      let dx = 0, dy = 0;

      switch (e.key) {
        case 'ArrowUp':
          dy = -moveAmount;
          e.preventDefault();
          break;
        case 'ArrowDown':
          dy = moveAmount;
          e.preventDefault();
          break;
        case 'ArrowLeft':
          dx = -moveAmount;
          e.preventDefault();
          break;
        case 'ArrowRight':
          dx = moveAmount;
          e.preventDefault();
          break;
        case 'Delete':
        case 'Backspace':
          // Delete selected modules
          if (selectedModules.size > 0) {
            const newModules = modules.filter(m => !selectedModules.has(m.id));
            const deletedIds = new Set(selectedModules);
            const newConnections = connections.filter(c => !deletedIds.has(c.sourceModuleId) && !deletedIds.has(c.targetModuleId));
            onModulesChange(newModules);
            onConnectionsChange(newConnections);
            setSelectedModules(new Set());
            e.preventDefault();
          }
          break;
        default:
          return;
      }

      if (dx !== 0 || dy !== 0) {
        const newModules = modules.map(m => {
          if (selectedModules.has(m.id)) {
            return { ...m, x: m.x + dx, y: m.y + dy };
          }
          return m;
        });
        onModulesChange(newModules);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedModules, modules, connections, onModulesChange, onConnectionsChange]);

  // Handle zoom
  const handleZoom = (delta: number) => {
    setZoom((prev) => Math.min(Math.max(prev + delta, CANVAS_SETTINGS.minZoom), CANVAS_SETTINGS.maxZoom));
  };

  // Handle wheel zoom
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      handleZoom(delta);
    }
  }, []);

  // Get SVG coordinates from mouse event
  const getSvgCoords = useCallback((e: React.MouseEvent | MouseEvent) => {
    if (!svgRef.current) return { x: 0, y: 0 };
    const svg = svgRef.current;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const svgP = pt.matrixTransform(ctm.inverse());
    return { x: svgP.x, y: svgP.y };
  }, []);

  // Get handle position on a module
  const getHandlePosition = useCallback((module: SpatialModule, handle: HandleType) => {
    switch (handle) {
      case 'top':
        return { x: module.x + module.width / 2, y: module.y };
      case 'right':
        return { x: module.x + module.width, y: module.y + module.height / 2 };
      case 'bottom':
        return { x: module.x + module.width / 2, y: module.y + module.height };
      case 'left':
        return { x: module.x, y: module.y + module.height / 2 };
    }
  }, []);

  // Handle canvas mouse down
  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    const target = e.target as Element;
    const isCanvas = target.classList.contains('canvas-bg') || target.tagName === 'svg';

    if (isCanvas) {
      if (e.button === 1 || (e.button === 0 && e.shiftKey && !lassoActive)) {
        setIsPanning(true);
        setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
      } else if (e.button === 0 && !drawingConnection) {
        const coords = getSvgCoords(e);
        setLassoStart(coords);
        setLassoEnd(coords);
        setLassoActive(true);

        if (!e.ctrlKey && !e.metaKey) {
          setSelectedModules(new Set());
          onModuleSelect(null);
          setSelectedConnectionId(null);
        }
      }
    }
  };

  // Handle mouse move
  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const coords = getSvgCoords(e);

    if (isPanning) {
      setPan({ x: e.clientX - panStart.x, y: e.clientY - panStart.y });
      return;
    }

    if (lassoActive) {
      setLassoEnd(coords);
      return;
    }

    // Bend point drag
    if (draggingBendPoint) {
      const newConnections = connections.map((c) => {
        if (c.id === draggingBendPoint.connectionId && c.bendPoints) {
          const newBendPoints = [...c.bendPoints];
          newBendPoints[draggingBendPoint.pointIndex] = {
            x: Math.round(coords.x / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
            y: Math.round(coords.y / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
          };
          return { ...c, bendPoints: newBendPoints };
        }
        return c;
      });
      onConnectionsChange(newConnections);
      return;
    }

    // Group drag
    if (groupDragStart && selectedModules.size > 1) {
      const dx = coords.x - groupDragStart.x;
      const dy = coords.y - groupDragStart.y;

      const newModules = modules.map((m) => {
        const offset = groupDragOffsets.get(m.id);
        if (offset) {
          return {
            ...m,
            x: Math.round((groupDragStart.x + offset.x + dx) / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
            y: Math.round((groupDragStart.y + offset.y + dy) / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
          };
        }
        return m;
      });
      onModulesChange(newModules);
      return;
    }

    // Module resize
    if (resizingModule) {
      const module = modules.find(m => m.id === resizingModule.moduleId);
      if (!module) return;

      const dx = coords.x - resizingModule.startX;
      const dy = coords.y - resizingModule.startY;
      const minWidth = 120;
      const minHeight = 60;

      let newWidth = resizingModule.startWidth;
      let newHeight = resizingModule.startHeight;
      let newX = module.x;
      let newY = module.y;

      if (resizingModule.corner === 'se') {
        newWidth = Math.max(minWidth, resizingModule.startWidth + dx);
        newHeight = Math.max(minHeight, resizingModule.startHeight + dy);
      } else if (resizingModule.corner === 'sw') {
        newWidth = Math.max(minWidth, resizingModule.startWidth - dx);
        newHeight = Math.max(minHeight, resizingModule.startHeight + dy);
        if (newWidth > minWidth) newX = module.x + dx;
      } else if (resizingModule.corner === 'ne') {
        newWidth = Math.max(minWidth, resizingModule.startWidth + dx);
        newHeight = Math.max(minHeight, resizingModule.startHeight - dy);
        if (newHeight > minHeight) newY = module.y + dy;
      } else if (resizingModule.corner === 'nw') {
        newWidth = Math.max(minWidth, resizingModule.startWidth - dx);
        newHeight = Math.max(minHeight, resizingModule.startHeight - dy);
        if (newWidth > minWidth) newX = module.x + dx;
        if (newHeight > minHeight) newY = module.y + dy;
      }

      newWidth = Math.round(newWidth / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize;
      newHeight = Math.round(newHeight / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize;
      newX = Math.round(newX / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize;
      newY = Math.round(newY / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize;

      const newModules = modules.map(m =>
        m.id === resizingModule.moduleId
          ? { ...m, width: newWidth, height: newHeight, x: newX, y: newY }
          : m
      );
      onModulesChange(newModules);
      return;
    }

    // Single module drag
    if (draggingModule) {
      const newModules = modules.map((m) =>
        m.id === draggingModule
          ? {
              ...m,
              x: Math.round((coords.x - dragOffset.x) / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
              y: Math.round((coords.y - dragOffset.y) / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
            }
          : m
      );
      onModulesChange(newModules);
      return;
    }

    if (drawingConnection) {
      setDrawingConnection(prev => prev ? { ...prev, mouseX: coords.x, mouseY: coords.y } : null);
    }
  }, [isPanning, panStart, lassoActive, draggingBendPoint, connections, onConnectionsChange, groupDragStart, groupDragOffsets, selectedModules, draggingModule, dragOffset, modules, onModulesChange, getSvgCoords, drawingConnection, resizingModule]);

  // Handle mouse up
  const handleMouseUp = useCallback((e: React.MouseEvent) => {
    setIsPanning(false);
    setDraggingModule(null);
    setGroupDragStart(null);
    setGroupDragOffsets(new Map());
    setDraggingBendPoint(null);
    setResizingModule(null);

    const target = e.target as Element;
    if (drawingConnection && target.getAttribute('data-handle') !== 'true') {
      setDrawingConnection(null);
    }

    if (lassoActive && lassoStart && lassoEnd) {
      const minX = Math.min(lassoStart.x, lassoEnd.x);
      const maxX = Math.max(lassoStart.x, lassoEnd.x);
      const minY = Math.min(lassoStart.y, lassoEnd.y);
      const maxY = Math.max(lassoStart.y, lassoEnd.y);

      const hasSize = Math.abs(maxX - minX) > 5 || Math.abs(maxY - minY) > 5;

      if (hasSize) {
        const selectedInLasso = modules.filter(module => {
          const moduleRight = module.x + module.width;
          const moduleBottom = module.y + module.height;
          return module.x < maxX && moduleRight > minX && module.y < maxY && moduleBottom > minY;
        });

        if (selectedInLasso.length > 0) {
          const newSelection = new Set(selectedInLasso.map(m => m.id));

          if (e.ctrlKey || e.metaKey) {
            selectedInLasso.forEach(m => newSelection.add(m.id));
            selectedModules.forEach(id => newSelection.add(id));
          }

          setSelectedModules(newSelection);
          if (newSelection.size === 1) {
            onModuleSelect(Array.from(newSelection)[0]);
          }
        }
      }

      setLassoActive(false);
      setLassoStart(null);
      setLassoEnd(null);
    }
  }, [lassoActive, lassoStart, lassoEnd, modules, selectedModules, onModuleSelect, drawingConnection]);

  // Handle module mouse down
  const handleModuleMouseDown = (e: React.MouseEvent, moduleId: string) => {
    e.stopPropagation();

    const module = modules.find((m) => m.id === moduleId);
    if (!module) return;

    const coords = getSvgCoords(e);

    if (e.ctrlKey || e.metaKey) {
      setSelectedModules(prev => {
        const newSet = new Set(prev);
        if (newSet.has(moduleId)) {
          newSet.delete(moduleId);
        } else {
          newSet.add(moduleId);
        }
        return newSet;
      });
      return;
    }

    if (selectedModules.has(moduleId) && selectedModules.size > 1) {
      setGroupDragStart(coords);
      const offsets = new Map<string, { x: number; y: number }>();
      selectedModules.forEach(id => {
        const m = modules.find(mod => mod.id === id);
        if (m) {
          offsets.set(id, { x: m.x - coords.x, y: m.y - coords.y });
        }
      });
      setGroupDragOffsets(offsets);
      return;
    }

    setDraggingModule(moduleId);
    setDragOffset({ x: coords.x - module.x, y: coords.y - module.y });
    setSelectedModules(new Set([moduleId]));
    onModuleSelect(moduleId);
    setSelectedConnectionId(null);
  };

  // Handle starting a connection
  const handleHandleMouseDown = (e: React.MouseEvent, moduleId: string, handle: HandleType) => {
    e.stopPropagation();
    e.preventDefault();

    const module = modules.find(m => m.id === moduleId);
    if (!module) return;

    const handlePos = getHandlePosition(module, handle);

    setDrawingConnection({
      fromModuleId: moduleId,
      fromHandle: handle,
      mouseX: handlePos.x,
      mouseY: handlePos.y,
    });
  };

  // Handle completing a connection
  const handleHandleMouseUp = (e: React.MouseEvent, moduleId: string, handle: HandleType) => {
    e.stopPropagation();

    if (drawingConnection && drawingConnection.fromModuleId !== moduleId) {
      const newConnection: Connection = {
        id: `conn-${Date.now()}`,
        sourceModuleId: drawingConnection.fromModuleId,
        sourceHandle: drawingConnection.fromHandle,
        targetModuleId: moduleId,
        targetHandle: handle,
      };
      onConnectionsChange([...connections, newConnection]);
    }

    setDrawingConnection(null);
  };

  // Handle drop from toolbox
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const data = e.dataTransfer.getData('application/json');
    if (!data) return;

    try {
      const module = JSON.parse(data) as ToolboxModule;
      const coords = getSvgCoords(e);
      onModuleDrop(module, coords.x - DEFAULT_MODULE_WIDTH / 2, coords.y - DEFAULT_MODULE_HEIGHT / 2);
    } catch {
      // Ignore parse errors
    }
  };

  // Handle connection click
  const handleConnectionClick = (e: React.MouseEvent, connectionId: string) => {
    e.stopPropagation();
    const coords = getSvgCoords(e);

    if (e.shiftKey) {
      const conn = connections.find(c => c.id === connectionId);
      if (!conn) return;

      const sourceModule = modules.find(m => m.id === conn.sourceModuleId);
      const targetModule = modules.find(m => m.id === conn.targetModuleId);
      if (!sourceModule || !targetModule) return;

      const start = getHandlePosition(sourceModule, conn.sourceHandle || 'bottom');
      const end = getHandlePosition(targetModule, conn.targetHandle || 'top');
      const existingBendPoints = conn.bendPoints || [];

      const allPoints = [start, ...existingBendPoints, end];
      let insertIndex = 0;
      let minDist = Infinity;

      for (let i = 0; i < allPoints.length - 1; i++) {
        const p1 = allPoints[i];
        const p2 = allPoints[i + 1];
        const lineDist = distanceToLineSegment(coords, p1, p2);
        if (lineDist < minDist) {
          minDist = lineDist;
          insertIndex = i;
        }
      }

      const snappedPoint: BendPoint = {
        x: Math.round(coords.x / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
        y: Math.round(coords.y / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize,
      };

      const newBendPoints = [...existingBendPoints];
      newBendPoints.splice(insertIndex, 0, snappedPoint);

      onConnectionsChange(
        connections.map(c => c.id === connectionId ? { ...c, bendPoints: newBendPoints } : c)
      );
    } else {
      setSelectedConnectionId(connectionId);
      setSelectedModules(new Set());
      onModuleSelect(null);
    }
  };

  // Distance from point to line segment
  const distanceToLineSegment = (
    point: { x: number; y: number },
    lineStart: { x: number; y: number },
    lineEnd: { x: number; y: number }
  ): number => {
    const A = point.x - lineStart.x;
    const B = point.y - lineStart.y;
    const C = lineEnd.x - lineStart.x;
    const D = lineEnd.y - lineStart.y;

    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let param = -1;
    if (lenSq !== 0) param = dot / lenSq;

    let xx, yy;
    if (param < 0) {
      xx = lineStart.x;
      yy = lineStart.y;
    } else if (param > 1) {
      xx = lineEnd.x;
      yy = lineEnd.y;
    } else {
      xx = lineStart.x + param * C;
      yy = lineStart.y + param * D;
    }

    const dx = point.x - xx;
    const dy = point.y - yy;
    return Math.sqrt(dx * dx + dy * dy);
  };

  // Delete selected with Delete key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editingModuleId) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedConnectionId) {
          onConnectionsChange(connections.filter(c => c.id !== selectedConnectionId));
          setSelectedConnectionId(null);
        } else if (selectedModules.size > 0) {
          const moduleIds = Array.from(selectedModules);
          const newModules = modules.filter(m => !moduleIds.includes(m.id));
          const newConnections = connections.filter(
            c => !moduleIds.includes(c.sourceModuleId) && !moduleIds.includes(c.targetModuleId)
          );
          onModulesChange(newModules);
          onConnectionsChange(newConnections);
          setSelectedModules(new Set());
          onModuleSelect(null);
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
        e.preventDefault();
        setSelectedModules(new Set(modules.map(m => m.id)));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedConnectionId, selectedModules, connections, modules, onConnectionsChange, onModulesChange, onModuleSelect, editingModuleId]);

  // Create straight line path
  const createLinePath = (points: { x: number; y: number }[]) => {
    if (points.length < 2) return '';
    let path = `M ${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length; i++) {
      path += ` L ${points[i].x} ${points[i].y}`;
    }
    return path;
  };

  // Start inline editing
  const startEditing = (moduleId: string) => {
    const module = modules.find((m) => m.id === moduleId);
    if (module) {
      setEditingModuleId(moduleId);
      setEditingLabel(module.properties.label || module.name || '');
      setContextMenu(null);
    }
  };

  // Finish inline editing
  const finishEditing = () => {
    if (editingModuleId && editingLabel.trim()) {
      onModuleRename?.(editingModuleId, editingLabel.trim());
    }
    setEditingModuleId(null);
    setEditingLabel('');
  };

  // Start editing connection label
  const startConnectionLabelEdit = (connectionId: string) => {
    const conn = connections.find(c => c.id === connectionId);
    setEditingConnectionId(connectionId);
    setEditingConnectionLabel(conn?.label || '');
    setSelectedConnectionId(connectionId);
  };

  // Finish editing connection label
  const finishConnectionLabelEdit = () => {
    if (editingConnectionId) {
      const newConnections = connections.map(c =>
        c.id === editingConnectionId
          ? { ...c, label: editingConnectionLabel.trim() || undefined }
          : c
      );
      onConnectionsChange(newConnections);
    }
    setEditingConnectionId(null);
    setEditingConnectionLabel('');
  };

  // Handle resize start
  const handleResizeStart = (e: React.MouseEvent, moduleId: string, corner: 'se' | 'sw' | 'ne' | 'nw') => {
    e.stopPropagation();
    const module = modules.find(m => m.id === moduleId);
    if (!module) return;
    const coords = getSvgCoords(e);
    setResizingModule({
      moduleId,
      corner,
      startX: coords.x,
      startY: coords.y,
      startWidth: module.width,
      startHeight: module.height,
    });
  };

  // Handle bend point mouse down
  const handleBendPointMouseDown = (e: React.MouseEvent, connectionId: string, pointIndex: number) => {
    e.stopPropagation();
    setDraggingBendPoint({ connectionId, pointIndex });
    setSelectedConnectionId(connectionId);
  };

  // Handle bend point right-click (delete)
  const handleBendPointContextMenu = (e: React.MouseEvent, connectionId: string, pointIndex: number) => {
    e.preventDefault();
    e.stopPropagation();

    const conn = connections.find(c => c.id === connectionId);
    if (!conn || !conn.bendPoints) return;

    const newBendPoints = conn.bendPoints.filter((_, i) => i !== pointIndex);
    onConnectionsChange(
      connections.map(c => c.id === connectionId ? { ...c, bendPoints: newBendPoints.length > 0 ? newBendPoints : undefined } : c)
    );
  };

  // Handle context menu
  const handleModuleContextMenu = (e: React.MouseEvent, moduleId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      moduleId,
      x: e.clientX,
      y: e.clientY,
    });
  };

  // Get stroke dasharray based on line type
  const getStrokeDasharray = (lineType?: string): string => {
    switch (lineType) {
      case 'dashed': return '12,6';     // Functional path (longer dashes)
      case 'dotted': return '4,6';      // Data path (visible dots)
      default: return '';               // Solid - real path
    }
  };

  // Calculate midpoint for label
  const getMidpoint = (points: { x: number; y: number }[]): { x: number; y: number } => {
    if (points.length < 2) return points[0] || { x: 0, y: 0 };
    const midIndex = Math.floor(points.length / 2);
    if (points.length % 2 === 0) {
      const p1 = points[midIndex - 1];
      const p2 = points[midIndex];
      return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    }
    return points[midIndex];
  };

  // Render connection
  const renderConnection = (conn: Connection) => {
    const sourceModule = modules.find(m => m.id === conn.sourceModuleId);
    const targetModule = modules.find(m => m.id === conn.targetModuleId);
    if (!sourceModule || !targetModule) return null;

    const start = getHandlePosition(sourceModule, conn.sourceHandle || 'bottom');
    const end = getHandlePosition(targetModule, conn.targetHandle || 'top');
    const bendPoints = conn.bendPoints || [];
    const allPoints = [start, ...bendPoints, end];
    const isSelected = selectedConnectionId === conn.id;
    const path = createLinePath(allPoints);
    const gradientId = `conn-gradient-${conn.id}`;
    const lineType = conn.lineType || 'solid';
    const strokeDasharray = getStrokeDasharray(lineType);
    const midpoint = getMidpoint(allPoints);

    const gradientEnd = bendPoints.length > 0 ? bendPoints[bendPoints.length - 1] : end;
    const dx = Math.abs(gradientEnd.x - start.x);
    const dy = Math.abs(gradientEnd.y - start.y);
    const gx2 = dx < 1 ? start.x + 1 : gradientEnd.x;
    const gy2 = dy < 1 ? start.y + 1 : gradientEnd.y;

    return (
      <g key={conn.id} className="cursor-pointer">
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1={start.x} y1={start.y} x2={gx2} y2={gy2}>
            <stop offset="0%" stopColor={CONNECTION_COLOR_START} />
            <stop offset="100%" stopColor={CONNECTION_COLOR_END} />
          </linearGradient>
        </defs>

        <path
          d={path}
          stroke="transparent"
          strokeWidth={16}
          fill="none"
          onClick={(e) => handleConnectionClick(e, conn.id)}
          style={{ cursor: 'pointer' }}
        />
        <path
          d={path}
          stroke={isSelected ? '#ef4444' : `url(#${gradientId})`}
          strokeWidth={isSelected ? 3 : 2.5}
          strokeDasharray={strokeDasharray}
          fill="none"
          markerEnd={isSelected ? 'url(#arrow-selected)' : 'url(#arrow-cyan)'}
          style={{ pointerEvents: 'none', filter: isSelected ? 'none' : 'drop-shadow(0 0 2px rgba(34,211,238,0.5))' }}
        />

        {/* Connection label at midpoint - always show when selected, or when has label */}
        {(conn.label || isSelected) && (
          <g>
            <rect
              x={midpoint.x - 40}
              y={midpoint.y - 12}
              width={80}
              height={24}
              rx={4}
              fill="#1e293b"
              stroke={isSelected ? '#ef4444' : '#22d3ee'}
              strokeWidth={isSelected ? 2 : 1}
              style={{ cursor: 'pointer' }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                startConnectionLabelEdit(conn.id);
              }}
              onClick={(e) => handleConnectionClick(e, conn.id)}
            />
            <text
              x={midpoint.x}
              y={midpoint.y + 4}
              textAnchor="middle"
              fill={isSelected ? '#ef4444' : '#22d3ee'}
              fontSize={11}
              fontWeight={500}
              style={{ pointerEvents: 'none' }}
            >
              {conn.label || (isSelected ? 'Double-click to edit' : '')}
            </text>
          </g>
        )}

        <circle
          cx={start.x}
          cy={start.y}
          r={6}
          fill={CONNECTION_DOT_COLOR}
          style={{ pointerEvents: 'none', filter: 'drop-shadow(0 0 4px rgba(34,211,238,0.8))' }}
        />

        {isSelected && bendPoints.map((point, index) => (
          <g key={`bend-${conn.id}-${index}`}>
            <circle cx={point.x} cy={point.y} r={10} fill="rgba(34, 211, 238, 0.2)" style={{ pointerEvents: 'none' }} />
            <circle
              cx={point.x}
              cy={point.y}
              r={7}
              fill="#0f172a"
              stroke={CONNECTION_DOT_COLOR}
              strokeWidth={2}
              style={{ cursor: 'move', filter: 'drop-shadow(0 0 4px rgba(34,211,238,0.8))' }}
              onMouseDown={(e) => handleBendPointMouseDown(e, conn.id, index)}
              onContextMenu={(e) => handleBendPointContextMenu(e, conn.id, index)}
            />
            <circle cx={point.x} cy={point.y} r={3} fill={CONNECTION_DOT_COLOR} style={{ pointerEvents: 'none' }} />
          </g>
        ))}
      </g>
    );
  };

  // Render drawing connection
  const renderDrawingConnection = () => {
    if (!drawingConnection) return null;

    const sourceModule = modules.find(m => m.id === drawingConnection.fromModuleId);
    if (!sourceModule) return null;

    const start = getHandlePosition(sourceModule, drawingConnection.fromHandle);
    const color = HANDLE_COLORS[drawingConnection.fromHandle];

    return (
      <g>
        <line
          x1={start.x}
          y1={start.y}
          x2={drawingConnection.mouseX}
          y2={drawingConnection.mouseY}
          stroke={color}
          strokeWidth={2}
          strokeDasharray="6,3"
          markerEnd="url(#arrow-drawing)"
        />
        <circle cx={drawingConnection.mouseX} cy={drawingConnection.mouseY} r={8} fill="none" stroke={color} strokeWidth={2} strokeDasharray="4,2" />
      </g>
    );
  };

  // Render lasso
  const renderLasso = () => {
    if (!lassoActive || !lassoStart || !lassoEnd) return null;

    const minX = Math.min(lassoStart.x, lassoEnd.x);
    const minY = Math.min(lassoStart.y, lassoEnd.y);
    const width = Math.abs(lassoEnd.x - lassoStart.x);
    const height = Math.abs(lassoEnd.y - lassoStart.y);

    if (width < 2 && height < 2) return null;

    return (
      <rect
        x={minX}
        y={minY}
        width={width}
        height={height}
        fill="rgba(59, 130, 246, 0.1)"
        stroke="#3b82f6"
        strokeWidth={2}
        strokeDasharray="6,3"
        style={{ pointerEvents: 'none' }}
      />
    );
  };

  // Render module
  const renderModule = (module: SpatialModule) => {
    const isSelected = selectedModules.has(module.id);
    const isHovered = hoveredModule === module.id;
    const showHandles = isSelected || isHovered || drawingConnection !== null;
    const isEditing = editingModuleId === module.id;
    const moduleColor = module.color || '#3b82f6';
    const colors = hexToGradient(moduleColor);
    const gradientId = `module-gradient-${module.id}`;
    const isViewModule = module.type === 'viewModule';

    // Get icon component
    const iconName = module.icon || module.properties.icon || 'Box';
    const IconComponent = ICON_MAP[iconName] || Box;

    return (
      <g
        key={module.id}
        transform={`translate(${module.x}, ${module.y})`}
        onMouseEnter={() => setHoveredModule(module.id)}
        onMouseLeave={() => setHoveredModule(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={colors.from} />
            <stop offset="100%" stopColor={colors.to} />
          </linearGradient>
        </defs>

        {/* View Module outer glow ring */}
        {isViewModule && (
          <rect
            x={-6}
            y={-6}
            width={module.width + 12}
            height={module.height + 12}
            rx={12}
            fill="none"
            stroke="rgba(168, 85, 247, 0.4)"
            strokeWidth={2}
            strokeDasharray="8,4"
            style={{ filter: 'drop-shadow(0 0 8px rgba(168, 85, 247, 0.5))' }}
          />
        )}

        {isSelected && (
          <rect
            x={-3}
            y={-3}
            width={module.width + 6}
            height={module.height + 6}
            rx={9}
            fill="none"
            stroke="#22d3ee"
            strokeWidth={2}
            opacity={0.8}
            style={{ filter: 'drop-shadow(0 0 4px rgba(34,211,238,0.6))' }}
          />
        )}

        <rect
          width={module.width}
          height={module.height}
          rx={8}
          fill={`url(#${gradientId})`}
          stroke={isViewModule ? '#a855f7' : (isSelected ? '#22d3ee' : 'rgba(255,255,255,0.2)')}
          strokeWidth={isViewModule ? 2.5 : (isSelected ? 2 : 1)}
          style={{ cursor: draggingModule === module.id || groupDragStart || resizingModule ? 'grabbing' : (isViewModule ? 'pointer' : 'grab') }}
          onMouseDown={(e) => handleModuleMouseDown(e, module.id)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onModuleDoubleClick?.(module.id);
          }}
          onContextMenu={(e) => handleModuleContextMenu(e, module.id)}
        />

        {/* View Module drill-down indicator */}
        {isViewModule && (
          <g style={{ pointerEvents: 'none' }}>
            <rect
              x={module.width - 24}
              y={4}
              width={20}
              height={16}
              rx={4}
              fill="rgba(168, 85, 247, 0.8)"
            />
            <text
              x={module.width - 14}
              y={15}
              textAnchor="middle"
              fill="white"
              fontSize={10}
              fontWeight={700}
            >
              ↗
            </text>
          </g>
        )}

        <g style={{ pointerEvents: 'none' }}>
          <circle cx={16} cy={16} r={12} fill="rgba(255,255,255,0.15)" />
          <foreignObject x={6} y={6} width={20} height={20}>
            <IconComponent className="w-5 h-5 text-white" />
          </foreignObject>

          <text
            x={module.width / 2}
            y={module.height / 2 - 6}
            fill="#ffffff"
            fontSize={11}
            fontWeight={700}
            textAnchor="middle"
            style={{ pointerEvents: 'none', userSelect: 'none', textTransform: 'uppercase' }}
          >
            {module.type.toUpperCase()}
          </text>
        </g>

        {!isEditing && (
          <g>
            <rect
              x={10}
              y={module.height / 2}
              width={module.width - 20}
              height={module.height / 2 - 8}
              fill="transparent"
              style={{ cursor: 'text' }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                startEditing(module.id);
              }}
            />
            <text
              x={module.width / 2}
              y={module.height / 2 + 14}
              fill="#ffffff"
              fontSize={13}
              fontWeight={500}
              textAnchor="middle"
              style={{ pointerEvents: 'none', userSelect: 'none' }}
            >
              {(module.properties.label || module.name).slice(0, Math.floor((module.width - 20) / 7))}
            </text>
          </g>
        )}

        {showHandles && (
          <>
            {(['top', 'right', 'bottom', 'left'] as HandleType[]).map((handle) => {
              const pos = handle === 'top' ? { cx: module.width / 2, cy: 0 }
                : handle === 'right' ? { cx: module.width, cy: module.height / 2 }
                : handle === 'bottom' ? { cx: module.width / 2, cy: module.height }
                : { cx: 0, cy: module.height / 2 };

              return (
                <circle
                  key={handle}
                  data-handle="true"
                  cx={pos.cx}
                  cy={pos.cy}
                  r={6}
                  fill={drawingConnection ? HANDLE_COLORS[handle] : '#0f172a'}
                  stroke={HANDLE_COLORS[handle]}
                  strokeWidth={1.5}
                  style={{ cursor: 'crosshair', filter: 'drop-shadow(0 0 4px rgba(34,211,238,0.8))' }}
                  onMouseDown={(e) => handleHandleMouseDown(e, module.id, handle)}
                  onMouseUp={(e) => handleHandleMouseUp(e, module.id, handle)}
                />
              );
            })}
          </>
        )}

        {isSelected && (
          <>
            {(['se', 'sw', 'ne', 'nw'] as const).map((corner) => {
              const pos = corner === 'se' ? { x: module.width - 8, y: module.height - 8 }
                : corner === 'sw' ? { x: -2, y: module.height - 8 }
                : corner === 'ne' ? { x: module.width - 8, y: -2 }
                : { x: -2, y: -2 };

              return (
                <rect
                  key={corner}
                  x={pos.x}
                  y={pos.y}
                  width={10}
                  height={10}
                  rx={2}
                  fill="#22d3ee"
                  stroke="#0f172a"
                  strokeWidth={1}
                  style={{ cursor: `${corner}-resize` }}
                  onMouseDown={(e) => handleResizeStart(e, module.id, corner)}
                />
              );
            })}
          </>
        )}
      </g>
    );
  };

  return (
    <div className="h-full w-full flex flex-col overflow-hidden" style={{ background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.4) 0%, rgba(12, 74, 110, 0.3) 100%)' }}>
      {/* Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-900/60 backdrop-blur-sm border-b border-blue-500/30">
        <div className="flex items-center gap-2">
          <button onClick={() => handleZoom(0.1)} className="p-2 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors">
            <ZoomIn className="w-4 h-4" />
          </button>
          <span className="text-sm text-slate-400 w-16 text-center">{Math.round(zoom * 100)}%</span>
          <button onClick={() => handleZoom(-0.1)} className="p-2 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors">
            <ZoomOut className="w-4 h-4" />
          </button>
          <button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} className="p-2 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors">
            <Maximize2 className="w-4 h-4" />
          </button>
          <button onClick={() => setShowGrid(!showGrid)} className={`p-2 rounded-lg transition-colors ${showGrid ? 'text-cyan-400 bg-blue-500/20' : 'text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20'}`}>
            <Grid className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center gap-4 text-sm text-slate-500">
          {selectedModules.size > 1 && (
            <div className="flex items-center gap-2">
              <span className="text-cyan-400">{selectedModules.size} selected</span>
              {onCreateFeature && (
                <button
                  onClick={() => onCreateFeature(Array.from(selectedModules))}
                  className="px-2 py-1 text-xs bg-emerald-600 hover:bg-emerald-500 text-white rounded transition-colors"
                >
                  Create Feature
                </button>
              )}
              <button
                onClick={() => window.open('https://hotchilli.ai', '_blank')}
                className="px-2 py-1 text-xs bg-slate-600 hover:bg-slate-500 text-slate-300 rounded transition-colors border border-slate-500"
                title="Tickets available in Pro version"
              >
                Tickets <span className="text-slate-400">(Pro)</span>
              </button>
            </div>
          )}
          <span>{modules.length} modules &bull; {connections.length} connections</span>
        </div>
      </div>

      {/* Canvas */}
      <div
        ref={canvasRef}
        className="flex-1 overflow-auto relative"
        onMouseDown={handleCanvasMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => { setIsPanning(false); setDraggingModule(null); setLassoActive(false); setDraggingBendPoint(null); setResizingModule(null); }}
        onWheel={handleWheel}
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
      >
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
        >
          <defs>
            <pattern id="grid" width={CANVAS_SETTINGS.gridSize} height={CANVAS_SETTINGS.gridSize} patternUnits="userSpaceOnUse">
              <path d={`M ${CANVAS_SETTINGS.gridSize} 0 L 0 0 0 ${CANVAS_SETTINGS.gridSize}`} fill="none" stroke="rgba(59, 130, 246, 0.15)" strokeWidth="0.5" />
            </pattern>
            <marker id="arrow-cyan" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
              <polygon points="0 0, 8 3, 0 6" fill="#22d3ee" />
            </marker>
            <marker id="arrow-selected" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
              <polygon points="0 0, 10 3.5, 0 7" fill="#ef4444" />
            </marker>
            <marker id="arrow-drawing" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
              <polygon points="0 0, 10 3.5, 0 7" fill="#22d3ee" />
            </marker>
          </defs>

          {showGrid && <rect className="canvas-bg" x="-5000" y="-5000" width="10000" height="10000" fill="url(#grid)" />}
          {!showGrid && <rect className="canvas-bg" x="-5000" y="-5000" width="10000" height="10000" fill="transparent" />}

          <g className="connections-layer">
            {connections.map(renderConnection)}
            {renderDrawingConnection()}
          </g>

          <g className="modules-layer">
            {modules.map(renderModule)}
          </g>

          {renderLasso()}
        </svg>

        {modules.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="text-center text-slate-500">
              <div className="w-16 h-16 mx-auto mb-4 rounded-xl border-2 border-dashed border-blue-400/40 flex items-center justify-center bg-blue-500/10">
                <Grid className="w-8 h-8 text-blue-400/60" />
              </div>
              <p className="text-lg mb-2 text-slate-300">Start Building Your View</p>
              <p className="text-sm text-slate-500">Drag modules from the toolbox on the left</p>
            </div>
          </div>
        )}

        {drawingConnection && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-blue-500 text-white px-4 py-2 rounded-lg text-sm shadow-lg backdrop-blur-sm">
            Release on a handle to connect
          </div>
        )}

        {/* Context Menu */}
        {contextMenu && (
          <div
            className="fixed bg-slate-900/95 backdrop-blur-xl border border-blue-500/30 rounded-xl shadow-2xl py-2"
            style={{ left: contextMenu.x, top: contextMenu.y, zIndex: 9999 }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => startEditing(contextMenu.moduleId)}
              className="w-full px-4 py-2.5 text-left text-sm text-slate-200 hover:bg-blue-500/20 flex items-center gap-2"
            >
              Rename
            </button>
            <button
              onClick={() => {
                onModuleDoubleClick?.(contextMenu.moduleId);
                setContextMenu(null);
              }}
              className="w-full px-4 py-2.5 text-left text-sm text-slate-200 hover:bg-blue-500/20 flex items-center gap-2"
            >
              Properties
            </button>
            <hr className="border-blue-500/20 my-1" />
            <button
              onClick={() => {
                const moduleIds = [contextMenu.moduleId];
                const newModules = modules.filter((m) => !moduleIds.includes(m.id));
                const newConnections = connections.filter(
                  (c) => !moduleIds.includes(c.sourceModuleId) && !moduleIds.includes(c.targetModuleId)
                );
                onModulesChange(newModules);
                onConnectionsChange(newConnections);
                setContextMenu(null);
              }}
              className="w-full px-4 py-2.5 text-left text-sm text-red-400 hover:bg-red-500/20 flex items-center gap-2"
            >
              Delete
            </button>
          </div>
        )}

        {/* Inline Edit Input for Module */}
        {editingModuleId && (() => {
          const module = modules.find((m) => m.id === editingModuleId);
          if (!module) return null;
          const screenX = module.x * zoom + pan.x + 10;
          const screenY = module.y * zoom + pan.y + (module.height / 2) + 5;
          return (
            <input
              type="text"
              value={editingLabel}
              onChange={(e) => setEditingLabel(e.target.value)}
              onBlur={finishEditing}
              onKeyDown={(e) => {
                if (e.key === 'Enter') finishEditing();
                if (e.key === 'Escape') { setEditingModuleId(null); setEditingLabel(''); }
              }}
              autoFocus
              className="absolute px-2 py-1 bg-slate-900/90 backdrop-blur-sm border border-blue-400 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              style={{
                left: screenX,
                top: screenY,
                width: module.width - 20,
                zIndex: 100,
              }}
            />
          );
        })()}

        {/* Inline Edit Input for Connection Label */}
        {editingConnectionId && (() => {
          const conn = connections.find((c) => c.id === editingConnectionId);
          if (!conn) return null;
          const sourceModule = modules.find(m => m.id === conn.sourceModuleId);
          const targetModule = modules.find(m => m.id === conn.targetModuleId);
          if (!sourceModule || !targetModule) return null;

          const start = getHandlePosition(sourceModule, conn.sourceHandle || 'bottom');
          const end = getHandlePosition(targetModule, conn.targetHandle || 'top');
          const bendPoints = conn.bendPoints || [];
          const allPoints = [start, ...bendPoints, end];
          const midpoint = getMidpoint(allPoints);

          const screenX = midpoint.x * zoom + pan.x - 50;
          const screenY = midpoint.y * zoom + pan.y - 12;

          return (
            <input
              type="text"
              value={editingConnectionLabel}
              onChange={(e) => setEditingConnectionLabel(e.target.value)}
              onBlur={finishConnectionLabelEdit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') finishConnectionLabelEdit();
                if (e.key === 'Escape') { setEditingConnectionId(null); setEditingConnectionLabel(''); }
              }}
              placeholder="e.g., HTTP 200, success..."
              autoFocus
              className="absolute px-2 py-1 bg-slate-900 backdrop-blur-sm border-2 border-cyan-400 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
              style={{
                left: screenX,
                top: screenY,
                width: 100,
                zIndex: 100,
              }}
            />
          );
        })()}
      </div>

      {contextMenu && (
        <div className="fixed inset-0" style={{ zIndex: 9998 }} onClick={() => setContextMenu(null)} />
      )}
    </div>
  );
}
