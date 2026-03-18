'use client';

import React, { useState } from 'react';
import { Plus, Eye, EyeOff, Settings, Trash2, ChevronDown, ChevronRight, LayoutGrid, Layers } from 'lucide-react';
import { SpatialView, ViewOptions } from '@/types/spatial';

interface ViewsPanelProps {
  views: SpatialView[];
  activeViewId: string | null;
  onViewSelect: (viewId: string) => void;
  onViewCreate: () => void;
  onViewDelete: (viewId: string) => void;
  onViewOptionsChange: (viewId: string, options: ViewOptions) => void;
}

const DEFAULT_OPTIONS: ViewOptions = {
  showModules: true,
  showViews: false,
  makePartOfShowAll: true,
  includeInContext: false,
  isHighLevel: false,
};

function ViewOptionsPanel({
  view,
  onOptionsChange,
}: {
  view: SpatialView;
  onOptionsChange: (options: ViewOptions) => void;
}) {
  const options = view.options || DEFAULT_OPTIONS;

  return (
    <div className="pl-8 py-2 space-y-2 text-xs">
      <label className="flex items-center gap-2 cursor-pointer hover:text-cyan-400">
        <input
          type="checkbox"
          checked={options.showModules}
          onChange={(e) => onOptionsChange({ ...options, showModules: e.target.checked })}
          className="rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500/30"
        />
        <span>Show Modules</span>
      </label>
      <label className="flex items-center gap-2 cursor-pointer hover:text-cyan-400">
        <input
          type="checkbox"
          checked={options.showViews}
          onChange={(e) => onOptionsChange({ ...options, showViews: e.target.checked })}
          className="rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500/30"
        />
        <span>Show Views</span>
      </label>
      <label className="flex items-center gap-2 cursor-pointer hover:text-cyan-400">
        <input
          type="checkbox"
          checked={options.makePartOfShowAll}
          onChange={(e) => onOptionsChange({ ...options, makePartOfShowAll: e.target.checked })}
          className="rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500/30"
        />
        <span>Part of Show All</span>
      </label>
      <label className="flex items-center gap-2 cursor-pointer hover:text-cyan-400">
        <input
          type="checkbox"
          checked={options.isHighLevel}
          onChange={(e) => onOptionsChange({ ...options, isHighLevel: e.target.checked })}
          className="rounded border-slate-600 bg-slate-800 text-cyan-500 focus:ring-cyan-500/30"
        />
        <span>High Level (AI Export)</span>
      </label>
    </div>
  );
}

export default function ViewsPanel({
  views,
  activeViewId,
  onViewSelect,
  onViewCreate,
  onViewDelete,
  onViewOptionsChange,
}: ViewsPanelProps) {
  const [expandedView, setExpandedView] = useState<string | null>(null);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between p-3 border-b border-blue-500/20">
        <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">Views</h3>
        <button
          onClick={onViewCreate}
          className="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors"
          title="Create new view"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {views.map((view) => {
          const isActive = view.id === activeViewId;
          const isExpanded = expandedView === view.id;

          return (
            <div key={view.id}>
              <div
                className={`flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-blue-500/20 border border-blue-500/40'
                    : 'hover:bg-blue-500/10 border border-transparent'
                }`}
              >
                <button
                  onClick={() => setExpandedView(isExpanded ? null : view.id)}
                  className="text-slate-500 hover:text-slate-300"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4" />
                  ) : (
                    <ChevronRight className="w-4 h-4" />
                  )}
                </button>

                <button
                  onClick={() => onViewSelect(view.id)}
                  className="flex-1 text-left"
                >
                  <div className={`flex items-center gap-1.5 text-sm font-medium ${isActive ? 'text-cyan-400' : 'text-slate-200'}`}>
                    {view.type === 'highLevel' && <LayoutGrid className="w-3 h-3 text-purple-400" />}
                    {view.name}
                  </div>
                  <div className="text-xs text-slate-500">
                    {view.modules.length} modules
                    {view.type === 'highLevel' && ' • High Level'}
                  </div>
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onViewDelete(view.id);
                  }}
                  className="p-1 text-slate-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Delete view"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>

              {isExpanded && (
                <ViewOptionsPanel
                  view={view}
                  onOptionsChange={(options) => onViewOptionsChange(view.id, options)}
                />
              )}
            </div>
          );
        })}

        {views.length === 0 && (
          <div className="text-center text-slate-500 py-8">
            <p className="text-sm">No views yet</p>
            <button
              onClick={onViewCreate}
              className="mt-2 text-cyan-400 hover:text-cyan-300 text-sm"
            >
              Create your first view
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
