/// <reference types="vite/client" />

declare module 'virtual:builtin-assets' {
  export interface BuiltinAssetEntry {
    id: string;
    name: string;
    url: string;
    updatedAt: number;
    source: 'local';
    sizeBytes: number;
  }

  export const BUILTIN_MODELS: BuiltinAssetEntry[];
  export const BUILTIN_ANIMATIONS: BuiltinAssetEntry[];
}
