import { BUILTIN_ANIMATIONS, BUILTIN_MODELS } from 'virtual:builtin-assets';
import { getCachedGlb, putCachedGlb } from './assetCache';

export type AssetCategory = 'models' | 'animations';
export type AssetSource = 'local' | 'remote';

export interface ModelAsset {
  id: string;
  name: string;
  url: string;
  updatedAt?: number;
  source: AssetSource;
  sizeBytes?: number;
}

export interface AnimationAsset {
  id: string;
  name: string;
  url: string;
  updatedAt?: number;
  source: AssetSource;
  sizeBytes?: number;
}

export interface AssetCatalogResponse {
  models: ModelAsset[];
  animations: AnimationAsset[];
  remoteError?: string | null;
}

export interface RemoteStorageStatus {
  configured: boolean;
  connected: boolean;
  baseUrl: string;
  host: string | null;
  authRequired: boolean;
  error?: string;
}

export interface UploadSplitResponse {
  saved: {
    model?: string;
    animation?: string;
  };
  catalog: AssetCatalogResponse;
}

export interface UploadProgressInfo {
  label: string;
  loadedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  totalChunks: number;
  percent: number;
}

export interface DownloadProgressInfo {
  assetName: string;
  source: AssetSource;
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface DeleteAssetResponse {
  deleted: {
    type: AssetCategory;
    name: string;
  };
  catalog: AssetCatalogResponse;
}

interface RemoteAssetRaw {
  name: string;
  sizeBytes?: number;
  updatedAt?: number;
}

const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks stay well under typical Nginx limits
const DOWNLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB HTTP Range chunks
const CHUNKED_DOWNLOAD_THRESHOLD = 6 * 1024 * 1024; // Switch to Range chunking above 6 MB
const GLB_MAGIC_UINT32 = 0x46546c67; // "glTF" little-endian

// In-memory-only admin write token (never persisted to localStorage or source code)
let cachedAdminToken: string | null = null;

export function getAdminToken(): string | null {
  return cachedAdminToken;
}

export function setAdminToken(token: string | null): void {
  const trimmed = token?.trim() || '';
  cachedAdminToken = trimmed ? trimmed : null;
}

export function clearAdminToken(): void {
  cachedAdminToken = null;
}

const DEFAULT_REMOTE_API_BASE_URL = 'https://www.fungis.site/get_geo_pg';

export function getRemoteApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL || '').trim();
  if (!raw) return DEFAULT_REMOTE_API_BASE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    // Compatibility guard: Tomcat context path on fungis.site is /get_geo_pg
    if (
      (parsed.hostname === 'www.fungis.site' || parsed.hostname === 'fungis.site') &&
      (parsed.pathname === '' || parsed.pathname === '/')
    ) {
      return `${parsed.origin}/get_geo_pg`;
    }
    return raw.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getRemoteApiHost(): string | null {
  const base = getRemoteApiBaseUrl();
  if (!base) return null;
  try {
    return new URL(base).host;
  } catch {
    return null;
  }
}

const FALLBACK_MODELS: ModelAsset[] = [
  {
    id: 'local_y_bot',
    name: 'y_bot',
    url: '/models/y_bot.glb',
    source: 'local',
  },
];

const FALLBACK_ANIMATIONS: AnimationAsset[] = [
  {
    id: 'local_街舞',
    name: '街舞',
    url: encodeURI('/animations/街舞.glb'),
    source: 'local',
  },
];

export const MODEL_ASSETS: ModelAsset[] =
  BUILTIN_MODELS.length > 0 ? BUILTIN_MODELS : FALLBACK_MODELS;

export const ANIMATION_ASSETS: AnimationAsset[] =
  BUILTIN_ANIMATIONS.length > 0 ? BUILTIN_ANIMATIONS : FALLBACK_ANIMATIONS;

export function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '未知大小';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function hasValidGlbMagic(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new DataView(buffer, 0, 4);
  return view.getUint32(0, true) === GLB_MAGIC_UINT32;
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (cachedAdminToken) {
    headers.Authorization = `Bearer ${cachedAdminToken}`;
  }
  return headers;
}

