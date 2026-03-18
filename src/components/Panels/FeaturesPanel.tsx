'use client';

import React, { useState } from 'react';
import { Plus, CheckCircle2, Clock, Circle, Trash2 } from 'lucide-react';
import { Feature } from '@/types/spatial';

interface FeaturesPanelProps {
  features: Feature[];
  onFeatureCreate: () => void;
  onFeatureDelete: (featureId: string) => void;
  onFeatureStatusChange: (featureId: string, status: Feature['status']) => void;
  onFeatureSelect: (featureId: string) => void;
  selectedFeatureId: string | null;
}

const STATUS_CONFIG = {
  planned: {
    icon: Circle,
    label: 'Planned',
    color: 'text-slate-400',
    bg: 'bg-slate-500/20',
  },
  'in-progress': {
    icon: Clock,
    label: 'In Progress',
    color: 'text-amber-400',
    bg: 'bg-amber-500/20',
  },
  done: {
    icon: CheckCircle2,
    label: 'Done',
    color: 'text-green-400',
    bg: 'bg-green-500/20',
  },
};

export default function FeaturesPanel({
  features,
  onFeatureCreate,
  onFeatureDelete,
  onFeatureStatusChange,
  onFeatureSelect,
  selectedFeatureId,
}: FeaturesPanelProps) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between p-3 border-b border-blue-500/20">
        <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">Features</h3>
        <button
          onClick={onFeatureCreate}
          className="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-blue-500/20 rounded-lg transition-colors"
          title="Create new feature"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {features.map((feature) => {
          const status = STATUS_CONFIG[feature.status];
          const StatusIcon = status.icon;
          const isSelected = feature.id === selectedFeatureId;

          return (
            <div
              key={feature.id}
              onClick={() => onFeatureSelect(feature.id)}
              className={`p-3 rounded-lg cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-blue-500/20 border border-blue-500/40'
                  : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-slate-200 truncate">
                    {feature.name}
                  </div>
                  {feature.description && (
                    <div className="text-xs text-slate-500 mt-1 line-clamp-2">
                      {feature.description}
                    </div>
                  )}
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onFeatureDelete(feature.id);
                  }}
                  className="p-1 text-slate-500 hover:text-red-400 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>

              <div className="flex items-center gap-2 mt-2">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const statuses: Feature['status'][] = ['planned', 'in-progress', 'done'];
                    const currentIndex = statuses.indexOf(feature.status);
                    const nextStatus = statuses[(currentIndex + 1) % statuses.length];
                    onFeatureStatusChange(feature.id, nextStatus);
                  }}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs ${status.bg} ${status.color}`}
                >
                  <StatusIcon className="w-3 h-3" />
                  {status.label}
                </button>
                {feature.modules.length > 0 && (
                  <span className="text-xs text-slate-500">
                    {feature.modules.length} modules
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {features.length === 0 && (
          <div className="text-center text-slate-500 py-8">
            <p className="text-sm">No features yet</p>
            <button
              onClick={onFeatureCreate}
              className="mt-2 text-cyan-400 hover:text-cyan-300 text-sm"
            >
              Create your first feature
            </button>
          </div>
        )}
      </div>

      {/* Feature Stats */}
      {features.length > 0 && (
        <div className="p-3 border-t border-blue-500/20">
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div>
              <div className="text-slate-400">{features.filter(f => f.status === 'planned').length}</div>
              <div className="text-slate-600">Planned</div>
            </div>
            <div>
              <div className="text-amber-400">{features.filter(f => f.status === 'in-progress').length}</div>
              <div className="text-slate-600">In Progress</div>
            </div>
            <div>
              <div className="text-green-400">{features.filter(f => f.status === 'done').length}</div>
              <div className="text-slate-600">Done</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
