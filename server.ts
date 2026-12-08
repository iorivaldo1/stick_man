import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const MODELS_DIR = path.resolve(PUBLIC_DIR, 'models');
const ANIMATIONS_DIR = path.resolve(PUBLIC_DIR, 'animations');
const UPLOAD_TMP_DIR = path.resolve(PUBLIC_DIR, '.upload-tmp');
const DRIVE_MANIFEST_PATH = path.resolve(PUBLIC_DIR, 'drive-assets.json');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');

const MAX_LEGACY_GLB_BYTES = 50 * 1024 * 1024; // 50 MB for legacy single-shot upload
const MAX_ASSET_BYTES = 500 * 1024 * 1024; // 500 MB per GLB via chunked upload or Drive
const MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB ceiling per HTTP chunk
const MAX_DIRECT_STREAM_BYTES = 24 * 1024 * 1024; // Require Range chunks above 24 MB
const UPLOAD_SESSION_TTL_MS = 30 * 60 * 1000; // 30 min
const DRIVE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min
const DRIVE_CACHE_MAX_ENTRIES = 100;

const GLB_MAGIC_UINT32 = 0x46546c67; // "glTF" little-endian
const VALID_NAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_-]{1,64}$/;
const DRIVE_FILE_ID_RE = /^[A-Za-z0-9_-]{10,80}$/;
const UPLOAD_ID_RE = /^[a-f0-9]{32}$/;

type AssetCategory = 'models' | 'animations';
type AssetSource = 'local' | 'gdrive';

interface AssetEntry {
  id: string;
  name: string;
  url: string;
  updatedAt: number;
  source: AssetSource;
  sizeBytes?: number;
  driveFileId?: string;
}

interface DriveManifestEntry {
  id: string;
  name: string;
  driveFileId: string;
  sizeBytes?: number;
  updatedAt: number;
}

interface DriveManifest {
  models: DriveManifestEntry[];
  animations: DriveManifestEntry[];
}

interface UploadSession {
  uploadId: string;
  category: AssetCategory;
  name: string;
  totalBytes: number;
  totalChunks: number;
  receivedChunks: number;
  receivedBytes: number;
  tempPath: string;
  createdAt: number;
  updatedAt: number;
}

interface ResolvedDriveFile {
  fileId: string;
  downloadUrl: string;
  cookieHeader: string;
  sizeBytes: number | null;
  fileName: string | null;
  supportsRange: boolean;
  isValidGlb: boolean;
  expiresAt: number;
}

const uploadSessions = new Map<string, UploadSession>();
const driveResolvedCache = new Map<string, ResolvedDriveFile>();

function isValidAssetName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    return false;
  }
  return VALID_NAME_RE.test(trimmed);
}

function isValidCategory(value: unknown): value is AssetCategory {
  return value === 'models' || value === 'animations';
}

function sanitizeSuggestedName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\.[^.]+$/i, '')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'drive_model';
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

function resolveSafeTempPath(uploadId: string): string {
  if (!UPLOAD_ID_RE.test(uploadId)) {
    throw new Error('无效的上传会话标识');
  }
  const tempPath = path.resolve(UPLOAD_TMP_DIR, `${uploadId}.part`);
  if (!tempPath.startsWith(UPLOAD_TMP_DIR + path.sep)) {
    throw new Error('非法临时文件路径');
  }
  return tempPath;
}

function isValidGlbBuffer(buffer: Buffer | Uint8Array | undefined): buffer is Buffer {
  if (!buffer || buffer.length < 12) return false;
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  return buf.readUInt32LE(0) === GLB_MAGIC_UINT32;
}

