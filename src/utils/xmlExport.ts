/**
 * XML Export for Spatial Views
 *
 * Exports views in a format inspired by IVR XML - pure functional flow.
 * AI-readable, human-readable, self-documenting.
 */

import { SpatialProject, SpatialView, SpatialModule, Connection } from '@/types/spatial';

// Escape XML special characters
function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Convert module properties to XML elements
function propertiesToXml(properties: Record<string, unknown>, indent: string): string {
  const lines: string[] = [];

  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined || value === null) continue;
    if (key === 'icon') continue; // Skip icon, it's visual only

    const escapedValue = escapeXml(String(value));
    lines.push(`${indent}<${key}><![CDATA[${escapedValue}]]></${key}>`);
  }

  return lines.join('\n');
}

// Get connections FROM a module (outgoing)
function getOutgoingConnections(moduleId: string, connections: Connection[]): Connection[] {
  return connections.filter(c => c.sourceModuleId === moduleId);
}

// Build NextModule section for a module
function buildNextModule(
  module: SpatialModule,
  connections: Connection[],
  allModules: SpatialModule[],
  indent: string
): string {
  const outgoing = getOutgoingConnections(module.id, connections);

  if (outgoing.length === 0) {
    return `${indent}<NextModule>\n${indent}</NextModule>`;
  }

  const conditions = outgoing.map(conn => {
    const targetModule = allModules.find(m => m.id === conn.targetModuleId);
    const targetName = targetModule?.properties.label || targetModule?.name || 'Unknown';
    const value = conn.label || 'any';
    const lineType = conn.lineType || 'solid';

    // Add line type as attribute for context
    return `${indent}    <Condition Value="${escapeXml(value)}" GoTo="${escapeXml(targetName)}" LineType="${lineType}"/>`;
  });

  return `${indent}<NextModule>\n${conditions.join('\n')}\n${indent}</NextModule>`;
}

// Export a single view to XML
export function exportViewToXml(view: SpatialView, includePositions: boolean = false): string {
  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="utf-8" ?>');
  lines.push(`<View Name="${escapeXml(view.name)}" Type="${view.type || 'normal'}">`);

  // View metadata
  lines.push('    <Metadata>');
  lines.push(`        <Description><![CDATA[${escapeXml(view.description || '')}]]></Description>`);
  lines.push(`        <CreatedAt>${view.createdAt}</CreatedAt>`);
  lines.push(`        <UpdatedAt>${view.updatedAt}</UpdatedAt>`);
  lines.push(`        <ModuleCount>${view.modules.length}</ModuleCount>`);
  lines.push(`        <ConnectionCount>${view.connections.length}</ConnectionCount>`);
  lines.push('    </Metadata>');

  // Modules
  lines.push('    <Modules>');

  for (const module of view.modules) {
    const moduleName = module.properties.label || module.name;
    lines.push(`        <Module Name="${escapeXml(moduleName)}" Type="${escapeXml(module.type)}">`);

    // Position (optional - for import/layout purposes)
    if (includePositions) {
      lines.push(`            <Position X="${module.x}" Y="${module.y}" Width="${module.width}" Height="${module.height}"/>`);
    }

    // Color/styling
    if (module.color) {
      lines.push(`            <Color>${module.color}</Color>`);
    }

    // Properties
    const propsXml = propertiesToXml(module.properties, '            ');
    if (propsXml) {
      lines.push(propsXml);
    }

    // NextModule (connections)
    lines.push(buildNextModule(module, view.connections, view.modules, '            '));

    lines.push('        </Module>');
  }

  lines.push('    </Modules>');
  lines.push('</View>');

  return lines.join('\n');
}

