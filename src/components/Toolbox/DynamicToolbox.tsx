'use client';

import React, { useState } from 'react';
import {
  ChevronDown, ChevronRight, Server, Database, Monitor, Zap,
  ListOrdered, HardDrive, Globe, FileText, Box, LayoutTemplate, Link,
  Cog, Route, Clock, Table, FileCode, FolderOpen, Package, Cloud,
  Layers, Layout, Filter, ArrowUpDown, Grid3X3, FormInput, Square,
  GitBranch, Brain, ScrollText, FileQuestion, Shield, Key, KeyRound,
  Github, Linkedin, Chrome, Terminal
} from 'lucide-react';
import { ToolboxCategory, ToolboxModule } from '@/types/spatial';

interface DynamicToolboxProps {
  categories: ToolboxCategory[];
}

// Icon mapping
const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Server, Database, Monitor, Zap, ListOrdered, HardDrive, Globe,
  FileText, Box, LayoutTemplate, Link, Cog, Route, Clock, Table,
  FileCode, FolderOpen, Package, Cloud, Layers, Layout, Filter,
  ArrowUpDown, Grid3X3, FormInput, Square, GitBranch, Brain, ScrollText, FileQuestion,
  Shield, Key, KeyRound, Github, Linkedin, Chrome, Terminal
};

function ToolboxItem({ module }: { module: ToolboxModule }) {
  const handleDragStart = (e: React.DragEvent) => {
    e.dataTransfer.setData('application/json', JSON.stringify(module));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const IconComponent = ICON_MAP[module.icon] || Box;

  return (
    <div
      draggable
      onDragStart={handleDragStart}
      className="flex items-center gap-2 px-3 py-2 rounded-lg cursor-grab hover:bg-blue-500/20 transition-colors group"
      style={{ borderLeft: `3px solid ${module.defaultColor}` }}
    >
      <div
        className="w-8 h-8 rounded-lg flex items-center justify-center"
        style={{ backgroundColor: `${module.defaultColor}20` }}
      >
        <div style={{ color: module.defaultColor }}>
          <IconComponent className="w-4 h-4" />
        </div>
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-slate-200 truncate">{module.name}</div>
        {module.description && (
          <div className="text-xs text-slate-500 truncate">{module.description}</div>
        )}
      </div>
    </div>
  );
}

function CategorySection({ category }: { category: ToolboxCategory }) {
  const [isExpanded, setIsExpanded] = useState(true);
  const CategoryIcon = ICON_MAP[category.icon] || Layers;

  return (
    <div className="mb-2">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-blue-500/10 rounded-lg transition-colors"
      >
        {isExpanded ? (
          <ChevronDown className="w-4 h-4 text-slate-500" />
        ) : (
          <ChevronRight className="w-4 h-4 text-slate-500" />
        )}
        <div style={{ color: category.color }}>
          <CategoryIcon className="w-4 h-4" />
        </div>
        <span className="text-sm font-semibold text-slate-300">{category.name}</span>
        <span className="ml-auto text-xs text-slate-600">{category.modules.length}</span>
      </button>

      {isExpanded && (
        <div className="ml-2 mt-1 space-y-1">
          {category.modules.map((module) => (
            <ToolboxItem key={module.techType} module={module} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function DynamicToolbox({ categories }: DynamicToolboxProps) {
  const [searchTerm, setSearchTerm] = useState('');

  // Filter modules by search term
  const filteredCategories = categories.map((category) => ({
    ...category,
    modules: category.modules.filter(
      (m) =>
        m.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        m.techType.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (m.description?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false)
    ),
  })).filter((category) => category.modules.length > 0);

  return (
    <div className="flex flex-col h-full bg-slate-900/80 border-r border-blue-500/30">
      <div className="p-3 border-b border-blue-500/20">
        <h2 className="text-sm font-bold text-slate-300 uppercase tracking-wider mb-3">Toolbox</h2>
        <input
          type="text"
          placeholder="Search modules..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full px-3 py-2 bg-slate-800/50 border border-blue-500/30 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        />
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {filteredCategories.length > 0 ? (
          filteredCategories.map((category) => (
            <CategorySection key={category.name} category={category} />
          ))
        ) : (
          <div className="text-center text-slate-500 py-8">
            <p className="text-sm">No modules found</p>
          </div>
        )}
      </div>

      <div className="p-3 border-t border-blue-500/20 text-xs text-slate-500">
        <p>Drag modules onto the canvas</p>
      </div>
    </div>
  );
}
