'use client';

import React, { useState, useMemo } from 'react';
import {
  Brain, Copy, Download, Check, ChevronDown, ChevronRight,
  Layers, FileCode, Eye, Sparkles
} from 'lucide-react';
import { SpatialProject, SpatialView, Feature } from '@/types/spatial';
import { exportForAIContext } from '@/utils/xmlExport';

interface ContextPanelProps {
  project: SpatialProject;
  selectedFeatureId?: string | null;
}

export default function ContextPanel({
  project,
  selectedFeatureId,
}: ContextPanelProps) {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [includeViews, setIncludeViews] = useState<Set<string>>(
    new Set(project.views.filter(v => v.options?.includeInContext || v.options?.isHighLevel || v.type === 'highLevel').map(v => v.id))
  );

  // Get selected feature's modules if any
  const selectedFeature = project.features.find(f => f.id === selectedFeatureId);

  // Generate context XML
  const contextXml = useMemo(() => {
    const moduleIds = selectedFeature?.modules;
    return exportForAIContext(project, moduleIds);
  }, [project, selectedFeature]);

  // Stats
  const stats = useMemo(() => {
    const includedViews = project.views.filter(v => includeViews.has(v.id));
    const moduleCount = includedViews.reduce((acc, v) => acc + v.modules.length, 0);
    const connectionCount = includedViews.reduce((acc, v) => acc + v.connections.length, 0);
    return {
      views: includedViews.length,
      modules: moduleCount,
      connections: connectionCount,
      chars: contextXml.length,
    };
  }, [project, includeViews, contextXml]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(contextXml);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([contextXml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix = selectedFeature ? `-${selectedFeature.name.toLowerCase().replace(/\s+/g, '-')}` : '';
    a.download = `ai-context${suffix}.xml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleView = (viewId: string) => {
    setIncludeViews(prev => {
      const next = new Set(prev);
      if (next.has(viewId)) {
        next.delete(viewId);
      } else {
        next.add(viewId);
      }
      return next;
    });
  };

  // Group views by type for better organization
  const highLevelViews = project.views.filter(v =>
    v.type === 'highLevel' || v.type === 'systemOverview' || v.options?.includeInContext
  );
  const otherViews = project.views.filter(v =>
    v.type !== 'highLevel' && v.type !== 'systemOverview' && !v.options?.includeInContext
  );

  return (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-slate-700">
        <div className="flex items-center gap-2 mb-3">
          <Brain className="w-5 h-5 text-purple-400" />
          <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
            AI Context
          </h3>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-4 gap-2 mb-3">
          <div className="text-center p-2 bg-slate-800/50 rounded-lg">
            <div className="text-lg font-bold text-purple-400">{stats.views}</div>
            <div className="text-xs text-slate-500">Views</div>
          </div>
          <div className="text-center p-2 bg-slate-800/50 rounded-lg">
            <div className="text-lg font-bold text-cyan-400">{stats.modules}</div>
            <div className="text-xs text-slate-500">Modules</div>
          </div>
          <div className="text-center p-2 bg-slate-800/50 rounded-lg">
            <div className="text-lg font-bold text-amber-400">{stats.connections}</div>
            <div className="text-xs text-slate-500">Links</div>
          </div>
          <div className="text-center p-2 bg-slate-800/50 rounded-lg">
            <div className="text-lg font-bold text-green-400">{Math.round(stats.chars / 1000)}k</div>
            <div className="text-xs text-slate-500">Chars</div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex gap-2">
          <button
            onClick={handleCopy}
            className={`flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
              copied
                ? 'bg-green-600 text-white'
                : 'bg-purple-600 hover:bg-purple-500 text-white'
            }`}
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied!' : 'Copy to Clipboard'}
          </button>
          <button
            onClick={handleDownload}
            className="p-2 bg-slate-700 hover:bg-slate-600 rounded-lg transition-colors"
            title="Download XML"
          >
            <Download className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Selected feature info */}
      {selectedFeature && (
        <div className="p-3 bg-purple-500/10 border-b border-purple-500/30">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-purple-400" />
            <span className="text-sm text-purple-300">
              Filtered: <strong>{selectedFeature.name}</strong>
            </span>
          </div>
          <p className="text-xs text-purple-400/70 mt-1">
            Context includes only modules from this feature
          </p>
        </div>
      )}

      {/* View selection */}
      <div className="flex-1 overflow-y-auto p-2">
        <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider px-2 py-1">
          Include in Context
        </div>

        {/* High-level views */}
        {highLevelViews.length > 0 && (
          <div className="mb-3">
            <div className="flex items-center gap-1 px-2 py-1 text-xs text-slate-400">
              <Layers className="w-3 h-3" />
              High Level Views
            </div>
            {highLevelViews.map((view) => (
              <label
                key={view.id}
                className="flex items-center gap-2 px-2 py-1.5 hover:bg-slate-800/50 rounded cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={includeViews.has(view.id)}
                  onChange={() => toggleView(view.id)}
                  className="rounded border-slate-600 bg-slate-800 text-purple-500 focus:ring-purple-500/30"
                />
                <span className="text-sm text-slate-300 truncate">{view.name}</span>
                <span className="ml-auto text-xs text-slate-500">
                  {view.modules.length} modules
                </span>
              </label>
            ))}
          </div>
        )}

        {/* Other views */}
        {otherViews.length > 0 && (
          <div>
            <div className="flex items-center gap-1 px-2 py-1 text-xs text-slate-400">
              <Eye className="w-3 h-3" />
              Other Views
            </div>
            {otherViews.map((view) => (
              <label
                key={view.id}
                className="flex items-center gap-2 px-2 py-1.5 hover:bg-slate-800/50 rounded cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={includeViews.has(view.id)}
                  onChange={() => toggleView(view.id)}
                  className="rounded border-slate-600 bg-slate-800 text-purple-500 focus:ring-purple-500/30"
                />
                <span className="text-sm text-slate-300 truncate">{view.name}</span>
                <span className="ml-auto text-xs text-slate-500">
                  {view.modules.length} modules
                </span>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Preview toggle */}
      <div className="border-t border-slate-700">
        <button
          onClick={() => setShowPreview(!showPreview)}
          className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-400 hover:text-slate-300 hover:bg-slate-800/50 transition-colors"
        >
          {showPreview ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <FileCode className="w-4 h-4" />
          Preview XML
        </button>
        {showPreview && (
          <div className="max-h-64 overflow-auto bg-slate-900 border-t border-slate-700">
            <pre className="p-3 text-xs text-slate-400 whitespace-pre-wrap font-mono">
              {contextXml.substring(0, 2000)}
              {contextXml.length > 2000 && '\n... (truncated)'}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
