'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Save, FolderOpen, Download, Upload, RefreshCw, Layers, ChevronLeft, ChevronRight, PanelLeftClose, PanelRightClose, FileCode, FileJson, ArrowLeft, LayoutGrid } from 'lucide-react';
import { exportProjectToXml, exportViewToXml, exportForAIContext } from '@/utils/xmlExport';
import SpatialCanvas from './Canvas/SpatialCanvas';
import DynamicToolbox from './Toolbox/DynamicToolbox';
import ViewsPanel from './Panels/ViewsPanel';
import FeaturesPanel from './Panels/FeaturesPanel';
import {
  SpatialProject,
  SpatialView,
  SpatialModule,
  Connection,
  Feature,
  ToolboxModule,
  ToolboxCategory,
  ViewOptions,
  DEFAULT_MODULE_WIDTH,
  DEFAULT_MODULE_HEIGHT,
  CANVAS_SETTINGS,
} from '@/types/spatial';
import demoProject from '@/config/demo-data.json';

const STORAGE_KEY = 'spatial-views-project';
const DEMO_LOADED_KEY = 'spatial-views-demo-loaded';

export default function SpatialBuilder() {
  const [project, setProject] = useState<SpatialProject | null>(null);
  const [toolboxCategories, setToolboxCategories] = useState<ToolboxCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>(null);
  const [rightPanel, setRightPanel] = useState<'views' | 'features'>('views');
  const [leftPanelCollapsed, setLeftPanelCollapsed] = useState(false);
  const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false);

  // Load toolbox from API
  useEffect(() => {
    async function loadToolbox() {
      try {
        const response = await fetch('/api/toolbox');
        const data = await response.json();
        setToolboxCategories(data.categories || []);
      } catch (error) {
        console.error('Failed to load toolbox:', error);
      }
    }
    loadToolbox();
  }, []);

  // Load project from localStorage or use demo
  useEffect(() => {
    const savedProject = localStorage.getItem(STORAGE_KEY);
    if (savedProject) {
      try {
        const parsed = JSON.parse(savedProject) as SpatialProject;
        setProject(parsed);
      } catch {
        setProject(demoProject as unknown as SpatialProject);
      }
    } else {
      setProject(demoProject as unknown as SpatialProject);
    }
    setLoading(false);
  }, []);

  // Auto-save to localStorage
  useEffect(() => {
    if (project) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    }
  }, [project]);

  // Get current view
  const currentView = project?.views.find((v) => v.id === project.activeViewId) || project?.views[0];

  // Update modules in current view
  const handleModulesChange = useCallback((modules: SpatialModule[]) => {
    if (!project || !currentView) return;
    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        views: prev.views.map((v) =>
          v.id === currentView.id ? { ...v, modules, updatedAt: new Date().toISOString() } : v
        ),
        updatedAt: new Date().toISOString(),
      };
    });
  }, [project, currentView]);

  // Update connections in current view
  const handleConnectionsChange = useCallback((connections: Connection[]) => {
    if (!project || !currentView) return;
    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        views: prev.views.map((v) =>
          v.id === currentView.id ? { ...v, connections, updatedAt: new Date().toISOString() } : v
        ),
        updatedAt: new Date().toISOString(),
      };
    });
  }, [project, currentView]);

  // Handle module drop from toolbox
  const handleModuleDrop = useCallback((toolboxModule: ToolboxModule, x: number, y: number) => {
    if (!project || !currentView) return;

    const snappedX = Math.round(x / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize;
    const snappedY = Math.round(y / CANVAS_SETTINGS.gridSize) * CANVAS_SETTINGS.gridSize;

    const newModule: SpatialModule = {
      id: `module-${uuidv4().slice(0, 8)}`,
      type: toolboxModule.techType,
      name: toolboxModule.name,
      x: snappedX,
      y: snappedY,
      width: DEFAULT_MODULE_WIDTH,
      height: DEFAULT_MODULE_HEIGHT,
      color: toolboxModule.defaultColor,
      properties: {
        label: toolboxModule.name,
        icon: toolboxModule.icon,
        description: toolboxModule.description,
      },
    };

    handleModulesChange([...currentView.modules, newModule]);
    setSelectedModuleId(newModule.id);
  }, [project, currentView, handleModulesChange]);

  // Handle module rename
  const handleModuleRename = useCallback((moduleId: string, newLabel: string) => {
    if (!currentView) return;
    const newModules = currentView.modules.map((m) =>
      m.id === moduleId
        ? { ...m, properties: { ...m.properties, label: newLabel } }
        : m
    );
    handleModulesChange(newModules);
  }, [currentView, handleModulesChange]);

  // Create new view
  const handleViewCreate = useCallback(() => {
    if (!project) return;
    const newView: SpatialView = {
      id: `view-${uuidv4().slice(0, 8)}`,
      name: `New View ${project.views.length + 1}`,
      description: '',
      modules: [],
      connections: [],
      options: {
        showModules: true,
        showViews: false,
        makePartOfShowAll: true,
        includeInContext: false,
        isHighLevel: false,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        views: [...prev.views, newView],
        activeViewId: newView.id,
        updatedAt: new Date().toISOString(),
      };
    });
  }, [project]);

  // Select view
  const handleViewSelect = useCallback((viewId: string) => {
    setProject((prev) => {
      if (!prev) return prev;
      return { ...prev, activeViewId: viewId };
    });
    setSelectedModuleId(null);
  }, []);

  // Handle module double-click (navigate to linked view for View Modules)
  const handleModuleDoubleClick = useCallback((moduleId: string) => {
    if (!currentView) return;
    const module = currentView.modules.find(m => m.id === moduleId);
    if (!module) return;

    // If it's a View Module with a linked view, navigate to it
    if (module.type === 'viewModule' && module.linkedViewId) {
      const linkedView = project?.views.find(v => v.id === module.linkedViewId);
      if (linkedView) {
        handleViewSelect(linkedView.id);
      }
    }
  }, [currentView, project, handleViewSelect]);

  // Get high level view (for back navigation)
  const highLevelView = project?.views.find(v => v.type === 'highLevel');
  const isInDetailView = currentView && currentView.type !== 'highLevel' && highLevelView;

  // Delete view
  const handleViewDelete = useCallback((viewId: string) => {
    if (!project || project.views.length <= 1) return;
    setProject((prev) => {
      if (!prev) return prev;
      const newViews = prev.views.filter((v) => v.id !== viewId);
      return {
        ...prev,
        views: newViews,
        activeViewId: prev.activeViewId === viewId ? newViews[0].id : prev.activeViewId,
        updatedAt: new Date().toISOString(),
      };
    });
  }, [project]);

  // Update view options
  const handleViewOptionsChange = useCallback((viewId: string, options: ViewOptions) => {
    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        views: prev.views.map((v) =>
          v.id === viewId ? { ...v, options, updatedAt: new Date().toISOString() } : v
        ),
        updatedAt: new Date().toISOString(),
      };
    });
  }, []);

  // Create feature
  const handleFeatureCreate = useCallback(() => {
    if (!project) return;
    const newFeature: Feature = {
      id: `feature-${uuidv4().slice(0, 8)}`,
      name: `New Feature ${project.features.length + 1}`,
      description: '',
      modules: [],
      status: 'planned',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        features: [...prev.features, newFeature],
        updatedAt: new Date().toISOString(),
      };
    });
    setSelectedFeatureId(newFeature.id);
  }, [project]);

  // Create feature from selected modules (lasso selection)
  const handleCreateFeatureFromModules = useCallback((moduleIds: string[]) => {
    if (!project || !currentView) return;

    // Get module names for feature name
    const moduleNames = currentView.modules
      .filter(m => moduleIds.includes(m.id))
      .map(m => m.properties.label || m.name)
      .slice(0, 3);

    const featureName = moduleNames.length > 0
      ? `Feature: ${moduleNames.join(', ')}${moduleIds.length > 3 ? '...' : ''}`
      : `New Feature ${project.features.length + 1}`;

    const newFeature: Feature = {
      id: `feature-${uuidv4().slice(0, 8)}`,
      name: featureName,
      description: `Feature created from ${moduleIds.length} modules`,
      viewId: currentView.id,
      modules: moduleIds,
      status: 'planned',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        features: [...prev.features, newFeature],
        updatedAt: new Date().toISOString(),
      };
    });
    setSelectedFeatureId(newFeature.id);
    setRightPanel('features');
  }, [project, currentView]);

  // Create ticket from selected modules (placeholder - shows alert for now)
  const handleCreateTicketFromModules = useCallback((moduleIds: string[]) => {
    if (!currentView) return;

    const moduleNames = currentView.modules
      .filter(m => moduleIds.includes(m.id))
      .map(m => m.properties.label || m.name);

    // For now, just show what would be created
    alert(`Create Ticket:\n\nModules (${moduleIds.length}):\n- ${moduleNames.join('\n- ')}\n\n(Ticket system integration coming soon)`);
  }, [currentView]);

  // Delete feature
  const handleFeatureDelete = useCallback((featureId: string) => {
    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        features: prev.features.filter((f) => f.id !== featureId),
        updatedAt: new Date().toISOString(),
      };
    });
    if (selectedFeatureId === featureId) {
      setSelectedFeatureId(null);
    }
  }, [selectedFeatureId]);

  // Update feature status
  const handleFeatureStatusChange = useCallback((featureId: string, status: Feature['status']) => {
    setProject((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        features: prev.features.map((f) =>
          f.id === featureId ? { ...f, status, updatedAt: new Date().toISOString() } : f
        ),
        updatedAt: new Date().toISOString(),
      };
    });
  }, []);

  // Reset to demo project
  const handleReset = useCallback(() => {
    if (confirm('Reset to demo project? This will lose all your changes.')) {
      setProject(demoProject as unknown as SpatialProject);
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  // Export project
  const handleExport = useCallback(() => {
    if (!project) return;
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/\s+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [project]);

  // Import project
  const handleImport = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const imported = JSON.parse(e.target?.result as string) as SpatialProject;
          setProject(imported);
        } catch {
          alert('Invalid project file');
        }
      };
      reader.readAsText(file);
    };
    input.click();
  }, []);

  // Export project as XML
  const handleExportXml = useCallback(() => {
    if (!project) return;
    const xml = exportProjectToXml(project, true);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/\s+/g, '-')}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  }, [project]);

  // Export current view as XML
  const handleExportViewXml = useCallback(() => {
    if (!currentView) return;
    const xml = exportViewToXml(currentView, true);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentView.name.toLowerCase().replace(/\s+/g, '-')}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  }, [currentView]);

  // Export for AI context (minimal, focused)
  const handleExportAIContext = useCallback(() => {
    if (!project) return;
    // If feature is selected, export only its modules
    const feature = project.features.find(f => f.id === selectedFeatureId);
    const moduleIds = feature?.modules;
    const xml = exportForAIContext(project, moduleIds);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix = feature ? `-${feature.name.toLowerCase().replace(/\s+/g, '-')}` : '';
    a.download = `ai-context${suffix}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  }, [project, selectedFeatureId]);

  if (loading) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-950">
        <div className="text-cyan-400 text-lg">Loading Spatial Views Builder...</div>
      </div>
    );
  }

  if (!project || !currentView) {
    return (
      <div className="h-screen flex items-center justify-center bg-slate-950">
        <div className="text-red-400 text-lg">Failed to load project</div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-slate-950 text-white">
      {/* Demo Banner */}
      <div className="bg-gradient-to-r from-[#1c3990] to-[#3b82f6] px-4 py-2 flex items-center justify-center gap-4">
        <span className="text-white/80 text-sm">You're using the free open source demo of Spatial Views</span>
        <a
          href="https://hotchilli.ai/demo"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-4 py-1.5 bg-white hover:bg-white/90 rounded-full text-[#1c3990] text-sm font-medium transition-colors"
        >
          Try Pro
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
          </svg>
        </a>
        <a
          href="https://hotchilli.ai/waitlist"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 px-4 py-1.5 bg-white/20 hover:bg-white/30 border border-white/30 rounded-full text-white text-sm font-medium transition-colors"
        >
          Join Wait List
        </a>
      </div>

      {/* Header */}
      <header className="flex items-center justify-between px-4 py-2 bg-slate-900/80 border-b border-blue-500/30">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-6 h-6 text-cyan-400" />
            <h1 className="text-lg font-bold text-slate-200">Spatial Views</h1>
          </div>
          <span className="text-slate-500">|</span>
          <span className="text-sm text-slate-400">{project.name}</span>
          {/* Back button when in detail view */}
          {isInDetailView && (
            <button
              onClick={() => handleViewSelect(highLevelView!.id)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-cyan-600/20 hover:bg-cyan-600/40 border border-cyan-500/50 rounded-lg text-sm text-cyan-300 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Overview
            </button>
          )}

          {/* View type badge */}
          {currentView.type === 'highLevel' && (
            <span className="flex items-center gap-1.5 px-2 py-1 bg-purple-600/20 border border-purple-500/30 rounded-lg text-xs text-purple-300">
              <LayoutGrid className="w-3 h-3" />
              High Level View
            </span>
          )}

          <select
            value={currentView.id}
            onChange={(e) => handleViewSelect(e.target.value)}
            className="ml-4 px-3 py-1.5 bg-slate-800/50 border border-blue-500/30 rounded-lg text-sm text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            {project.views.map((view) => (
              <option key={view.id} value={view.id}>
                {view.type === 'highLevel' ? '📊 ' : ''}{view.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={handleReset}
            className="p-2 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors"
            title="Reset to Demo"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            onClick={handleImport}
            className="p-2 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors"
            title="Import Project (JSON)"
          >
            <Upload className="w-4 h-4" />
          </button>
          <div className="h-4 w-px bg-slate-700 mx-1" />
          <button
            onClick={handleExport}
            className="p-2 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors"
            title="Export Project (JSON)"
          >
            <FileJson className="w-4 h-4" />
          </button>
          <button
            onClick={handleExportXml}
            className="p-2 text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/20 rounded-lg transition-colors"
            title="Export Project (XML)"
          >
            <FileCode className="w-4 h-4" />
          </button>
          <button
            onClick={handleExportViewXml}
            className="px-2 py-1 text-xs text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/20 rounded-lg transition-colors border border-slate-700 hover:border-emerald-500/50"
            title="Export Current View (XML)"
          >
            View XML
          </button>
          <button
            onClick={handleExportAIContext}
            className="px-2 py-1 text-xs text-slate-400 hover:text-purple-400 hover:bg-purple-500/20 rounded-lg transition-colors border border-slate-700 hover:border-purple-500/50"
            title="Export AI Context (XML) - Select a feature first for focused export"
          >
            AI Context
          </button>
        </div>
      </header>

      {/* Main content */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left Panel - Toolbox */}
        <div
          className={`flex-shrink-0 transition-all duration-300 ease-in-out ${
            leftPanelCollapsed ? 'w-0' : 'w-64'
          }`}
          style={{ overflow: 'hidden' }}
        >
          <div className="w-64 h-full">
            <DynamicToolbox categories={toolboxCategories} />
          </div>
        </div>

        {/* Left Panel Toggle Button */}
        <button
          onClick={() => setLeftPanelCollapsed(!leftPanelCollapsed)}
          className="absolute left-0 top-1/2 -translate-y-1/2 z-20 bg-slate-800/90 hover:bg-slate-700 border border-blue-500/30 rounded-r-lg p-1.5 transition-all duration-300 ease-in-out"
          style={{ left: leftPanelCollapsed ? 0 : '256px' }}
          title={leftPanelCollapsed ? 'Show Toolbox' : 'Hide Toolbox'}
        >
          {leftPanelCollapsed ? (
            <ChevronRight className="w-4 h-4 text-cyan-400" />
          ) : (
            <ChevronLeft className="w-4 h-4 text-cyan-400" />
          )}
        </button>

        {/* Canvas */}
        <div className="flex-1 h-full min-h-0">
          <SpatialCanvas
            modules={currentView.modules}
            connections={currentView.connections}
            selectedModuleId={selectedModuleId}
            onModulesChange={handleModulesChange}
            onConnectionsChange={handleConnectionsChange}
            onModuleSelect={setSelectedModuleId}
            onModuleDrop={handleModuleDrop}
            onModuleDoubleClick={handleModuleDoubleClick}
            onModuleRename={handleModuleRename}
            onCreateFeature={handleCreateFeatureFromModules}
            onCreateTicket={handleCreateTicketFromModules}
          />
        </div>

        {/* Right Panel Toggle Button */}
        <button
          onClick={() => setRightPanelCollapsed(!rightPanelCollapsed)}
          className="absolute top-1/2 -translate-y-1/2 z-20 bg-slate-800/90 hover:bg-slate-700 border border-blue-500/30 rounded-l-lg p-1.5 transition-all duration-300 ease-in-out"
          style={{ right: rightPanelCollapsed ? 0 : '288px' }}
          title={rightPanelCollapsed ? 'Show Panel' : 'Hide Panel'}
        >
          {rightPanelCollapsed ? (
            <ChevronLeft className="w-4 h-4 text-cyan-400" />
          ) : (
            <ChevronRight className="w-4 h-4 text-cyan-400" />
          )}
        </button>

        {/* Right Panel - Views/Features/Gaps/Tickets/Context */}
        <div
          className={`flex-shrink-0 bg-slate-900/80 border-l border-blue-500/30 flex flex-col transition-all duration-300 ease-in-out ${
            rightPanelCollapsed ? 'w-0' : 'w-72'
          }`}
          style={{ overflow: 'hidden' }}
        >
          <div className="w-72 h-full flex flex-col">
            {/* Panel tabs - two rows for better organization */}
            <div className="border-b border-blue-500/20">
              {/* First row: Views & Features */}
              <div className="flex">
                <button
                  onClick={() => setRightPanel('views')}
                  className={`flex-1 px-3 py-2 text-xs font-medium transition-colors ${
                    rightPanel === 'views'
                      ? 'text-cyan-400 border-b-2 border-cyan-400 bg-cyan-500/10'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Views
                </button>
                <button
                  onClick={() => setRightPanel('features')}
                  className={`flex-1 px-3 py-2 text-xs font-medium transition-colors ${
                    rightPanel === 'features'
                      ? 'text-cyan-400 border-b-2 border-cyan-400 bg-cyan-500/10'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Features
                </button>
              </div>
            </div>

            {/* Panel content */}
            <div className="flex-1 overflow-hidden">
              {rightPanel === 'views' ? (
                <ViewsPanel
                  views={project.views}
                  activeViewId={project.activeViewId || null}
                  onViewSelect={handleViewSelect}
                  onViewCreate={handleViewCreate}
                  onViewDelete={handleViewDelete}
                  onViewOptionsChange={handleViewOptionsChange}
                />
              ) : rightPanel === 'features' ? (
                <FeaturesPanel
                  features={project.features}
                  onFeatureCreate={handleFeatureCreate}
                  onFeatureDelete={handleFeatureDelete}
                  onFeatureStatusChange={handleFeatureStatusChange}
                  onFeatureSelect={setSelectedFeatureId}
                  selectedFeatureId={selectedFeatureId}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
