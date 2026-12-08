import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const VIRTUAL_MODULE_ID = 'virtual:builtin-assets';
const RESOLVED_VIRTUAL_MODULE_ID = '\0' + VIRTUAL_MODULE_ID;

interface BuiltinAssetEntry {
  id: string;
  name: string;
  url: string;
  updatedAt: number;
  source: 'local';
  sizeBytes: number;
}

function scanBuiltinGlbDir(
  dirPath: string,
  urlPrefix: string,
  pinnedFirstName: string
): BuiltinAssetEntry[] {
  if (!fs.existsSync(dirPath)) return [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const items: Array<BuiltinAssetEntry & { createdMs: number }> = [];

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.') || !entry.name.toLowerCase().endsWith('.glb')) {
      continue;
    }
    const fullPath = path.resolve(dirPath, entry.name);
    if (!fullPath.startsWith(dirPath + path.sep)) continue;
    const stat = fs.statSync(fullPath);
    const stem = entry.name.slice(0, -4);
    const updatedAt = Math.round(stat.mtimeMs);
    items.push({
      id: `local_${stem}`,
      name: stem,
      url: `${encodeURI(`${urlPrefix}/${entry.name}`)}?v=${updatedAt}`,
      updatedAt,
      source: 'local',
      sizeBytes: stat.size,
      createdMs: stat.birthtimeMs || stat.mtimeMs,
    });
  }

  items.sort((a, b) => {
    if (a.name === pinnedFirstName && b.name !== pinnedFirstName) return -1;
    if (b.name === pinnedFirstName && a.name !== pinnedFirstName) return 1;
    if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return items.map(({ createdMs: _createdMs, ...entry }) => entry);
}

function builtinAssetsPlugin(): Plugin {
  const rootDir = process.cwd();
  const modelsDir = path.resolve(rootDir, 'public', 'models');
  const animationsDir = path.resolve(rootDir, 'public', 'animations');

  return {
    name: 'cubebox-builtin-assets',
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) {
        return RESOLVED_VIRTUAL_MODULE_ID;
      }
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_MODULE_ID) {
        return null;
      }
      const models = scanBuiltinGlbDir(modelsDir, '/models', 'y_bot');
      const animations = scanBuiltinGlbDir(animationsDir, '/animations', '街舞');
      return `export const BUILTIN_MODELS = ${JSON.stringify(models)};\nexport const BUILTIN_ANIMATIONS = ${JSON.stringify(animations)};\n`;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), builtinAssetsPlugin()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
  },
});