export async function checkRemoteStorageStatus(): Promise<RemoteStorageStatus> {
  const baseUrl = getRemoteApiBaseUrl();
  const host = getRemoteApiHost();

  if (!baseUrl) {
    return {
      configured: false,
      connected: false,
      baseUrl: '',
      host: null,
      authRequired: false,
      error: '尚未配置 VITE_API_BASE_URL 环境变量',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(`${baseUrl}/api/glb-storage/health?_t=${Date.now()}`, {
      method: 'GET',
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return {
        configured: true,
        connected: false,
        baseUrl,
        host,
        authRequired: true,
        error: '服务端返回了非 JSON 响应，请检查 VITE_API_BASE_URL 路径前缀是否正确',
      };
    }
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      authRequired?: boolean;
      error?: string;
    };
    if (!res.ok || body.ok === false) {
      return {
        configured: true,
        connected: false,
        baseUrl,
        host,
        authRequired: Boolean(body.authRequired),
        error: body.error || `云服务器返回 HTTP ${res.status}`,
      };
    }
    return {
      configured: true,
      connected: true,
      baseUrl,
      host,
      authRequired: body.authRequired !== false,
    };
  } catch (err) {
    const msg =
      (err as Error)?.name === 'AbortError'
        ? '连接云服务器超时，请检查服务是否已启动'
        : '无法连接到 Spring Boot 云服务器，请检查域名、HTTPS 与 CORS 配置';
    return {
      configured: true,
      connected: false,
      baseUrl,
      host,
      authRequired: true,
      error: msg,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function verifyAdminToken(token: string): Promise<void> {
  const baseUrl = getRemoteApiBaseUrl();
  if (!baseUrl) {
    throw new Error('请先配置 VITE_API_BASE_URL 指向你的 Spring Boot 云服务器');
  }
  const trimmed = token.trim();
  if (!trimmed) {
    throw new Error('请输入管理员上传口令');
  }

  const res = await fetch(`${baseUrl}/api/glb-storage/auth/verify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${trimmed}`,
    },
  });

  if (res.status === 401 || res.status === 403) {
    throw new Error('管理员口令不正确，请检查 Spring Boot 中的 GLB_STORAGE_TOKEN 配置');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `口令校验失败（HTTP ${res.status}）`);
  }

  cachedAdminToken = trimmed;
}

function mergeWithRemoteCategory(
  builtins: ModelAsset[],
  remotes: RemoteAssetRaw[],
  category: AssetCategory,
  baseUrl: string,
  pinnedFirstName: string
): ModelAsset[] {
  const remoteMapped: ModelAsset[] = remotes
    .filter((item) => item && typeof item.name === 'string' && item.name.trim().length > 0)
    .map((item) => {
      const updatedAt = typeof item.updatedAt === 'number' ? item.updatedAt : Date.now();
      return {
        id: `remote_${category}_${item.name}`,
        name: item.name,
        url: `${baseUrl}/api/glb-storage/files/${category}/${encodeURIComponent(item.name)}?v=${updatedAt}`,
        updatedAt,
        source: 'remote',
        sizeBytes: typeof item.sizeBytes === 'number' ? item.sizeBytes : undefined,
      };
    });

  // Remote assets take precedence if a user uploaded an asset with the same name
  const remoteNames = new Set(remoteMapped.map((item) => item.name));
  const combined: ModelAsset[] = [
    ...builtins.filter((b) => !remoteNames.has(b.name)),
    ...remoteMapped,
  ];

  combined.sort((a, b) => {
    if (a.name === pinnedFirstName && b.name !== pinnedFirstName) return -1;
    if (b.name === pinnedFirstName && a.name !== pinnedFirstName) return 1;
    if (a.source !== b.source) return a.source === 'remote' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return combined;
}

export async function fetchAssetCatalog(): Promise<AssetCatalogResponse> {
  const baseUrl = getRemoteApiBaseUrl();
  if (!baseUrl) {
    return {
      models: MODEL_ASSETS,
      animations: ANIMATION_ASSETS,
      remoteError: null,
    };
  }

  try {
    const response = await fetch(`${baseUrl}/api/glb-storage/assets?_t=${Date.now()}`, {
      method: 'GET',
    });
    if (!response.ok) {
      throw new Error(`云端资产目录请求失败（HTTP ${response.status}）`);
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      throw new Error('云端资产目录返回了非 JSON 响应，请检查 VITE_API_BASE_URL 路径前缀');
    }
    const data = (await response.json()) as {
      models?: RemoteAssetRaw[];
      animations?: RemoteAssetRaw[];
    };

    return {
      models: mergeWithRemoteCategory(
        MODEL_ASSETS,
        Array.isArray(data.models) ? data.models : [],
        'models',
        baseUrl,
        'y_bot'
      ),
      animations: mergeWithRemoteCategory(
        ANIMATION_ASSETS,
        Array.isArray(data.animations) ? data.animations : [],
        'animations',
        baseUrl,
        '街舞'
      ),
      remoteError: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '读取云服务器资产列表失败';
    return {
      models: MODEL_ASSETS,
      animations: ANIMATION_ASSETS,
      remoteError: msg,
    };
  }
}

async function uploadSingleGlbChunked(
  category: AssetCategory,
  name: string,
  blob: Blob,
  label: string,
  onProgress?: (info: UploadProgressInfo) => void
): Promise<void> {
  const baseUrl = getRemoteApiBaseUrl();
  if (!baseUrl) {
    throw new Error('尚未配置 Spring Boot 云服务器地址（VITE_API_BASE_URL），无法上传大文件');
  }

  const totalBytes = blob.size;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / UPLOAD_CHUNK_BYTES));

  const initRes = await fetch(`${baseUrl}/api/glb-storage/upload/init`, {
    method: 'POST',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      category,
      name,
      totalBytes,
      totalChunks,
    }),
  });

  if (initRes.status === 401 || initRes.status === 403) {
    clearAdminToken();
    throw new Error('管理员口令未验证或已失效，请重新验证后再上传');
  }

  const initBody = (await initRes.json().catch(() => ({}))) as {
    uploadId?: string;
    error?: string;
  };
  if (!initRes.ok || !initBody.uploadId) {
    throw new Error(initBody.error || '初始化云端分片上传失败');
  }

  const uploadId = initBody.uploadId;
  let uploadedBytes = 0;

  try {
    for (let index = 0; index < totalChunks; index++) {
      const start = index * UPLOAD_CHUNK_BYTES;
      const end = Math.min(totalBytes, start + UPLOAD_CHUNK_BYTES);
      const chunkBlob = blob.slice(start, end);

      let attempt = 0;
      let chunkOk = false;
      let lastError = '上传分片失败';

      while (attempt < 3 && !chunkOk) {
        attempt++;
        const chunkRes = await fetch(`${baseUrl}/api/glb-storage/upload/chunk`, {
          method: 'POST',
          headers: buildAuthHeaders({
            'Content-Type': 'application/octet-stream',
            'X-Upload-Id': uploadId,
            'X-Chunk-Index': String(index),
          }),
          body: chunkBlob,
        });

        if (chunkRes.ok) {
          chunkOk = true;
        } else {
          if (chunkRes.status === 401 || chunkRes.status === 403) {
            clearAdminToken();
            throw new Error('管理员口令失效，上传已中止');
          }
          const errBody = (await chunkRes.json().catch(() => ({}))) as { error?: string };
          lastError = errBody.error || `上传分片 ${index + 1}/${totalChunks} 失败`;
          if (chunkRes.status >= 400 && chunkRes.status < 500) {
            throw new Error(lastError);
          }
        }
      }

      if (!chunkOk) {
        throw new Error(lastError);
      }

      uploadedBytes = end;
      onProgress?.({
        label,
        loadedBytes: uploadedBytes,
        totalBytes,
        chunkIndex: index + 1,
        totalChunks,
        percent: Math.min(100, Math.round((uploadedBytes / totalBytes) * 100)),
      });
    }

    const completeRes = await fetch(`${baseUrl}/api/glb-storage/upload/complete`, {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ uploadId }),
    });
    const completeBody = (await completeRes.json().catch(() => ({}))) as {
      error?: string;
    };
    if (!completeRes.ok) {
      throw new Error(completeBody.error || '云服务器合并保存文件失败');
    }
  } catch (err) {
    await fetch(`${baseUrl}/api/glb-storage/upload/abort`, {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ uploadId }),
    }).catch(() => {});
    throw err;
  }
}

