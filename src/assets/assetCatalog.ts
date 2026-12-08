export interface ModelAsset {
  id: string;
  name: string;
  url: string;
  updatedAt?: number;
}

export interface AnimationAsset {
  id: string;
  name: string;
  url: string;
  updatedAt?: number;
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

export const MODEL_ASSETS: ModelAsset[] = [
  {
    id: 'y_bot',
    name: 'y_bot',
    url: '/models/y_bot.glb',
  },
];

export const ANIMATION_ASSETS: AnimationAsset[] = [
  {
    id: 'street_dance',
    name: '街舞',
    url: encodeURI('/animations/街舞.glb'),
  },
];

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

export async function uploadSplitAssets(payload: {
  modelName?: string;
  modelGlb?: Blob;
  animationName?: string;
  animationGlb?: Blob;
}): Promise<UploadSplitResponse> {
  const formData = new FormData();
  if (payload.modelGlb && payload.modelName) {
    formData.append('modelName', payload.modelName);
    formData.append('modelGlb', payload.modelGlb, `${payload.modelName}.glb`);
  }
  if (payload.animationGlb && payload.animationName) {
    formData.append('animationName', payload.animationName);
    formData.append('animationGlb', payload.animationGlb, `${payload.animationName}.glb`);
  }

  const response = await fetch('/api/assets/upload', {
    method: 'POST',
    body: formData,
  });

  const body = (await response.json().catch(() => ({}))) as Partial<UploadSplitResponse> & {
    error?: string;
  };
  if (!response.ok || !body.catalog) {
    throw new Error(body.error || '上传保存失败，请稍后重试');
  }
  return body as UploadSplitResponse;
}

export type AssetCategory = 'models' | 'animations';

export interface DeleteAssetResponse {
  deleted: {
    type: AssetCategory;
    name: string;
  };
  catalog: AssetCatalogResponse;
}

export async function deleteProjectAsset(
  type: AssetCategory,
  name: string
): Promise<DeleteAssetResponse> {
  const response = await fetch(
    `/api/assets/${encodeURIComponent(type)}/${encodeURIComponent(name)}`,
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

