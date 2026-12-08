import { getCachedGlb, putCachedGlb } from './assetCache';

export type AssetCategory = 'models' | 'animations';
export type AssetSource = 'local' | 'gdrive';

export interface ModelAsset {
  id: string;
  name: string;
  url: string;
  updatedAt?: number;
  source?: AssetSource;
  sizeBytes?: number;
  driveFileId?: string;
}

export interface AnimationAsset {
  id: string;
  name: string;
  url: string;
  updatedAt?: number;
  source?: AssetSource;
  sizeBytes?: number;
  driveFileId?: string;
}

export interface AssetCatalogResponse {
  models: ModelAsset[];
  animations: AnimationAsset[];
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

export interface DriveInspectResult {
  fileId: string;
  fileName: string | null;
  suggestedName: string;
  sizeBytes: number | null;
  supportsRange: boolean;
  isValidGlb: boolean;
}

export interface RegisterDriveResponse {
  registered: {
    category: AssetCategory;
    name: string;
    driveFileId: string;
  };
  catalog: AssetCatalogResponse;
}

export interface DeleteAssetResponse {
  deleted: {
    type: AssetCategory;
    name: string;
    source?: AssetSource;
  };
  catalog: AssetCatalogResponse;
}

const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks safely stay far below 20-32MB gateways
const DOWNLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB HTTP Range chunks for large models
const CHUNKED_DOWNLOAD_THRESHOLD = 6 * 1024 * 1024; // Stream via Range chunks above 6 MB
const GLB_MAGIC_UINT32 = 0x46546c67; // "glTF" little-endian

export const MODEL_ASSETS: ModelAsset[] = [
  {
    id: 'y_bot',
    name: 'y_bot',
    url: '/models/y_bot.glb',
    source: 'local',
  },
];

export const ANIMATION_ASSETS: AnimationAsset[] = [
  {
    id: 'street_dance',
    name: '街舞',
    url: encodeURI('/animations/街舞.glb'),
    source: 'local',
  },
];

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

export async function fetchAssetCatalog(): Promise<AssetCatalogResponse> {
  const response = await fetch('/api/assets', { cache: 'no-store' });
  if (!response.ok) {
    throw new Error('读取项目资产清单失败');
  }
  const data = (await response.json()) as AssetCatalogResponse;
  return {
    models: Array.isArray(data.models) && data.models.length > 0 ? data.models : MODEL_ASSETS,
    animations:
      Array.isArray(data.animations) && data.animations.length > 0
        ? data.animations
        : ANIMATION_ASSETS,
  };
}

async function uploadSingleGlbChunked(
  category: AssetCategory,
  name: string,
  blob: Blob,
  label: string,
  onProgress?: (info: UploadProgressInfo) => void
): Promise<AssetCatalogResponse> {
  const totalBytes = blob.size;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / UPLOAD_CHUNK_BYTES));

  const initRes = await fetch('/api/assets/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category,
      name,
      totalBytes,
      totalChunks,
    }),
  });

  const initBody = (await initRes.json().catch(() => ({}))) as {
    uploadId?: string;
    error?: string;
  };
  if (!initRes.ok || !initBody.uploadId) {
    throw new Error(initBody.error || '初始化大文件分片上传失败');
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
        const chunkRes = await fetch('/api/assets/upload/chunk', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Upload-Id': uploadId,
            'X-Chunk-Index': String(index),
          },
          body: chunkBlob,
        });

        if (chunkRes.ok) {
          chunkOk = true;
        } else {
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

    const completeRes = await fetch('/api/assets/upload/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId }),
    });
    const completeBody = (await completeRes.json().catch(() => ({}))) as {
      catalog?: AssetCatalogResponse;
      error?: string;
    };
    if (!completeRes.ok || !completeBody.catalog) {
      throw new Error(completeBody.error || '合并保存上传文件失败');
    }
    return completeBody.catalog;
  } catch (err) {
    await fetch('/api/assets/upload/abort', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
  let latestCatalog: AssetCatalogResponse | null = null;

  if (payload.modelGlb && payload.modelName) {
    latestCatalog = await uploadSingleGlbChunked(
      'models',
      payload.modelName,
      payload.modelGlb,
      `模型 ${payload.modelName}`,
      onProgress
    );
    saved.model = payload.modelName;
  }

  if (payload.animationGlb && payload.animationName) {
    latestCatalog = await uploadSingleGlbChunked(
      'animations',
      payload.animationName,
      payload.animationGlb,
      `动作 ${payload.animationName}`,
      onProgress
    );
    saved.animation = payload.animationName;
  }

  if (!latestCatalog) {
    throw new Error('请至少上传一个模型或动作 GLB 文件');
  }

  return { saved, catalog: latestCatalog };
}

export async function inspectDriveLink(urlOrId: string): Promise<DriveInspectResult> {
  const response = await fetch('/api/drive/inspect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urlOrId }),
  });
  const body = (await response.json().catch(() => ({}))) as Partial<DriveInspectResult> & {
    error?: string;
  };
  if (!response.ok || !body.fileId) {
    throw new Error(body.error || '检测 Google 网盘链接失败，请检查分享权限');
  }
  return body as DriveInspectResult;
}

