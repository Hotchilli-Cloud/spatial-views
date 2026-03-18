'use client';

import React, { useState } from 'react';
import {
  Plus, Ticket as TicketIcon, ChevronDown, ChevronRight,
  Circle, PlayCircle, Clock, CheckCircle2, Eye, Trash2,
  AlertTriangle, AlertCircle, Minus, Flag
} from 'lucide-react';
import { Ticket, Feature } from '@/types/spatial';

interface TicketsPanelProps {
  tickets: Ticket[];
  features: Feature[];
  onTicketCreate: (title: string, priority: Ticket['priority']) => void;
  onTicketStatusChange: (ticketId: string, status: Ticket['status']) => void;
  onTicketDelete: (ticketId: string) => void;
  onTicketSelect?: (ticketId: string) => void;
  selectedTicketId?: string | null;
}

const STATUS_CONFIG = {
  backlog: { icon: Circle, color: 'text-slate-400', bg: 'bg-slate-500/20', label: 'Backlog' },
  todo: { icon: Circle, color: 'text-blue-400', bg: 'bg-blue-500/20', label: 'To Do' },
  'in-progress': { icon: PlayCircle, color: 'text-amber-400', bg: 'bg-amber-500/20', label: 'In Progress' },
  review: { icon: Eye, color: 'text-purple-400', bg: 'bg-purple-500/20', label: 'Review' },
  done: { icon: CheckCircle2, color: 'text-green-400', bg: 'bg-green-500/20', label: 'Done' },
};

const PRIORITY_CONFIG = {
  low: { icon: Minus, color: 'text-slate-400', label: 'Low' },
  medium: { icon: Flag, color: 'text-blue-400', label: 'Medium' },
  high: { icon: AlertTriangle, color: 'text-amber-400', label: 'High' },
  critical: { icon: AlertCircle, color: 'text-red-400', label: 'Critical' },
};

const STATUS_ORDER: Ticket['status'][] = ['backlog', 'todo', 'in-progress', 'review', 'done'];

export default function TicketsPanel({
  tickets,
  features,
  onTicketCreate,
  onTicketStatusChange,
  onTicketDelete,
  onTicketSelect,
  selectedTicketId,
}: TicketsPanelProps) {
  const [newTicketTitle, setNewTicketTitle] = useState('');
  const [newTicketPriority, setNewTicketPriority] = useState<Ticket['priority']>('medium');
  const [expandedStatuses, setExpandedStatuses] = useState<Set<string>>(
    new Set(['todo', 'in-progress'])
  );
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('list');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newTicketTitle.trim()) {
      onTicketCreate(newTicketTitle.trim(), newTicketPriority);
      setNewTicketTitle('');
    }
  };

  const toggleStatus = (status: string) => {
    setExpandedStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(status)) {
        next.delete(status);
      } else {
        next.add(status);
      }
      return next;
    });
  };

  // Group tickets by status
  const ticketsByStatus = STATUS_ORDER.reduce((acc, status) => {
    acc[status] = tickets.filter((t) => t.status === status);
    return acc;
  }, {} as Record<string, Ticket[]>);

  const getFeatureName = (featureId?: string) => {
    if (!featureId) return null;
    const feature = features.find((f) => f.id === featureId);
    return feature?.name;
  };

  return (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-slate-700">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider">
            Tickets
          </h3>
          <span className="text-xs text-slate-500">{tickets.length} total</span>
        </div>

        {/* Quick add form */}
        <form onSubmit={handleSubmit} className="space-y-2">
          <div className="flex gap-2">
            <input
              type="text"
              value={newTicketTitle}
              onChange={(e) => setNewTicketTitle(e.target.value)}
              placeholder="New ticket title..."
              className="flex-1 px-3 py-2 text-sm bg-slate-800 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={!newTicketTitle.trim()}
              className="p-2 bg-cyan-600 hover:bg-cyan-500 disabled:bg-slate-700 disabled:text-slate-500 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-1">
            {(['low', 'medium', 'high', 'critical'] as const).map((priority) => {
              const config = PRIORITY_CONFIG[priority];
              const Icon = config.icon;
              return (
                <button
                  key={priority}
                  type="button"
                  onClick={() => setNewTicketPriority(priority)}
                  className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                    newTicketPriority === priority
                      ? `bg-slate-700 ${config.color} border border-current`
                      : 'bg-slate-800 text-slate-500 hover:text-slate-400'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {config.label}
                </button>
              );
            })}
          </div>
        </form>
      </div>

      {/* Tickets by status */}
      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {STATUS_ORDER.map((status) => {
          const statusConfig = STATUS_CONFIG[status];
          const StatusIcon = statusConfig.icon;
          const statusTickets = ticketsByStatus[status];
          const isExpanded = expandedStatuses.has(status);

          return (
            <div key={status} className="bg-slate-800/30 rounded-lg overflow-hidden">
              <button
                onClick={() => toggleStatus(status)}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-800/50 transition-colors"
              >
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                )}
                <StatusIcon className={`w-4 h-4 ${statusConfig.color}`} />
                <span className="text-sm font-medium text-slate-300">
                  {statusConfig.label}
                </span>
                <span className="ml-auto text-xs text-slate-500">
                  {statusTickets.length}
                </span>
              </button>

              {isExpanded && statusTickets.length > 0 && (
                <div className="px-2 pb-2 space-y-1">
                  {statusTickets.map((ticket) => {
                    const priorityConfig = PRIORITY_CONFIG[ticket.priority];
                    const PriorityIcon = priorityConfig.icon;
                    const featureName = getFeatureName(ticket.featureId);

                    return (
                      <div
                        key={ticket.id}
                        onClick={() => onTicketSelect?.(ticket.id)}
                        className={`group p-2 rounded-lg cursor-pointer transition-colors ${
                          selectedTicketId === ticket.id
                            ? 'bg-cyan-500/20 border border-cyan-500/40'
                            : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <PriorityIcon className={`w-3.5 h-3.5 mt-0.5 flex-shrink-0 ${priorityConfig.color}`} />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-slate-200 truncate">
                              {ticket.title}
                            </p>
                            {featureName && (
                              <p className="text-xs text-slate-500 truncate mt-0.5">
                                {featureName}
                              </p>
                            )}
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onTicketDelete(ticket.id);
                            }}
                            className="p-1 text-slate-600 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>

                        {/* Status change buttons */}
                        <div className="flex gap-1 mt-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          {STATUS_ORDER.filter((s) => s !== status).slice(0, 3).map((newStatus) => {
                            const config = STATUS_CONFIG[newStatus];
                            return (
                              <button
                                key={newStatus}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onTicketStatusChange(ticket.id, newStatus);
                                }}
                                className={`flex-1 px-1.5 py-0.5 text-xs rounded ${config.bg} ${config.color} hover:opacity-80 transition-opacity`}
                              >
                                {config.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {isExpanded && statusTickets.length === 0 && (
                <div className="px-3 pb-3 text-xs text-slate-500">
                  No tickets
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
