import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const MODELS_DIR = path.resolve(PUBLIC_DIR, 'models');
const ANIMATIONS_DIR = path.resolve(PUBLIC_DIR, 'animations');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');

const MAX_GLB_BYTES = 50 * 1024 * 1024; // 50 MB per GLB file
const GLB_MAGIC_UINT32 = 0x46546c67; // "glTF" little-endian
const VALID_NAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_-]{1,64}$/;

interface AssetEntry {
  id: string;
  name: string;
  url: string;
  updatedAt: number;
}

function isValidAssetName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    return false;
  }
  return VALID_NAME_RE.test(trimmed);
}

function resolveSafeGlbPath(baseDir: string, assetName: string): string {
  const safeName = assetName.trim();
  if (!isValidAssetName(safeName)) {
    throw new Error('资产名称不合法，仅支持中英文、数字、下划线和短横线');
  }
  const targetPath = path.resolve(baseDir, `${safeName}.glb`);
  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new Error('非法文件路径');
  }
  return targetPath;
}

function isValidGlbBuffer(buffer: Buffer | undefined): buffer is Buffer {
  if (!buffer || buffer.length < 12) return false;
  return buffer.readUInt32LE(0) === GLB_MAGIC_UINT32;
}

async function writeBufferAtomically(targetPath: string, buffer: Buffer): Promise<void> {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const tempPath = path.resolve(
    dir,
    `.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.glb`
  );
  if (!tempPath.startsWith(dir + path.sep)) {
    throw new Error('非法临时路径');
  }
  try {
    await fsp.writeFile(tempPath, buffer);
    await fsp.rename(tempPath, targetPath);
  } catch (err) {
    await fsp.unlink(tempPath).catch(() => {});
    throw err;
  }
}