export async function uploadSplitAssets(
  payload: {
    modelName?: string;
    modelGlb?: Blob;
    animationName?: string;
    animationGlb?: Blob;
  },
  onProgress?: (info: UploadProgressInfo) => void
): Promise<UploadSplitResponse> {
  const saved: { model?: string; animation?: string } = {};

  if (payload.modelGlb && payload.modelName) {
    await uploadSingleGlbChunked(
      'models',
      payload.modelName,
      payload.modelGlb,
      `模型 ${payload.modelName}`,
      onProgress
    );
    saved.model = payload.modelName;
  }

  if (payload.animationGlb && payload.animationName) {
    await uploadSingleGlbChunked(
      'animations',
      payload.animationName,
      payload.animationGlb,
      `动作 ${payload.animationName}`,
      onProgress
    );
    saved.animation = payload.animationName;
  }

  if (!saved.model && !saved.animation) {
    throw new Error('请至少上传一个模型或动作 GLB 文件');
  }

  const catalog = await fetchAssetCatalog();
  return { saved, catalog };
}

export async function deleteRemoteAsset(
  type: AssetCategory,
  name: string
): Promise<DeleteAssetResponse> {
  const baseUrl = getRemoteApiBaseUrl();
  if (!baseUrl) {
    throw new Error('未配置云服务器地址，无法删除云端资产');
  }

  const response = await fetch(
    `${baseUrl}/api/glb-storage/files/${encodeURIComponent(type)}/${encodeURIComponent(name)}`,
    {
      method: 'DELETE',
      headers: buildAuthHeaders(),
    }
  );

  if (response.status === 401 || response.status === 403) {
    clearAdminToken();
    throw new Error('删除云端文件需要验证管理员口令');
  }

  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new Error(body.error || '删除云服务器文件失败，请稍后重试');
  }

  const catalog = await fetchAssetCatalog();
  return { deleted: { type, name }, catalog };
}