async function writeBufferAtomically(targetPath: string, buffer: Buffer): Promise<void> {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const tempPath = path.resolve(
    dir,
    `.tmp-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.glb`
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

async function readDriveManifest(): Promise<DriveManifest> {
  try {
    const raw = await fsp.readFile(DRIVE_MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DriveManifest>;
    const sanitizeList = (list: unknown): DriveManifestEntry[] => {
      if (!Array.isArray(list)) return [];
      return list.filter((item): item is DriveManifestEntry => {
        if (!item || typeof item !== 'object') return false;
        const entry = item as Partial<DriveManifestEntry>;
        return (
          typeof entry.id === 'string' &&
          isValidAssetName(entry.name) &&
          typeof entry.driveFileId === 'string' &&
          DRIVE_FILE_ID_RE.test(entry.driveFileId)
        );
      });
    };
    return {
      models: sanitizeList(parsed.models),
      animations: sanitizeList(parsed.animations),
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { models: [], animations: [] };
    }
    console.warn('Could not read drive manifest, falling back to empty:', err);
    return { models: [], animations: [] };
  }
}

async function writeDriveManifest(manifest: DriveManifest): Promise<void> {
  await fsp.mkdir(PUBLIC_DIR, { recursive: true });
  const tempPath = path.resolve(
    PUBLIC_DIR,
    `.tmp-drive-manifest-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`
  );
  if (!tempPath.startsWith(PUBLIC_DIR + path.sep)) {
    throw new Error('非法清单路径');
  }
  try {
    await fsp.writeFile(tempPath, JSON.stringify(manifest, null, 2), 'utf8');
    await fsp.rename(tempPath, DRIVE_MANIFEST_PATH);
  } catch (err) {
    await fsp.unlink(tempPath).catch(() => {});
    throw err;
  }
}

async function scanLocalGlbDirectory(
  dirPath: string,
  urlPrefix: string
): Promise<Array<AssetEntry & { createdMs: number }>> {
  await fsp.mkdir(dirPath, { recursive: true });
  const entries = await fsp.readdir(dirPath, { withFileTypes: true });
  const items: Array<AssetEntry & { createdMs: number }> = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.glb')) {
      continue;
    }
    if (entry.name.startsWith('.')) continue;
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
      source: 'local',
      sizeBytes: stat.size,
      createdMs: stat.birthtimeMs || stat.mtimeMs,
    });
  }

  return items;
}

function mergeCategoryAssets(
  localItems: Array<AssetEntry & { createdMs: number }>,
  driveItems: DriveManifestEntry[],
  pinnedFirstName: string
): AssetEntry[] {
  const combined: Array<AssetEntry & { createdMs: number }> = [...localItems];

  for (const d of driveItems) {
    combined.push({
      id: d.id,
      name: d.name,
      url: `/api/drive/chunk/${encodeURIComponent(d.driveFileId)}?v=${d.updatedAt}`,
      updatedAt: d.updatedAt,
      source: 'gdrive',
      sizeBytes: d.sizeBytes,
      driveFileId: d.driveFileId,
      createdMs: d.updatedAt,
    });
  }

  combined.sort((a, b) => {
    if (a.name === pinnedFirstName && b.name !== pinnedFirstName) return -1;
    if (b.name === pinnedFirstName && a.name !== pinnedFirstName) return 1;
    if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return combined.map(({ createdMs: _createdMs, ...entry }) => entry);
}

async function getAssetCatalog() {
  const [localModels, localAnimations, driveManifest] = await Promise.all([
    scanLocalGlbDirectory(MODELS_DIR, '/models'),
    scanLocalGlbDirectory(ANIMATIONS_DIR, '/animations'),
    readDriveManifest(),
  ]);

  return {
    models: mergeCategoryAssets(localModels, driveManifest.models, 'y_bot'),
    animations: mergeCategoryAssets(localAnimations, driveManifest.animations, '街舞'),
  };
}

// ---------------------------------------------------------------------------
// Google Drive Public Link Extraction & Safe Proxy Helpers
// ---------------------------------------------------------------------------

function extractDriveFileId(rawInput: unknown): string | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (DRIVE_FILE_ID_RE.test(trimmed)) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host !== 'drive.google.com' &&
    host !== 'drive.usercontent.google.com' &&
    host !== 'docs.google.com'
  ) {
    return null;
  }

  // Pattern 1: /file/d/<FILE_ID>/view or /file/d/<FILE_ID>/edit
  const filePathMatch = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,80})/);
  if (filePathMatch?.[1] && DRIVE_FILE_ID_RE.test(filePathMatch[1])) {
    return filePathMatch[1];
  }

  // Pattern 2: ?id=<FILE_ID> (open, uc, download)
  const idParam = parsed.searchParams.get('id');
  if (idParam && DRIVE_FILE_ID_RE.test(idParam)) {
    return idParam;
  }

  return null;
}

function isAllowedGoogleDownloadHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'drive.google.com' ||
    host === 'drive.usercontent.google.com' ||
    host === 'docs.google.com'
  ) {
    return true;
  }
  if (/^[a-z0-9-]+\.googleusercontent\.com$/.test(host)) {
    return true;
  }
  if (/^[a-z0-9-]+\.drive\.usercontent\.google\.com$/.test(host)) {
    return true;
  }
  return false;
}

function collectSetCookies(res: globalThis.Response, jar: Map<string, string>): void {
  const headersObj = res.headers as Headers & { getSetCookie?: () => string[] };
  const rawCookies =
    typeof headersObj.getSetCookie === 'function'
      ? headersObj.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie') as string]
        : [];

  for (const cookieStr of rawCookies) {
    const firstPart = cookieStr.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      const key = firstPart.slice(0, eqIdx).trim();
      const val = firstPart.slice(eqIdx + 1).trim();
      if (key) jar.set(key, val);
    }
  }
}

function serializeCookieJar(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function parseFilenameFromContentDisposition(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const utf8Match = headerValue.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // fallback below
    }
  }
  const plainMatch = headerValue.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\s]+)/i);
  const raw = plainMatch?.[1] || plainMatch?.[2];
  return raw ? raw.trim() : null;
}

function parseTotalSizeFromContentRange(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const match = headerValue.match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (!match?.[1]) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

async function readUpToBytes(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

async function fetchGoogleSafe(
  initialUrl: string,
  options: {
    range?: string;
    cookieJar: Map<string, string>;
    signal?: AbortSignal;
  }
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 6; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:' || !isAllowedGoogleDownloadHost(parsed.hostname)) {
      throw new Error('网盘重定向目标不在受信任的 Google 下载域名范围内');
    }

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (compatible; CubeBoxAssetProxy/1.0)',
      Accept: '*/*',
    };
    const cookieHeader = serializeCookieJar(options.cookieJar);
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }
    if (options.range) {
      headers.Range = options.range;
    }

    const response = await fetch(currentUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: options.signal,
    });

    collectSetCookies(response, options.cookieJar);

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) {
        throw new Error('Google 网盘重定向响应缺少目标地址');
      }
      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.hostname.toLowerCase() === 'accounts.google.com') {
        throw new Error(
          '该 Google 网盘文件未公开共享，请将文件共享权限设为「知道链接的任何人（查看者）」后重试'
        );
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Google 网盘重定向次数过多，请检查分享链接是否有效');
}

function buildConfirmedDownloadUrlFromHtml(fileId: string, html: string): string | null {
  // Check for access denied or sign-in prompts first
  if (
    /accounts\.google\.com\/ServiceLogin|You need access|Request access|需要访问权限/i.test(html)
  ) {
    throw new Error(
      '该 Google 网盘文件未公开共享，请将文件共享权限设为「知道链接的任何人（查看者）」后重试'
    );
  }

  // Look for Google's large-file virus scan confirmation form inputs
  const hiddenInputs = new Map<string, string>();
  const inputRegex = /<input[^>]+type=["']hidden["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = inputRegex.exec(html)) !== null) {
    const tag = match[0];
    const nameMatch = tag.match(/name=["']([^"']+)["']/i);
    const valMatch = tag.match(/value=["']([^"']*)["']/i);
    if (nameMatch?.[1] && valMatch) {
      hiddenInputs.set(nameMatch[1], valMatch[1]);
    }
  }

  const confirm = hiddenInputs.get('confirm');
  const uuid = hiddenInputs.get('uuid');
  if (confirm || uuid) {
    const params = new URLSearchParams();
    params.set('id', fileId);
    params.set('export', hiddenInputs.get('export') || 'download');
    params.set('confirm', confirm || 't');
    if (uuid) params.set('uuid', uuid);
    const at = hiddenInputs.get('at');
    if (at) params.set('at', at);
    return `https://drive.usercontent.google.com/download?${params.toString()}`;
  }

  // Fallback: extract confirm token from inline query parameter
  const confirmMatch = html.match(/confirm=([0-9A-Za-z_-]+)/i);
  if (confirmMatch?.[1]) {
    const params = new URLSearchParams({
      id: fileId,
      export: 'download',
      confirm: confirmMatch[1],
    });
    return `https://drive.usercontent.google.com/download?${params.toString()}`;
  }

  return null;
}