export async function registerDriveAsset(payload: {
  urlOrId: string;
  category: AssetCategory;
  name: string;
}): Promise<RegisterDriveResponse> {
  const response = await fetch('/api/drive/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await response.json().catch(() => ({}))) as Partial<RegisterDriveResponse> & {
    error?: string;
  };
  if (!response.ok || !body.catalog || !body.registered) {
    throw new Error(body.error || '添加网盘资产失败，请稍后重试');
  }
  return body as RegisterDriveResponse;
}

export async function deleteProjectAsset(
  type: AssetCategory,
  name: string,
  source?: AssetSource
): Promise<DeleteAssetResponse> {
  const query = source ? `?source=${encodeURIComponent(source)}` : '';
  const response = await fetch(
    `/api/assets/${encodeURIComponent(type)}/${encodeURIComponent(name)}${query}`,
    { method: 'DELETE' }
  );
  const body = (await response.json().catch(() => ({}))) as Partial<DeleteAssetResponse> & {
    error?: string;
  };
  if (!response.ok || !body.catalog) {
    throw new Error(body.error || '删除失败，请稍后重试');
  }
  return body as DeleteAssetResponse;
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
        cache: 'no-store',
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
    // Handle case where upstream returned full 200 instead of 206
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
  const res = await fetch(url, { cache: 'no-store', signal });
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
  asset: Pick<ModelAsset, 'name' | 'url' | 'source' | 'sizeBytes' | 'driveFileId'>,
  options?: {
    signal?: AbortSignal;
    onProgress?: (info: DownloadProgressInfo) => void;
  }
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  const source: AssetSource = asset.source === 'gdrive' ? 'gdrive' : 'local';
  const cached = await getCachedGlb(asset.url);
  if (cached && hasValidGlbMagic(cached)) {
    return { buffer: cached, fromCache: true };
  }

  let totalBytes: number | null =
    typeof asset.sizeBytes === 'number' && asset.sizeBytes > 0 ? asset.sizeBytes : null;
  let supportsRange = source === 'local';

  if (source === 'gdrive' && asset.driveFileId) {
    const metaRes = await fetch(`/api/drive/meta/${encodeURIComponent(asset.driveFileId)}`, {
      cache: 'no-store',
      signal: options?.signal,
    });
    const meta = (await metaRes.json().catch(() => ({}))) as {
      sizeBytes?: number | null;
      supportsRange?: boolean;
      isValidGlb?: boolean;
      error?: string;
    };
    if (!metaRes.ok) {
      throw new Error(meta.error || '无法读取 Google 网盘模型元数据');
    }
    if (meta.isValidGlb === false) {
      throw new Error('该网盘文件不是有效的 .glb 模型文件');
    }
    if (typeof meta.sizeBytes === 'number' && meta.sizeBytes > 0) {
      totalBytes = meta.sizeBytes;
    }
    supportsRange = Boolean(meta.supportsRange);
  }

  let buffer: ArrayBuffer;
  if (supportsRange && totalBytes !== null && totalBytes > CHUNKED_DOWNLOAD_THRESHOLD) {
    buffer = await downloadInRangeChunks(
      asset.url,
      totalBytes,
      asset.name,
      source,
      options?.signal,
      options?.onProgress
    );
  } else {
    buffer = await downloadStreamingSingle(
      asset.url,
      totalBytes,
      asset.name,
      source,
      options?.signal,
      options?.onProgress
    );
  }

  if (!hasValidGlbMagic(buffer)) {
    throw new Error(`资产「${asset.name}」不是有效的二进制 GLB 文件`);
  }

  // Persist into IndexedDB in the background so subsequent switches are near-instant
  void putCachedGlb(asset.url, buffer);

  return { buffer, fromCache: false };
}