async function fetchRangeChunkWithRetry(
  url: string,
  start: number,
  end: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('已取消加载', 'AbortError');
    }
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Range: `bytes=${start}-${end}` },
        signal,
      });
      if (res.status !== 206 && res.status !== 200) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `分片下载失败（HTTP ${res.status}）`);
      }
      const chunkBuf = await res.arrayBuffer();
      return new Uint8Array(chunkBuf);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      lastError = err instanceof Error ? err : new Error('分片下载中断');
    }
  }
  throw lastError ?? new Error('分片下载失败，请稍后重试');
}

async function downloadInRangeChunks(
  url: string,
  totalBytes: number,
  assetName: string,
  source: AssetSource,
  signal?: AbortSignal,
  onProgress?: (info: DownloadProgressInfo) => void
): Promise<ArrayBuffer> {
  const assembled = new Uint8Array(totalBytes);
  let offset = 0;

  onProgress?.({
    assetName,
    source,
    loadedBytes: 0,
    totalBytes,
    percent: 0,
  });

  while (offset < totalBytes) {
    const end = Math.min(totalBytes - 1, offset + DOWNLOAD_CHUNK_BYTES - 1);
    const chunk = await fetchRangeChunkWithRetry(url, offset, end, signal);

    if (chunk.byteLength === 0) {
      throw new Error('分片下载返回空数据，请重试');
    }

    const expectedLen = end - offset + 1;
    if (offset === 0 && chunk.byteLength === totalBytes) {
      assembled.set(chunk, 0);
      offset = totalBytes;
    } else {
      const copyLen = Math.min(chunk.byteLength, expectedLen, totalBytes - offset);
      assembled.set(chunk.subarray(0, copyLen), offset);
      offset += copyLen;
    }

    onProgress?.({
      assetName,
      source,
      loadedBytes: offset,
      totalBytes,
      percent: Math.min(100, Math.round((offset / totalBytes) * 100)),
    });
  }

  return assembled.buffer;
}

async function downloadStreamingSingle(
  url: string,
  knownSize: number | null,
  assetName: string,
  source: AssetSource,
  signal?: AbortSignal,
  onProgress?: (info: DownloadProgressInfo) => void
): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `加载资产失败（HTTP ${res.status}）`);
  }

  const headerLen = Number(res.headers.get('content-length') || 0);
  const totalBytes = headerLen > 0 ? headerLen : knownSize;

  if (!res.body) {
    return res.arrayBuffer();
  }

  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loadedBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        parts.push(value);
        loadedBytes += value.byteLength;
        onProgress?.({
          assetName,
          source,
          loadedBytes,
          totalBytes,
          percent: totalBytes ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100)) : null,
        });
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(loadedBytes);
  let pos = 0;
  for (const part of parts) {
    merged.set(part, pos);
    pos += part.byteLength;
  }
  return merged.buffer;
}

export async function loadGlbBinaryWithCache(
  asset: Pick<ModelAsset, 'name' | 'url' | 'source' | 'sizeBytes'>,
  options?: {
    signal?: AbortSignal;
    onProgress?: (info: DownloadProgressInfo) => void;
  }
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  const cached = await getCachedGlb(asset.url);
  if (cached && hasValidGlbMagic(cached)) {
    return { buffer: cached, fromCache: true };
  }

  const totalBytes =
    typeof asset.sizeBytes === 'number' && asset.sizeBytes > 0 ? asset.sizeBytes : null;

  let buffer: ArrayBuffer;
  if (totalBytes !== null && totalBytes > CHUNKED_DOWNLOAD_THRESHOLD) {
    buffer = await downloadInRangeChunks(
      asset.url,
      totalBytes,
      asset.name,
      asset.source,
      options?.signal,
      options?.onProgress
    );
  } else {
    buffer = await downloadStreamingSingle(
      asset.url,
      totalBytes,
      asset.name,
      asset.source,
      options?.signal,
      options?.onProgress
    );
  }

  if (!hasValidGlbMagic(buffer)) {
    throw new Error(`资产「${asset.name}」不是有效的二进制 GLB 文件`);
  }

  void putCachedGlb(asset.url, buffer);

  return { buffer, fromCache: false };
}