async function scanGlbDirectory(
  dirPath: string,
  urlPrefix: string,
  pinnedFirstName: string
): Promise<AssetEntry[]> {
  await fsp.mkdir(dirPath, { recursive: true });
  const entries = await fsp.readdir(dirPath, { withFileTypes: true });
  const items: Array<AssetEntry & { createdMs: number }> = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.glb')) {
      continue;
    }
    const fullPath = path.resolve(dirPath, entry.name);
    if (!fullPath.startsWith(dirPath + path.sep)) continue;

    const stat = await fsp.stat(fullPath);
    const stem = entry.name.slice(0, -4);
    const updatedAt = Math.round(stat.mtimeMs);
    items.push({
      id: stem,
      name: stem,
      url: `${encodeURI(`${urlPrefix}/${entry.name}`)}?v=${updatedAt}`,
      updatedAt,
      createdMs: stat.birthtimeMs || stat.mtimeMs,
    });
  }

  items.sort((a, b) => {
    if (a.name === pinnedFirstName && b.name !== pinnedFirstName) return -1;
    if (b.name === pinnedFirstName && a.name !== pinnedFirstName) return 1;
    if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return items.map(({ id, name, url, updatedAt }) => ({ id, name, url, updatedAt }));
}

async function getAssetCatalog() {
  const [models, animations] = await Promise.all([
    scanGlbDirectory(MODELS_DIR, '/models', 'y_bot'),
    scanGlbDirectory(ANIMATIONS_DIR, '/animations', '街舞'),
  ]);
  return { models, animations };
}

async function startServer() {
  await fsp.mkdir(MODELS_DIR, { recursive: true });
  await fsp.mkdir(ANIMATIONS_DIR, { recursive: true });

  const app = express();
  app.disable('x-powered-by');

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_GLB_BYTES,
      files: 2,
      fields: 6,
    },
  });

  // Always serve live public/models and public/animations directly from disk
  app.use(
    '/models',
    express.static(MODELS_DIR, {
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
  app.use(
    '/animations',
    express.static(ANIMATIONS_DIR, {
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );

  app.get('/api/assets', async (_req: Request, res: Response) => {
    try {
      const catalog = await getAssetCatalog();
      res.json(catalog);
    } catch (err) {
      console.error('Failed to scan assets:', err);
      res.status(500).json({ error: '读取项目资产列表失败' });
    }
  });

  app.post(
    '/api/assets/upload',
    upload.fields([
      { name: 'modelGlb', maxCount: 1 },
      { name: 'animationGlb', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
      try {
        const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
        const modelFile = files.modelGlb?.[0];
        const animFile = files.animationGlb?.[0];
        const rawModelName = typeof req.body?.modelName === 'string' ? req.body.modelName.trim() : '';
        const rawAnimName = typeof req.body?.animationName === 'string' ? req.body.animationName.trim() : '';

        if (!modelFile && !animFile) {
          res.status(400).json({ error: '请至少上传一个模型或动作 GLB 文件' });
          return;
        }

        const saved: { model?: string; animation?: string } = {};

        if (modelFile) {
          if (!isValidAssetName(rawModelName)) {
            res.status(400).json({ error: '模型名称不合法，仅支持中英文、数字、下划线和短横线' });
            return;
          }
          if (!isValidGlbBuffer(modelFile.buffer)) {
            res.status(400).json({ error: '模型文件不是有效的二进制 GLB 格式' });
            return;
          }
          const modelPath = resolveSafeGlbPath(MODELS_DIR, rawModelName);
          await writeBufferAtomically(modelPath, modelFile.buffer);
          saved.model = rawModelName;
        }

        if (animFile) {
          if (!isValidAssetName(rawAnimName)) {
            res.status(400).json({ error: '动作名称不合法，仅支持中英文、数字、下划线和短横线' });
            return;
          }
          if (!isValidGlbBuffer(animFile.buffer)) {
            res.status(400).json({ error: '动作文件不是有效的二进制 GLB 格式' });
            return;
          }
          const animPath = resolveSafeGlbPath(ANIMATIONS_DIR, rawAnimName);
          await writeBufferAtomically(animPath, animFile.buffer);
          saved.animation = rawAnimName;
        }

        const catalog = await getAssetCatalog();
        res.status(201).json({ saved, catalog });
      } catch (err) {
        console.error('Failed to save uploaded GLB assets:', err);
        const msg = err instanceof Error ? err.message : '保存文件失败';
        res.status(500).json({ error: msg });
      }
    }
  );

  app.delete('/api/assets/:type/:name', async (req: Request, res: Response) => {
    try {
      const { type, name } = req.params;
      if (type !== 'models' && type !== 'animations') {
        res.status(400).json({ error: '资产类型仅支持 models 或 animations' });
        return;
      }

      const decodedName = typeof name === 'string' ? name.trim() : '';
      if (!isValidAssetName(decodedName)) {
        res.status(400).json({ error: '资产名称不合法' });
        return;
      }

      const baseDir = type === 'models' ? MODELS_DIR : ANIMATIONS_DIR;
      const targetPath = resolveSafeGlbPath(baseDir, decodedName);

      if (!fs.existsSync(targetPath)) {
        res.status(404).json({ error: '未找到要删除的文件' });
        return;
      }

      const currentCatalog = await getAssetCatalog();
      const categoryItems = type === 'models' ? currentCatalog.models : currentCatalog.animations;
      if (categoryItems.length <= 1) {
        res.status(400).json({
          error: type === 'models' ? '至少需要保留 1 个模型文件' : '至少需要保留 1 个动作文件',
        });
        return;
      }

      await fsp.unlink(targetPath);
      const catalog = await getAssetCatalog();
      res.json({ deleted: { type, name: decodedName }, catalog });
    } catch (err) {
      console.error('Failed to delete GLB asset:', err);
      const msg = err instanceof Error ? err.message : '删除文件失败';
      res.status(500).json({ error: msg });
    }
  });

  // Structured error handler for multer upload limits & API errors
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: '单个拆分后的 GLB 文件不能超过 50 MB' });
        return;
      }
      res.status(400).json({ error: `上传参数错误：${err.message}` });
      return;
    }
    next(err);
  });

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(DIST_DIR);
  if (isProd) {
    app.use(express.static(DIST_DIR));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