function setDriveCache(entry: ResolvedDriveFile): void {
  if (driveResolvedCache.size >= DRIVE_CACHE_MAX_ENTRIES) {
    const oldestKey = driveResolvedCache.keys().next().value;
    if (oldestKey) driveResolvedCache.delete(oldestKey);
  }
  driveResolvedCache.set(entry.fileId, entry);
}

async function resolvePublicDriveFile(
  fileId: string,
  forceRefresh = false
): Promise<ResolvedDriveFile> {
  if (!DRIVE_FILE_ID_RE.test(fileId)) {
    throw new Error('无效的 Google 网盘文件 ID');
  }

  const cached = driveResolvedCache.get(fileId);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const cookieJar = new Map<string, string>();
  const initialUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);

  try {
    let { response, finalUrl } = await fetchGoogleSafe(initialUrl, {
      range: 'bytes=0-11',
      cookieJar,
      signal: controller.signal,
    });

    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      throw new Error('未找到该 Google 网盘文件，请确认链接正确且未被删除');
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        '无法访问该网盘文件，请确认共享权限已设为「知道链接的任何人（查看者）」'
      );
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      const htmlBuf = await readUpToBytes(response.body, 256 * 1024);
      const htmlText = htmlBuf.toString('utf8');
      const confirmedUrl = buildConfirmedDownloadUrlFromHtml(fileId, htmlText);
      if (!confirmedUrl) {
        throw new Error(
          'Google 网盘返回了网页而非模型文件，请确认链接指向单个 .glb 文件且已开启公开查看权限'
        );
      }

      const retry = await fetchGoogleSafe(confirmedUrl, {
        range: 'bytes=0-11',
        cookieJar,
        signal: controller.signal,
      });
      response = retry.response;
      finalUrl = retry.finalUrl;

      const retryType = (response.headers.get('content-type') || '').toLowerCase();
      if (retryType.includes('text/html')) {
        await response.body?.cancel().catch(() => {});
        throw new Error(
          '无法绕过网盘下载确认页，请检查文件是否已设为公开可查看，或稍后重试'
        );
      }
    }

    if (response.status !== 200 && response.status !== 206) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Google 网盘响应异常（HTTP ${response.status}）`);
    }

    const headerBytes = await readUpToBytes(response.body, 12);
    const isValidGlb = isValidGlbBuffer(headerBytes);
    const supportsRange = response.status === 206 || response.headers.get('accept-ranges') === 'bytes';
    const contentRange = response.headers.get('content-range');
    const contentLengthHeader = response.headers.get('content-length');
    const sizeBytes =
      parseTotalSizeFromContentRange(contentRange) ??
      (response.status === 200 && contentLengthHeader ? Number(contentLengthHeader) || null : null);

    if (sizeBytes !== null && sizeBytes > MAX_ASSET_BYTES) {
      throw new Error(`网盘文件体积超过上限（最大支持 ${Math.round(MAX_ASSET_BYTES / 1024 / 1024)} MB）`);
    }

    const fileName = parseFilenameFromContentDisposition(
      response.headers.get('content-disposition')
    );

    const resolved: ResolvedDriveFile = {
      fileId,
      downloadUrl: finalUrl,
      cookieHeader: serializeCookieJar(cookieJar),
      sizeBytes,
      fileName,
      supportsRange,
      isValidGlb,
      expiresAt: Date.now() + DRIVE_CACHE_TTL_MS,
    };

    setDriveCache(resolved);
    return resolved;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw new Error('连接 Google 网盘超时，请稍后重试');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function cleanupExpiredUploadSessions(): Promise<void> {
  const now = Date.now();
  for (const [id, session] of uploadSessions.entries()) {
    if (now - session.updatedAt > UPLOAD_SESSION_TTL_MS) {
      uploadSessions.delete(id);
      await fsp.unlink(session.tempPath).catch(() => {});
    }
  }
}

async function cleanupOrphanTempFiles(): Promise<void> {
  try {
    await fsp.mkdir(UPLOAD_TMP_DIR, { recursive: true });
    const entries = await fsp.readdir(UPLOAD_TMP_DIR, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.resolve(UPLOAD_TMP_DIR, entry.name);
      if (fullPath.startsWith(UPLOAD_TMP_DIR + path.sep)) {
        await fsp.unlink(fullPath).catch(() => {});
      }
    }
  } catch {
    // non-fatal cleanup error
  }
}

async function startServer() {
  await Promise.all([
    fsp.mkdir(MODELS_DIR, { recursive: true }),
    fsp.mkdir(ANIMATIONS_DIR, { recursive: true }),
    cleanupOrphanTempFiles(),
  ]);

  const cleanupTimer = setInterval(() => {
    void cleanupExpiredUploadSessions();
  }, 10 * 60 * 1000);
  cleanupTimer.unref?.();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const legacyUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_LEGACY_GLB_BYTES,
      files: 2,
      fields: 6,
    },
  });

  // Always serve live public/models and public/animations directly from disk (supports HTTP Range 206)
  app.use(
    '/models',
    express.static(MODELS_DIR, {
      acceptRanges: true,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
  app.use(
    '/animations',
    express.static(ANIMATIONS_DIR, {
      acceptRanges: true,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );

  // Unified catalog: local files + registered Google Drive public assets
  app.get('/api/assets', async (_req: Request, res: Response) => {
    try {
      const catalog = await getAssetCatalog();
      res.json(catalog);
    } catch (err) {
      console.error('Failed to scan assets:', err);
      res.status(500).json({ error: '读取项目资产列表失败' });
    }
  });

  // -------------------------------------------------------------------------
  // Chunked Local GLB Upload API (bypasses 20-32MB single-request gateway caps)
  // -------------------------------------------------------------------------

  app.post('/api/assets/upload/init', async (req: Request, res: Response) => {
    try {
      const { category, name, totalBytes, totalChunks } = req.body ?? {};
      if (!isValidCategory(category)) {
        res.status(400).json({ error: '资产分类仅支持 models 或 animations' });
        return;
      }
      if (!isValidAssetName(name)) {
        res.status(400).json({ error: '资产名称不合法，仅支持中英文、数字、下划线和短横线' });
        return;
      }
      if (
        typeof totalBytes !== 'number' ||
        !Number.isInteger(totalBytes) ||
        totalBytes < 12 ||
        totalBytes > MAX_ASSET_BYTES
      ) {
        res.status(400).json({
          error: `文件体积不合法，单文件支持最大 ${Math.round(MAX_ASSET_BYTES / 1024 / 1024)} MB`,
        });
        return;
      }
      if (
        typeof totalChunks !== 'number' ||
        !Number.isInteger(totalChunks) ||
        totalChunks < 1 ||
        totalChunks > 256
      ) {
        res.status(400).json({ error: '分片数量参数不合法' });
        return;
      }

      await cleanupExpiredUploadSessions();
      if (uploadSessions.size >= 20) {
        res.status(429).json({ error: '当前并发上传任务过多，请稍后再试' });
        return;
      }

      const uploadId = crypto.randomBytes(16).toString('hex');
      const tempPath = resolveSafeTempPath(uploadId);
      await fsp.mkdir(UPLOAD_TMP_DIR, { recursive: true });
      await fsp.writeFile(tempPath, Buffer.alloc(0));

      const now = Date.now();
      uploadSessions.set(uploadId, {
        uploadId,
        category,
        name: name.trim(),
        totalBytes,
        totalChunks,
        receivedChunks: 0,
        receivedBytes: 0,
        tempPath,
        createdAt: now,
        updatedAt: now,
      });

      res.status(201).json({
        uploadId,
        maxChunkBytes: MAX_CHUNK_BYTES,
      });
    } catch (err) {
      console.error('Failed to init chunk upload:', err);
      res.status(500).json({ error: '初始化分片上传失败' });
    }
  });

  app.post(
    '/api/assets/upload/chunk',
    express.raw({ type: 'application/octet-stream', limit: MAX_CHUNK_BYTES }),
    async (req: Request, res: Response) => {
      try {
        const uploadId = String(req.headers['x-upload-id'] || '').trim();
        const chunkIndexRaw = req.headers['x-chunk-index'];
        const chunkIndex = Number(chunkIndexRaw);

        if (!UPLOAD_ID_RE.test(uploadId)) {
          res.status(400).json({ error: '无效的上传会话 ID' });
          return;
        }
        const session = uploadSessions.get(uploadId);
        if (!session) {
          res.status(404).json({ error: '上传会话不存在或已过期，请重新上传' });
          return;
        }
        if (!Number.isInteger(chunkIndex) || chunkIndex !== session.receivedChunks) {
          res.status(409).json({
            error: `分片顺序异常，期望第 ${session.receivedChunks + 1} 片`,
          });
          return;
        }

        const chunkBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (chunkBuffer.length === 0) {
          res.status(400).json({ error: '分片数据为空' });
          return;
        }
        if (chunkIndex === 0 && !isValidGlbBuffer(chunkBuffer)) {
          uploadSessions.delete(uploadId);
          await fsp.unlink(session.tempPath).catch(() => {});
          res.status(400).json({ error: '文件不是有效的二进制 GLB 格式' });
          return;
        }
        if (session.receivedBytes + chunkBuffer.length > session.totalBytes) {
          uploadSessions.delete(uploadId);
          await fsp.unlink(session.tempPath).catch(() => {});
          res.status(400).json({ error: '分片总大小超出声明的文件体积' });
          return;
        }

        await fsp.appendFile(session.tempPath, chunkBuffer);
        session.receivedChunks += 1;
        session.receivedBytes += chunkBuffer.length;
        session.updatedAt = Date.now();

        res.json({
          receivedChunks: session.receivedChunks,
          receivedBytes: session.receivedBytes,
        });
      } catch (err) {
        console.error('Failed to process upload chunk:', err);
        res.status(500).json({ error: '写入上传分片失败' });
      }
    }
  );

  app.post('/api/assets/upload/complete', async (req: Request, res: Response) => {
    try {
      const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';
      if (!UPLOAD_ID_RE.test(uploadId)) {
        res.status(400).json({ error: '无效的上传会话 ID' });
        return;
      }
      const session = uploadSessions.get(uploadId);
      if (!session) {
        res.status(404).json({ error: '上传会话不存在或已过期' });
        return;
      }

      if (
        session.receivedChunks !== session.totalChunks ||
        session.receivedBytes !== session.totalBytes
      ) {
        res.status(400).json({ error: '文件分片尚未上传完整，无法合并保存' });
        return;
      }

      const baseDir = session.category === 'models' ? MODELS_DIR : ANIMATIONS_DIR;
      const targetPath = resolveSafeGlbPath(baseDir, session.name);
      await fsp.mkdir(baseDir, { recursive: true });
      await fsp.rename(session.tempPath, targetPath);
      uploadSessions.delete(uploadId);

      const catalog = await getAssetCatalog();
      res.status(201).json({
        saved: {
          category: session.category,
          name: session.name,
        },
        catalog,
      });
    } catch (err) {
      console.error('Failed to finalize chunk upload:', err);
      const msg = err instanceof Error ? err.message : '合并保存文件失败';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/assets/upload/abort', async (req: Request, res: Response) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId.trim() : '';
    if (UPLOAD_ID_RE.test(uploadId)) {
      const session = uploadSessions.get(uploadId);
      if (session) {
        uploadSessions.delete(uploadId);
        await fsp.unlink(session.tempPath).catch(() => {});
      }
    }
    res.json({ aborted: true });
  });

  // Legacy single-shot multipart upload (kept for compatibility with small files)
  app.post(
    '/api/assets/upload',
    legacyUpload.fields([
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

  // -------------------------------------------------------------------------
  // Google Drive Public Link Inspection, Registration & Range Proxy API
  // -------------------------------------------------------------------------

  app.post('/api/drive/inspect', async (req: Request, res: Response) => {
    try {
      const fileId = extractDriveFileId(req.body?.urlOrId);
      if (!fileId) {
        res.status(400).json({
          error: '未能识别有效的 Google 网盘链接，请粘贴形如 https://drive.google.com/file/d/.../view 的公开分享链接',
        });
        return;
      }

      const info = await resolvePublicDriveFile(fileId, true);
      if (!info.isValidGlb) {
        res.status(400).json({
          error: '检测到该网盘文件不是有效的二进制 .glb 模型格式，请上传 .glb 文件后重试',
        });
        return;
      }

      const suggestedName = info.fileName
        ? sanitizeSuggestedName(info.fileName)
        : `drive_${fileId.slice(0, 8)}`;

      res.json({
        fileId: info.fileId,
        fileName: info.fileName,
        suggestedName,
        sizeBytes: info.sizeBytes,
        supportsRange: info.supportsRange,
        isValidGlb: info.isValidGlb,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '检测 Google 网盘链接失败';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/drive/register', async (req: Request, res: Response) => {
    try {
      const { urlOrId, category, name } = req.body ?? {};
      if (!isValidCategory(category)) {
        res.status(400).json({ error: '资产分类仅支持 models 或 animations' });
        return;
      }
      if (!isValidAssetName(name)) {
        res.status(400).json({ error: '资产名称不合法，仅支持中英文、数字、下划线和短横线' });
        return;
      }

      const fileId = extractDriveFileId(urlOrId);
      if (!fileId) {
        res.status(400).json({ error: '无效的 Google 网盘公开分享链接或文件 ID' });
        return;
      }

      const info = await resolvePublicDriveFile(fileId, false);
      if (!info.isValidGlb) {
        res.status(400).json({
          error: '该网盘文件不是有效的二进制 .glb 模型格式，无法添加',
        });
        return;
      }

      const trimmedName = name.trim();
      const manifest = await readDriveManifest();
      const list = category === 'models' ? manifest.models : manifest.animations;

      // Replace existing Drive entry with same name or same driveFileId in this category
      const filtered = list.filter(
        (item) => item.name !== trimmedName && item.driveFileId !== fileId
      );
      const entry: DriveManifestEntry = {
        id: `gdrive_${category}_${trimmedName}`,
        name: trimmedName,
        driveFileId: fileId,
        sizeBytes: info.sizeBytes ?? undefined,
        updatedAt: Date.now(),
      };
      filtered.push(entry);

      if (category === 'models') {
        manifest.models = filtered;
      } else {
        manifest.animations = filtered;
      }

      await writeDriveManifest(manifest);
      const catalog = await getAssetCatalog();
      res.status(201).json({
        registered: { category, name: trimmedName, driveFileId: fileId },
        catalog,
      });
    } catch (err) {
      console.error('Failed to register Drive asset:', err);
      const msg = err instanceof Error ? err.message : '添加 Google 网盘资产失败';
      res.status(400).json({ error: msg });
    }
  });

  app.get('/api/drive/meta/:fileId', async (req: Request, res: Response) => {
    try {
      const fileId = String(req.params.fileId || '').trim();
      if (!DRIVE_FILE_ID_RE.test(fileId)) {
        res.status(400).json({ error: '无效的 Google 网盘文件 ID' });
        return;
      }

      const info = await resolvePublicDriveFile(fileId, false);
      res.json({
        fileId: info.fileId,
        fileName: info.fileName,
        sizeBytes: info.sizeBytes,
        supportsRange: info.supportsRange,
        isValidGlb: info.isValidGlb,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '读取 Google 网盘文件信息失败';
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/drive/chunk/:fileId', async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '').trim();
    if (!DRIVE_FILE_ID_RE.test(fileId)) {
      res.status(400).json({ error: '无效的 Google 网盘文件 ID' });
      return;
    }

    const incomingRange = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    let validatedRange: string | undefined;

    if (incomingRange) {
      const match = incomingRange.match(/^bytes=(\d+)-(\d+)$/);
      if (!match) {
        res.status(416).json({ error: '不支持的 Range 字节范围格式' });
        return;
      }
      const start = Number(match[1]);
      const end = Number(match[2]);
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        end < start ||
        end - start + 1 > MAX_CHUNK_BYTES ||
        end >= MAX_ASSET_BYTES
      ) {
        res.status(416).json({ error: '单次分片范围超出允许区间（单片最大 8 MB）' });
        return;
      }
      validatedRange = `bytes=${start}-${end}`;
    }

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const fetchChunk = async (forceRefresh: boolean) => {
      const info = await resolvePublicDriveFile(fileId, forceRefresh);

      if (
        !validatedRange &&
        info.sizeBytes !== null &&
        info.sizeBytes > MAX_DIRECT_STREAM_BYTES
      ) {
        res.status(416).json({
          error: '大体积网盘文件请通过分片 Range 请求加载',
          sizeBytes: info.sizeBytes,
        });
        return null;
      }

      const cookieJar = new Map<string, string>();
      if (info.cookieHeader) {
        for (const pair of info.cookieHeader.split(';')) {
          const idx = pair.indexOf('=');
          if (idx > 0) {
            cookieJar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
          }
        }
      }

      const { response } = await fetchGoogleSafe(info.downloadUrl, {
        range: validatedRange,
        cookieJar,
        signal: abortController.signal,
      });
      return response;
    };

    try {
      let upstream = await fetchChunk(false);
      if (!upstream) return;

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        upstream.status === 401 ||
        upstream.status === 403 ||
        upstream.status === 410 ||
        contentType.includes('text/html')
      ) {
        await upstream.body?.cancel().catch(() => {});
        upstream = await fetchChunk(true);
        if (!upstream) return;
      }

      const finalType = (upstream.headers.get('content-type') || '').toLowerCase();
      if ((upstream.status !== 200 && upstream.status !== 206) || finalType.includes('text/html')) {
        await upstream.body?.cancel().catch(() => {});
        res.status(502).json({ error: '从 Google 网盘读取文件分片失败，请稍后重试' });
        return;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', 'model/gltf-binary');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=300');

      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as WebReadableStream);
      nodeStream.on('error', (err) => {
        if (!res.headersSent) {
          res.status(502).json({ error: '网盘分片传输中断' });
        } else {
          res.destroy(err);
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return;
      }
      console.error('Drive chunk proxy error:', err);
      if (!res.headersSent) {
        const msg = err instanceof Error ? err.message : '读取网盘模型分片失败';
        res.status(502).json({ error: msg });
      }
    }
  });

  // Delete local GLB file or unregister Google Drive manifest entry
  app.delete('/api/assets/:type/:name', async (req: Request, res: Response) => {
    try {
      const { type, name } = req.params;
      const requestedSource = typeof req.query.source === 'string' ? req.query.source : '';

      if (!isValidCategory(type)) {
        res.status(400).json({ error: '资产类型仅支持 models 或 animations' });
        return;
      }

      const decodedName = typeof name === 'string' ? name.trim() : '';
      if (!isValidAssetName(decodedName)) {
        res.status(400).json({ error: '资产名称不合法' });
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

      let deletedSource: AssetSource | null = null;

      if (requestedSource === 'gdrive') {
        const manifest = await readDriveManifest();
        const list = type === 'models' ? manifest.models : manifest.animations;
        const nextList = list.filter((item) => item.name !== decodedName);
        if (nextList.length === list.length) {
          res.status(404).json({ error: '未找到要移除的网盘资产记录' });
          return;
        }
        if (type === 'models') manifest.models = nextList;
        else manifest.animations = nextList;
        await writeDriveManifest(manifest);
        deletedSource = 'gdrive';
      } else {
        const baseDir = type === 'models' ? MODELS_DIR : ANIMATIONS_DIR;
        const targetPath = resolveSafeGlbPath(baseDir, decodedName);

        if (fs.existsSync(targetPath)) {
          await fsp.unlink(targetPath);
          deletedSource = 'local';
        } else {
          // Fallback: check if it exists in Google Drive manifest
          const manifest = await readDriveManifest();
          const list = type === 'models' ? manifest.models : manifest.animations;
          const nextList = list.filter((item) => item.name !== decodedName);
          if (nextList.length !== list.length) {
            if (type === 'models') manifest.models = nextList;
            else manifest.animations = nextList;
            await writeDriveManifest(manifest);
            deletedSource = 'gdrive';
          }
        }
      }

      if (!deletedSource) {
        res.status(404).json({ error: '未找到要删除的文件' });
        return;
      }

      const catalog = await getAssetCatalog();
      res.json({ deleted: { type, name: decodedName, source: deletedSource }, catalog });
    } catch (err) {
      console.error('Failed to delete GLB asset:', err);
      const msg = err instanceof Error ? err.message : '删除文件失败';
      res.status(500).json({ error: msg });
    }
  });

  // Structured error handler for upload limits & API errors
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: '单次直传文件过大，请使用分片上传接口' });
        return;
      }
      res.status(400).json({ error: `上传参数错误：${err.message}` });
      return;
    }
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.too.large'
    ) {
      res.status(413).json({ error: '单个上传分片不能超过 8 MB' });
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