// Export entire project to XML
export function exportProjectToXml(project: SpatialProject, includePositions: boolean = false): string {
  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="utf-8" ?>');
  lines.push(`<Project Name="${escapeXml(project.name)}">`);

  // Project metadata
  lines.push('    <Metadata>');
  lines.push(`        <Description><![CDATA[${escapeXml(project.description || '')}]]></Description>`);
  lines.push(`        <CreatedAt>${project.createdAt}</CreatedAt>`);
  lines.push(`        <UpdatedAt>${project.updatedAt}</UpdatedAt>`);
  lines.push(`        <ViewCount>${project.views.length}</ViewCount>`);
  lines.push(`        <FeatureCount>${project.features.length}</FeatureCount>`);
  lines.push('    </Metadata>');

  // Views
  lines.push('    <Views>');

  for (const view of project.views) {
    // Indent the view XML
    const viewXml = exportViewToXml(view, includePositions)
      .split('\n')
      .slice(1) // Remove XML declaration
      .map(line => '        ' + line)
      .join('\n');

    lines.push(viewXml);
  }

  lines.push('    </Views>');

  // Features
  if (project.features.length > 0) {
    lines.push('    <Features>');

    for (const feature of project.features) {
      lines.push(`        <Feature Name="${escapeXml(feature.name)}" Status="${feature.status}">`);
      lines.push(`            <Description><![CDATA[${escapeXml(feature.description || '')}]]></Description>`);

      if (feature.viewId) {
        const linkedView = project.views.find(v => v.id === feature.viewId);
        if (linkedView) {
          lines.push(`            <LinkedView>${escapeXml(linkedView.name)}</LinkedView>`);
        }
      }

      if (feature.modules && feature.modules.length > 0) {
        lines.push('            <LinkedModules>');
        for (const moduleId of feature.modules) {
          // Find module name across all views
          for (const view of project.views) {
            const module = view.modules.find(m => m.id === moduleId);
            if (module) {
              const moduleName = module.properties.label || module.name;
              lines.push(`                <ModuleRef View="${escapeXml(view.name)}" Name="${escapeXml(moduleName)}"/>`);
              break;
            }
          }
        }
        lines.push('            </LinkedModules>');
      }

      lines.push('        </Feature>');
    }

    lines.push('    </Features>');
  }

  lines.push('</Project>');

  return lines.join('\n');
}

// Export for AI context - minimal, focused
export function exportForAIContext(
  project: SpatialProject,
  featureModuleIds?: string[]
): string {
  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="utf-8" ?>');
  lines.push(`<Context Project="${escapeXml(project.name)}">`);

  // If feature modules specified, only export relevant parts
  if (featureModuleIds && featureModuleIds.length > 0) {
    lines.push('    <Scope>Feature</Scope>');
    lines.push('    <Modules>');

    for (const view of project.views) {
      const relevantModules = view.modules.filter(m => featureModuleIds.includes(m.id));

      if (relevantModules.length > 0) {
        for (const module of relevantModules) {
          const moduleName = module.properties.label || module.name;
          lines.push(`        <Module Name="${escapeXml(moduleName)}" Type="${escapeXml(module.type)}" View="${escapeXml(view.name)}">`);

          // Properties (minimal)
          if (module.properties.description) {
            lines.push(`            <Description><![CDATA[${escapeXml(module.properties.description)}]]></Description>`);
          }

          // Connections to other feature modules
          const relevantConnections = view.connections.filter(
            c => c.sourceModuleId === module.id && featureModuleIds.includes(c.targetModuleId)
          );

          if (relevantConnections.length > 0) {
            lines.push('            <NextModule>');
            for (const conn of relevantConnections) {
              const targetModule = view.modules.find(m => m.id === conn.targetModuleId);
              const targetName = targetModule?.properties.label || targetModule?.name || 'Unknown';
              const value = conn.label || 'any';
              lines.push(`                <Condition Value="${escapeXml(value)}" GoTo="${escapeXml(targetName)}"/>`);
            }
            lines.push('            </NextModule>');
          }

          lines.push('        </Module>');
        }
      }
    }

    lines.push('    </Modules>');
  } else {
    // Full project context
    lines.push('    <Scope>Project</Scope>');

    // High-level view structure
    lines.push('    <Architecture>');
    for (const view of project.views) {
      const vType = view.type || 'normal';
      lines.push(`        <View Name="${escapeXml(view.name)}" Type="${vType}" Modules="${view.modules.length}" Connections="${view.connections.length}"/>`);
    }
    lines.push('    </Architecture>');
  }

  lines.push('</Context>');

  return lines.join('\n');
}
