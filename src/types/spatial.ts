// Spatial Views Builder - Type Definitions

// ============================================
// PROJECT: Top-level container
// ============================================

// Gap item for backlog TODOs - captures bugs, gaps, ideas before they become tickets
export interface GapItem {
  id: string;
  text: string;
  type: 'gap' | 'bug' | 'idea';
  status: 'pending' | 'approved' | 'rejected';
  priority?: 'low' | 'medium' | 'high';
  createdAt: string;
}

// Ticket for tracking work items
export interface Ticket {
  id: string;
  title: string;
  description?: string;
  status: 'backlog' | 'todo' | 'in-progress' | 'review' | 'done';
  priority: 'low' | 'medium' | 'high' | 'critical';
  assignee?: string;
  featureId?: string;      // Associated feature
  moduleIds?: string[];    // Associated modules
  createdAt: string;
  updatedAt: string;
}

export interface SpatialProject {
  id: string;
  name: string;
  description?: string;
  views: SpatialView[];
  features: Feature[];
  gaps?: GapItem[];        // Backlog TODOs - bugs, gaps, ideas (pre-ticket)
  tickets?: Ticket[];      // Work items / tasks
  activeViewId?: string;
  createdAt: string;
  updatedAt: string;
}

// ============================================
// VIEW: A diagram within a project
// ============================================

// View types organized by category
export const VIEW_TYPE_CATEGORIES = {
  vision: { label: 'Vision', icon: 'Sparkles', order: 1 },
  strategy: { label: 'Strategy', icon: 'Target', order: 2 },
  systemOverview: { label: 'System Overview', icon: 'LayoutGrid', order: 3, single: true },
  highLevelView: { label: 'High Level Views', icon: 'Layers', order: 4 },
  highLevelInfo: { label: 'High Level Info', icon: 'Info', order: 5 },
  rules: { label: 'Rules', icon: 'Scale', order: 6, parent: 'highLevelInfo' },
  deployments: { label: 'Deployments', icon: 'Rocket', order: 7, parent: 'highLevelInfo' },
  endpoints: { label: 'Endpoints', icon: 'Globe', order: 8 },
  functional: { label: 'Functional Views', icon: 'GitBranch', order: 9 },
  normal: { label: 'Views', icon: 'Eye', order: 10 },
} as const;

export type ViewType =
  | 'vision'
  | 'strategy'
  | 'systemOverview'
  | 'highLevelView'
  | 'highLevelInfo'
  | 'rules'
  | 'deployments'
  | 'endpoints'
  | 'functional'
  | 'normal'
  // Legacy types for backwards compatibility
  | 'highLevel'  // maps to highLevelView
  | 'hli'        // maps to highLevelInfo
  | 'helpFiles'; // maps to normal

export interface SpatialView {
  id: string;
  name: string;
  description?: string;
  type?: ViewType;            // View type (default: normal)
  modules: SpatialModule[];
  connections: Connection[];
  options?: ViewOptions;      // Optional - defaults provided
  importedViews?: string[];   // IDs of views to import (e.g., import Rules view)
  createdAt?: string;
  updatedAt?: string;
}

export interface ViewOptions {
  showModules: boolean;       // Display individual modules
  showViews: boolean;         // Display other view modules
  makePartOfShowAll: boolean; // Include in "Show All" view
  includeInContext: boolean;  // Include in AI context export
  isHighLevel?: boolean;      // Legacy: high-level AI context
}

// ============================================
// MODULE: A node on the canvas
// ============================================

// Module status for visual state indicators
export type ModuleStatus = 'new' | 'complete' | 'needs-conversation' | 'blocked';

export interface SpatialModule {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;  // User override color (hex)
  icon?: string;   // Lucide icon name
  linkedViewId?: string;  // For View Modules - links to another view
  status?: ModuleStatus;  // Visual state indicator
  properties: Record<string, any>;
}

export interface BendPoint {
  x: number;
  y: number;
}

// Line types: solid = real path, dashed = functional, dotted = data path
export type LineType = 'solid' | 'dashed' | 'dotted';

export interface Connection {
  id: string;
  sourceModuleId: string;
  sourceHandle?: HandleType;  // Default: 'bottom'
  targetModuleId: string;
  targetHandle?: HandleType;  // Default: 'top'
  bendPoints?: BendPoint[];
  lineType?: LineType;        // Default: solid
  label?: string;             // Result text shown at midpoint (e.g., "HTTP 200", "success")
}

export type HandleType = 'top' | 'right' | 'bottom' | 'left';

// ============================================
// FEATURE: A logical grouping of work
// ============================================
export interface Feature {
  id: string;
  name: string;
  description?: string;
  viewId?: string;          // Associated view
  modules: string[];        // Module IDs in this feature
  status: 'planned' | 'in-progress' | 'done';
  createdAt: string;
  updatedAt: string;
}

// ============================================
// TOOLBOX: Module definitions from YAML
// ============================================
export interface ToolboxCategory {
  name: string;
  icon: string;
  color: string;
  modules: ToolboxModule[];
}

// Property field definition for YAML-driven properties panel
export interface PropertyField {
  name: string;
  type: 'text' | 'textarea' | 'url' | 'select' | 'boolean' | 'number';
  label: string;
  placeholder?: string;
  options?: string[];  // For select type
  required?: boolean;
}

export interface ToolboxModule {
  name: string;
  techType: string;
  icon: string;
  defaultColor: string;
  shape?: 'rectangle' | 'cylinder' | 'hexagon' | 'diamond';
  description?: string;
  properties?: PropertyField[];  // YAML-defined property fields
}

export interface ToolboxConfig {
  categories: ToolboxCategory[];
}

// ============================================
// CANVAS SETTINGS
// ============================================
export const CANVAS_SETTINGS = {
  gridSize: 20,
  minZoom: 0.25,
  maxZoom: 2,
  defaultZoom: 1,
};

export const DEFAULT_MODULE_WIDTH = 160;
export const DEFAULT_MODULE_HEIGHT = 70;

// ============================================
// COLOR UTILITIES
// ============================================

// Hex color to gradient pair
export function hexToGradient(hex: string): { from: string; to: string } {
  // Darken the color for the gradient end
  const darken = (color: string, percent: number): string => {
    const num = parseInt(color.replace('#', ''), 16);
    const amt = Math.round(2.55 * percent);
    const R = (num >> 16) - amt;
    const G = ((num >> 8) & 0x00ff) - amt;
    const B = (num & 0x0000ff) - amt;
    return `#${(
      0x1000000 +
      (R < 255 ? (R < 1 ? 0 : R) : 255) * 0x10000 +
      (G < 255 ? (G < 1 ? 0 : G) : 255) * 0x100 +
      (B < 255 ? (B < 1 ? 0 : B) : 255)
    )
      .toString(16)
      .slice(1)}`;
  };

  return {
    from: hex,
    to: darken(hex, 20),
  };
}

// Predefined color palette
export const COLOR_PALETTE = [
  '#3b82f6', // blue
  '#10b981', // green
  '#8b5cf6', // purple
  '#f59e0b', // amber
  '#ef4444', // red
  '#06b6d4', // cyan
  '#ec4899', // pink
  '#6366f1', // indigo
  '#14b8a6', // teal
  '#f97316', // orange
  '#84cc16', // lime
  '#a855f7', // violet
];
