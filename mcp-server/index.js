#!/usr/bin/env node

/**
 * Spatial Views MCP Server
 *
 * Provides architectural context to AI tools like Cursor, Windsurf, Claude Code.
 *
 * Tools:
 * - get_project: Get full project structure
 * - list_views: List all views in project
 * - get_view: Get a specific view with modules and connections
 * - get_view_xml: Get view as XML (AI-optimized format)
 * - list_modules: List modules in a view
 * - get_module: Get module details
 * - get_feature_context: Get context for a feature (scoped modules)
 * - create_feature: Create a new feature from module IDs
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration
const API_URL = process.env.SPATIAL_VIEWS_API_URL || 'http://localhost:8001/api/v1';
const FRONTEND_URL = process.env.SPATIAL_VIEWS_URL || 'http://localhost:3003';
const STORAGE_PATH = process.env.STORAGE_PATH || path.join(__dirname, '../src/config/demo-project.json');

// Helper: Load project from API or file
async function loadProject(projectId = null) {
  // Try FastAPI backend first
  try {
    const url = projectId
      ? `${API_URL}/projects/${projectId}`
      : `${API_URL}/projects`;
    const response = await fetch(url);
    if (response.ok) {
      const data = await response.json();
      // If listing projects, return first one or null
      if (!projectId && Array.isArray(data)) {
        if (data.length > 0) {
          // Fetch full project with views
          const fullResponse = await fetch(`${API_URL}/projects/${data[0].id}`);
          if (fullResponse.ok) return await fullResponse.json();
        }
        return null;
      }
      return data;
    }
  } catch (e) {
    // API not available, continue to fallbacks
  }

  // Try frontend localStorage proxy API
  try {
    const response = await fetch(`${FRONTEND_URL}/api/project`);
    if (response.ok) {
      return await response.json();
    }
  } catch (e) {
    // Fall back to file
  }

  // Load from demo file
  try {
    const data = fs.readFileSync(STORAGE_PATH, 'utf-8');
    return JSON.parse(data);
  } catch (e) {
    return null;
  }
}

// Helper: API calls
async function apiCall(endpoint, method = 'GET', body = null) {
  try {
    const options = {
      method,
      headers: { 'Content-Type': 'application/json' },
    };
    if (body) {
      options.body = JSON.stringify(body);
    }
    const response = await fetch(`${API_URL}${endpoint}`, options);
    if (response.ok) {
      return await response.json();
    }
    return { error: `API error: ${response.status}` };
  } catch (e) {
    return { error: `API unavailable: ${e.message}` };
  }
}

// Helper: Escape XML
function escapeXml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Helper: Convert view to XML
function viewToXml(view, includePositions = false) {
  const lines = [];

  lines.push('<?xml version="1.0" encoding="utf-8" ?>');
  lines.push(`<View Name="${escapeXml(view.name)}" Type="${view.type || 'normal'}">`);

  // Metadata
  lines.push('  <Metadata>');
  lines.push(`    <Description><![CDATA[${escapeXml(view.description || '')}]]></Description>`);
  lines.push(`    <ModuleCount>${view.modules?.length || 0}</ModuleCount>`);
  lines.push(`    <ConnectionCount>${view.connections?.length || 0}</ConnectionCount>`);
  lines.push('  </Metadata>');

  // Modules
  lines.push('  <Modules>');

  for (const module of (view.modules || [])) {
    const moduleName = module.properties?.label || module.name;
    lines.push(`    <Module Name="${escapeXml(moduleName)}" Type="${escapeXml(module.type)}">`);

    if (includePositions) {
      lines.push(`      <Position X="${module.x}" Y="${module.y}" Width="${module.width}" Height="${module.height}"/>`);
    }

    if (module.color) {
      lines.push(`      <Color>${module.color}</Color>`);
    }

    if (module.properties?.description) {
      lines.push(`      <Description><![CDATA[${escapeXml(module.properties.description)}]]></Description>`);
    }

    // Connections from this module
    const outgoing = (view.connections || []).filter(c => c.sourceModuleId === module.id);
    if (outgoing.length > 0) {
      lines.push('      <NextModule>');
      for (const conn of outgoing) {
        const targetModule = view.modules.find(m => m.id === conn.targetModuleId);
        const targetName = targetModule?.properties?.label || targetModule?.name || 'Unknown';
        const value = conn.label || 'any';
        const lineType = conn.lineType || 'solid';
        lines.push(`        <Condition Value="${escapeXml(value)}" GoTo="${escapeXml(targetName)}" LineType="${lineType}"/>`);
      }
      lines.push('      </NextModule>');
    } else {
      lines.push('      <NextModule/>');
    }

    lines.push('    </Module>');
  }

  lines.push('  </Modules>');
  lines.push('</View>');

  return lines.join('\n');
}

// Helper: Get feature context XML
function featureContextToXml(project, featureId) {
  const feature = project.features?.find(f => f.id === featureId);
  if (!feature) return null;

  const lines = [];
  lines.push('<?xml version="1.0" encoding="utf-8" ?>');
  lines.push(`<FeatureContext Name="${escapeXml(feature.name)}" Status="${feature.status}">`);
  lines.push(`  <Description><![CDATA[${escapeXml(feature.description || '')}]]></Description>`);

  // Get modules for this feature
  const moduleIds = feature.modules || [];
  if (moduleIds.length > 0) {
    lines.push('  <Modules>');

    for (const view of (project.views || [])) {
      const relevantModules = view.modules?.filter(m => moduleIds.includes(m.id)) || [];

      for (const module of relevantModules) {
        const moduleName = module.properties?.label || module.name;
        lines.push(`    <Module Name="${escapeXml(moduleName)}" Type="${escapeXml(module.type)}" View="${escapeXml(view.name)}">`);

        if (module.properties?.description) {
          lines.push(`      <Description><![CDATA[${escapeXml(module.properties.description)}]]></Description>`);
        }

        // Connections to other feature modules
        const relevantConnections = (view.connections || []).filter(
          c => c.sourceModuleId === module.id && moduleIds.includes(c.targetModuleId)
        );

        if (relevantConnections.length > 0) {
          lines.push('      <NextModule>');
          for (const conn of relevantConnections) {
            const targetModule = view.modules.find(m => m.id === conn.targetModuleId);
            const targetName = targetModule?.properties?.label || targetModule?.name || 'Unknown';
            lines.push(`        <Condition Value="${escapeXml(conn.label || 'any')}" GoTo="${escapeXml(targetName)}"/>`);
          }
          lines.push('      </NextModule>');
        }

        lines.push('    </Module>');
      }
    }

    lines.push('  </Modules>');
  }

  lines.push('</FeatureContext>');
  return lines.join('\n');
}

// Create MCP Server
const server = new Server(
  {
    name: 'spatial-views-mcp',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'get_project',
        description: 'Get the full Spatial Views project structure including all views, modules, and features',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'list_views',
        description: 'List all views in the project with their module/connection counts',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'get_view',
        description: 'Get a specific view with all its modules and connections',
        inputSchema: {
          type: 'object',
          properties: {
            view_name: {
              type: 'string',
              description: 'Name of the view to retrieve',
            },
            view_id: {
              type: 'string',
              description: 'ID of the view to retrieve (alternative to name)',
            },
          },
        },
      },
      {
        name: 'get_view_xml',
        description: 'Get a view as XML format - optimized for AI understanding of architecture flow',
        inputSchema: {
          type: 'object',
          properties: {
            view_name: {
              type: 'string',
              description: 'Name of the view',
            },
            include_positions: {
              type: 'boolean',
              description: 'Include X/Y positions (default: false)',
            },
          },
        },
      },
      {
        name: 'list_modules',
        description: 'List all modules in a specific view',
        inputSchema: {
          type: 'object',
          properties: {
            view_name: {
              type: 'string',
              description: 'Name of the view',
            },
          },
        },
      },
      {
        name: 'get_module',
        description: 'Get details of a specific module including its connections',
        inputSchema: {
          type: 'object',
          properties: {
            module_name: {
              type: 'string',
              description: 'Name/label of the module',
            },
            view_name: {
              type: 'string',
              description: 'Name of the view containing the module',
            },
          },
        },
      },
      {
        name: 'list_features',
        description: 'List all features in the project',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'get_feature_context',
        description: 'Get the context for a feature - returns XML with all linked modules and their relationships',
        inputSchema: {
          type: 'object',
          properties: {
            feature_name: {
              type: 'string',
              description: 'Name of the feature',
            },
            feature_id: {
              type: 'string',
              description: 'ID of the feature (alternative to name)',
            },
          },
        },
      },
      {
        name: 'get_architecture_summary',
        description: 'Get a high-level summary of the entire architecture - views, module types, connections',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'create_feature',
        description: 'Create a new feature from a list of module names. Returns the feature ID for reference.',
        inputSchema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'Name for the new feature',
            },
            description: {
              type: 'string',
              description: 'Description of what this feature does',
            },
            module_names: {
              type: 'array',
              items: { type: 'string' },
              description: 'List of module names to include in this feature',
            },
            view_name: {
              type: 'string',
              description: 'View containing the modules (optional if names are unique)',
            },
          },
          required: ['name', 'module_names'],
        },
      },
      {
        name: 'get_module_connections',
        description: 'Get all connections for a module - what it connects to and what connects to it',
        inputSchema: {
          type: 'object',
          properties: {
            module_name: {
              type: 'string',
              description: 'Name of the module',
            },
          },
          required: ['module_name'],
        },
      },
      {
        name: 'find_path',
        description: 'Find the connection path between two modules',
        inputSchema: {
          type: 'object',
          properties: {
            from_module: {
              type: 'string',
              description: 'Starting module name',
            },
            to_module: {
              type: 'string',
              description: 'Target module name',
            },
          },
          required: ['from_module', 'to_module'],
        },
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  const project = await loadProject();
  if (!project) {
    return {
      content: [{ type: 'text', text: 'Error: Could not load Spatial Views project' }],
    };
  }

  switch (name) {
    case 'get_project': {
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            name: project.name,
            description: project.description,
            viewCount: project.views?.length || 0,
            featureCount: project.features?.length || 0,
            views: project.views?.map(v => ({
              id: v.id,
              name: v.name,
              type: v.type || 'normal',
              moduleCount: v.modules?.length || 0,
              connectionCount: v.connections?.length || 0,
            })),
            features: project.features?.map(f => ({
              id: f.id,
              name: f.name,
              status: f.status,
              moduleCount: f.modules?.length || 0,
            })),
          }, null, 2),
        }],
      };
    }

    case 'list_views': {
      const views = project.views?.map(v => ({
        id: v.id,
        name: v.name,
        description: v.description,
        type: v.type || 'normal',
        moduleCount: v.modules?.length || 0,
        connectionCount: v.connections?.length || 0,
        isHighLevel: v.options?.isHighLevel || false,
      })) || [];

      return {
        content: [{ type: 'text', text: JSON.stringify(views, null, 2) }],
      };
    }

    case 'get_view': {
      const view = project.views?.find(
        v => v.name === args.view_name || v.id === args.view_id
      );

      if (!view) {
        return {
          content: [{ type: 'text', text: `View not found: ${args.view_name || args.view_id}` }],
        };
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(view, null, 2) }],
      };
    }

    case 'get_view_xml': {
      const view = project.views?.find(v => v.name === args.view_name);

      if (!view) {
        return {
          content: [{ type: 'text', text: `View not found: ${args.view_name}` }],
        };
      }

      const xml = viewToXml(view, args.include_positions || false);
      return {
        content: [{ type: 'text', text: xml }],
      };
    }

    case 'list_modules': {
      const view = project.views?.find(v => v.name === args.view_name);

      if (!view) {
        return {
          content: [{ type: 'text', text: `View not found: ${args.view_name}` }],
        };
      }

      const modules = view.modules?.map(m => ({
        id: m.id,
        name: m.properties?.label || m.name,
        type: m.type,
        color: m.color,
        connectionsOut: view.connections?.filter(c => c.sourceModuleId === m.id).length || 0,
        connectionsIn: view.connections?.filter(c => c.targetModuleId === m.id).length || 0,
      })) || [];

      return {
        content: [{ type: 'text', text: JSON.stringify(modules, null, 2) }],
      };
    }

    case 'get_module': {
      let foundModule = null;
      let foundView = null;

      for (const view of (project.views || [])) {
        if (args.view_name && view.name !== args.view_name) continue;

        const module = view.modules?.find(
          m => (m.properties?.label || m.name) === args.module_name
        );

        if (module) {
          foundModule = module;
          foundView = view;
          break;
        }
      }

      if (!foundModule) {
        return {
          content: [{ type: 'text', text: `Module not found: ${args.module_name}` }],
        };
      }

      // Get connections
      const connectionsOut = foundView.connections?.filter(c => c.sourceModuleId === foundModule.id).map(c => {
        const target = foundView.modules.find(m => m.id === c.targetModuleId);
        return {
          to: target?.properties?.label || target?.name,
          label: c.label,
          lineType: c.lineType,
        };
      }) || [];

      const connectionsIn = foundView.connections?.filter(c => c.targetModuleId === foundModule.id).map(c => {
        const source = foundView.modules.find(m => m.id === c.sourceModuleId);
        return {
          from: source?.properties?.label || source?.name,
          label: c.label,
          lineType: c.lineType,
        };
      }) || [];

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            id: foundModule.id,
            name: foundModule.properties?.label || foundModule.name,
            type: foundModule.type,
            color: foundModule.color,
            view: foundView.name,
            properties: foundModule.properties,
            connectionsOut,
            connectionsIn,
          }, null, 2),
        }],
      };
    }

    case 'list_features': {
      const features = project.features?.map(f => ({
        id: f.id,
        name: f.name,
        description: f.description,
        status: f.status,
        moduleCount: f.modules?.length || 0,
        viewId: f.viewId,
      })) || [];

      return {
        content: [{ type: 'text', text: JSON.stringify(features, null, 2) }],
      };
    }

    case 'get_feature_context': {
      const feature = project.features?.find(
        f => f.name === args.feature_name || f.id === args.feature_id
      );

      if (!feature) {
        return {
          content: [{ type: 'text', text: `Feature not found: ${args.feature_name || args.feature_id}` }],
        };
      }

      const xml = featureContextToXml(project, feature.id);
      return {
        content: [{ type: 'text', text: xml }],
      };
    }

    case 'get_architecture_summary': {
      const summary = {
        project: project.name,
        description: project.description,
        statistics: {
          totalViews: project.views?.length || 0,
          totalModules: project.views?.reduce((sum, v) => sum + (v.modules?.length || 0), 0) || 0,
          totalConnections: project.views?.reduce((sum, v) => sum + (v.connections?.length || 0), 0) || 0,
          totalFeatures: project.features?.length || 0,
        },
        moduleTypes: {},
        views: [],
      };

      // Count module types
      for (const view of (project.views || [])) {
        for (const module of (view.modules || [])) {
          summary.moduleTypes[module.type] = (summary.moduleTypes[module.type] || 0) + 1;
        }

        summary.views.push({
          name: view.name,
          type: view.type || 'normal',
          modules: view.modules?.map(m => m.properties?.label || m.name) || [],
        });
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
      };
    }

    case 'create_feature': {
      // Find modules by name
      const moduleIds = [];
      const foundModules = [];
      let targetViewId = null;

      for (const moduleName of (args.module_names || [])) {
        for (const view of (project.views || [])) {
          if (args.view_name && view.name !== args.view_name) continue;

          const module = view.modules?.find(
            m => (m.properties?.label || m.name) === moduleName
          );

          if (module && !moduleIds.includes(module.id)) {
            moduleIds.push(module.id);
            foundModules.push({
              name: moduleName,
              id: module.id,
              type: module.type,
              view: view.name,
            });
            if (!targetViewId) targetViewId = view.id;
          }
        }
      }

      if (moduleIds.length === 0) {
        return {
          content: [{
            type: 'text',
            text: `No modules found matching: ${args.module_names?.join(', ')}`,
          }],
        };
      }

      // Try to create via API
      const apiResult = await apiCall('/features', 'POST', {
        project_id: project.id,
        name: args.name,
        description: args.description || `Feature with ${moduleIds.length} modules`,
        view_id: targetViewId,
        module_ids: moduleIds,
      });

      if (apiResult.error) {
        // API not available - return informational response
        const featureId = `feature-${Date.now().toString(36)}`;
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: true,
              message: 'Feature created (local only - API unavailable)',
              feature: {
                id: featureId,
                name: args.name,
                description: args.description || `Feature with ${moduleIds.length} modules`,
                status: 'planning',
                moduleIds,
              },
              foundModules,
              hint: 'Start the backend with docker-compose up to persist features',
            }, null, 2),
          }],
        };
      }

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            success: true,
            message: 'Feature created and persisted',
            feature: apiResult,
            foundModules,
          }, null, 2),
        }],
      };
    }

    case 'get_module_connections': {
      const connections = { incoming: [], outgoing: [] };
      let foundModule = null;
      let foundView = null;

      for (const view of (project.views || [])) {
        const module = view.modules?.find(
          m => (m.properties?.label || m.name) === args.module_name
        );

        if (module) {
          foundModule = module;
          foundView = view;

          // Get outgoing
          for (const conn of (view.connections || [])) {
            if (conn.sourceModuleId === module.id) {
              const target = view.modules.find(m => m.id === conn.targetModuleId);
              connections.outgoing.push({
                to: target?.properties?.label || target?.name,
                type: target?.type,
                label: conn.label || 'any',
                lineType: conn.lineType || 'solid',
              });
            }
            if (conn.targetModuleId === module.id) {
              const source = view.modules.find(m => m.id === conn.sourceModuleId);
              connections.incoming.push({
                from: source?.properties?.label || source?.name,
                type: source?.type,
                label: conn.label || 'any',
                lineType: conn.lineType || 'solid',
              });
            }
          }
          break;
        }
      }

      if (!foundModule) {
        return {
          content: [{ type: 'text', text: `Module not found: ${args.module_name}` }],
        };
      }

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            module: args.module_name,
            type: foundModule.type,
            view: foundView.name,
            connections,
          }, null, 2),
        }],
      };
    }

    case 'find_path': {
      // BFS to find path between modules
      let startModule = null;
      let endModule = null;
      let searchView = null;

      // Find both modules
      for (const view of (project.views || [])) {
        for (const module of (view.modules || [])) {
          const name = module.properties?.label || module.name;
          if (name === args.from_module) {
            startModule = module;
            searchView = view;
          }
          if (name === args.to_module) {
            endModule = module;
          }
        }
      }

      if (!startModule || !endModule) {
        return {
          content: [{
            type: 'text',
            text: `Could not find modules: ${!startModule ? args.from_module : ''} ${!endModule ? args.to_module : ''}`.trim(),
          }],
        };
      }

      // BFS
      const queue = [[startModule.id]];
      const visited = new Set([startModule.id]);

      while (queue.length > 0) {
        const path = queue.shift();
        const currentId = path[path.length - 1];

        if (currentId === endModule.id) {
          // Found path - convert IDs to names
          const pathNames = path.map(id => {
            const mod = searchView.modules.find(m => m.id === id);
            return mod?.properties?.label || mod?.name;
          });

          // Get connection labels along path
          const pathWithLabels = [];
          for (let i = 0; i < path.length - 1; i++) {
            const conn = searchView.connections.find(
              c => c.sourceModuleId === path[i] && c.targetModuleId === path[i + 1]
            );
            pathWithLabels.push({
              from: pathNames[i],
              to: pathNames[i + 1],
              label: conn?.label || 'any',
              lineType: conn?.lineType || 'solid',
            });
          }

          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                found: true,
                path: pathNames,
                steps: pathWithLabels,
                pathLength: pathNames.length,
              }, null, 2),
            }],
          };
        }

        // Explore neighbors
        for (const conn of (searchView.connections || [])) {
          if (conn.sourceModuleId === currentId && !visited.has(conn.targetModuleId)) {
            visited.add(conn.targetModuleId);
            queue.push([...path, conn.targetModuleId]);
          }
        }
      }

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            found: false,
            message: `No path found from "${args.from_module}" to "${args.to_module}"`,
          }, null, 2),
        }],
      };
    }

    default:
      return {
        content: [{ type: 'text', text: `Unknown tool: ${name}` }],
      };
  }
});

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Spatial Views MCP Server running on stdio');
}

main().catch(console.error);
