import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';

interface ToolboxModule {
  name: string;
  techType: string;
  icon: string;
  defaultColor: string;
  description?: string;
  properties?: unknown[];
}

interface ToolboxCategory {
  name: string;
  icon?: string;
  modules: ToolboxModule[];
}

interface ToolboxConfig {
  categories: ToolboxCategory[];
}

export async function GET() {
  try {
    // Read the main YAML file
    const yamlPath = path.join(process.cwd(), 'src/config/toolbox.yaml');
    const fileContents = fs.readFileSync(yamlPath, 'utf8');
    const toolboxConfig = yaml.load(fileContents) as ToolboxConfig;

    // Load community modules (if any)
    const communityPath = path.join(process.cwd(), 'community/toolbox-modules');

    try {
      if (fs.existsSync(communityPath)) {
        const files = fs.readdirSync(communityPath);

        for (const file of files) {
          if (file.endsWith('.yaml') || file.endsWith('.yml')) {
            try {
              const filePath = path.join(communityPath, file);
              const content = fs.readFileSync(filePath, 'utf8');
              const communityConfig = yaml.load(content) as { categories?: ToolboxCategory[] };

              if (communityConfig?.categories) {
                // Add community categories with a prefix to distinguish them
                for (const category of communityConfig.categories) {
                  // Check if category already exists
                  const existingCategory = toolboxConfig.categories.find(
                    c => c.name === category.name
                  );

                  if (existingCategory) {
                    // Merge modules into existing category
                    existingCategory.modules.push(...category.modules);
                  } else {
                    // Add as new category
                    toolboxConfig.categories.push(category);
                  }
                }
              }
            } catch (e) {
              console.error(`Error loading community module ${file}:`, e);
            }
          }
        }
      }
    } catch (e) {
      // Community directory doesn't exist or can't be read - that's fine
      console.log('No community modules loaded');
    }

    return NextResponse.json(toolboxConfig);
  } catch (error) {
    console.error('Error loading toolbox config:', error);
    return NextResponse.json(
      { error: 'Failed to load toolbox configuration' },
      { status: 500 }
    );
  }
}
