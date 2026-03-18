'use client';

import React, { useState } from 'react';
import { Plus, AlertCircle, Lightbulb, HelpCircle, Check, X, Trash2 } from 'lucide-react';
import { GapItem } from '@/types/spatial';

interface GapsPanelProps {
  gaps: GapItem[];
  onGapCreate: (text: string, type: GapItem['type']) => void;
  onGapStatusChange: (gapId: string, status: GapItem['status']) => void;
  onGapDelete: (gapId: string) => void;
}

const TYPE_CONFIG = {
  gap: { icon: HelpCircle, color: 'text-amber-400', bg: 'bg-amber-500/20', label: 'Gap' },
  bug: { icon: AlertCircle, color: 'text-red-400', bg: 'bg-red-500/20', label: 'Bug' },
  idea: { icon: Lightbulb, color: 'text-purple-400', bg: 'bg-purple-500/20', label: 'Idea' },
};

const STATUS_CONFIG = {
  pending: { color: 'text-slate-400', bg: 'bg-slate-500/20' },
  approved: { color: 'text-green-400', bg: 'bg-green-500/20' },
  rejected: { color: 'text-red-400', bg: 'bg-red-500/20' },
};

export default function GapsPanel({
  gaps,
  onGapCreate,
  onGapStatusChange,
  onGapDelete,
}: GapsPanelProps) {
  const [newGapText, setNewGapText] = useState('');
  const [newGapType, setNewGapType] = useState<GapItem['type']>('gap');
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved'>('all');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newGapText.trim()) {
      onGapCreate(newGapText.trim(), newGapType);
      setNewGapText('');
    }
  };

  const filteredGaps = gaps.filter((gap) => {
    if (filter === 'all') return gap.status !== 'rejected';
    return gap.status === filter;
  });

  const pendingCount = gaps.filter((g) => g.status === 'pending').length;
  const approvedCount = gaps.filter((g) => g.status === 'approved').length;

  return (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-slate-700">
        <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider mb-3">
          Gaps & Ideas
        </h3>

        {/* Quick add form */}
        <form onSubmit={handleSubmit} className="space-y-2">
          <div className="flex gap-1">
            {(['gap', 'bug', 'idea'] as const).map((type) => {
              const config = TYPE_CONFIG[type];
              const Icon = config.icon;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => setNewGapType(type)}
                  className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-xs transition-colors ${
                    newGapType === type
                      ? `${config.bg} ${config.color} border border-current`
                      : 'bg-slate-800 text-slate-400 hover:text-slate-300'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {config.label}
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newGapText}
              onChange={(e) => setNewGapText(e.target.value)}
              placeholder="Describe the gap, bug, or idea..."
              className="flex-1 px-3 py-2 text-sm bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={!newGapText.trim()}
              className="p-2 bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-500 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>

      {/* Filter tabs */}
      <div className="flex border-b border-slate-700">
        {[
          { key: 'all', label: 'All' },
          { key: 'pending', label: `Pending (${pendingCount})` },
          { key: 'approved', label: `Backlog (${approvedCount})` },
        ].map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilter(tab.key as any)}
            className={`flex-1 px-3 py-2 text-xs font-medium transition-colors ${
              filter === tab.key
                ? 'text-cyan-400 border-b-2 border-cyan-400'
                : 'text-slate-400 hover:text-slate-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Gaps list */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {filteredGaps.length === 0 ? (
          <div className="text-center text-slate-500 py-8 text-sm">
            No items found
          </div>
        ) : (
          filteredGaps.map((gap) => {
            const typeConfig = TYPE_CONFIG[gap.type];
            const statusConfig = STATUS_CONFIG[gap.status];
            const TypeIcon = typeConfig.icon;

            return (
              <div
                key={gap.id}
                className="group p-3 bg-slate-800/50 border border-slate-700/50 rounded-lg hover:border-slate-600 transition-colors"
              >
                <div className="flex items-start gap-2">
                  <div className={`p-1.5 rounded ${typeConfig.bg}`}>
                    <TypeIcon className={`w-3.5 h-3.5 ${typeConfig.color}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-slate-200">{gap.text}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <span className={`text-xs px-1.5 py-0.5 rounded ${statusConfig.bg} ${statusConfig.color}`}>
                        {gap.status}
                      </span>
                      <span className="text-xs text-slate-500">
                        {new Date(gap.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                {gap.status === 'pending' && (
                  <div className="flex gap-1 mt-2 pt-2 border-t border-slate-700/50">
                    <button
                      onClick={() => onGapStatusChange(gap.id, 'approved')}
                      className="flex-1 flex items-center justify-center gap-1 px-2 py-1 text-xs text-green-400 hover:bg-green-500/20 rounded transition-colors"
                    >
                      <Check className="w-3 h-3" />
                      Add to Backlog
                    </button>
                    <button
                      onClick={() => onGapStatusChange(gap.id, 'rejected')}
                      className="flex-1 flex items-center justify-center gap-1 px-2 py-1 text-xs text-red-400 hover:bg-red-500/20 rounded transition-colors"
                    >
                      <X className="w-3 h-3" />
                      Dismiss
                    </button>
                  </div>
                )}

                {gap.status !== 'pending' && (
                  <button
                    onClick={() => onGapDelete(gap.id)}
                    className="absolute top-2 right-2 p-1 text-slate-600 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
