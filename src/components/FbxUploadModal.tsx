import { useEffect, useState } from 'react';
import { Activity, AlertCircle, Box, Loader2, Upload, X } from 'lucide-react';
import {
  isValidAssetName,
  parseFbxFile,
  type ParsedFbxSession,
  type SplitExportResult,
} from '../three/fbxSplitter';
import FbxPreviewCanvas from './FbxPreviewCanvas';

export interface UploadedAssetsPayload {
  modelName?: string;
  modelGlb?: Blob;
  animationName?: string;
  animationGlb?: Blob;
}

interface FbxUploadModalProps {
  file: File | null;
  existingModelNames: string[];
  existingAnimationNames: string[];
  onClose: () => void;
  onSubmitSplit: (payload: UploadedAssetsPayload) => Promise<void>;
}

export default function FbxUploadModal({
  file,
  existingModelNames,
  existingAnimationNames,
  onClose,
  onSubmitSplit,
}: FbxUploadModalProps) {
  const [session, setSession] = useState<ParsedFbxSession | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [saveModel, setSaveModel] = useState(false);
  const [modelName, setModelName] = useState('');
  const [saveAnimation, setSaveAnimation] = useState(false);
  const [animationName, setAnimationName] = useState('');
  const [clipIndex, setClipIndex] = useState(0);

  useEffect(() => {
    if (!file) {
      setSession(null);
      setParseError(null);
      setSubmitError(null);
      return;
    }

    let cancelled = false;
    let activeSession: ParsedFbxSession | null = null;

    setIsParsing(true);
    setParseError(null);
    setSubmitError(null);
    setSession(null);

    parseFbxFile(file)
      .then((parsed) => {
        if (cancelled) {
          parsed.dispose();
          return;
        }
        activeSession = parsed;
        setSession(parsed);
        setSaveModel(parsed.hasModel);
        setModelName(parsed.defaultModelName);
        setSaveAnimation(parsed.clips.length > 0);
        setAnimationName(parsed.defaultAnimationName);
        setClipIndex(0);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '解析 FBX 文件失败，请确认文件格式有效';
        setParseError(msg);
      })
      .finally(() => {
        if (!cancelled) {
          setIsParsing(false);
        }
      });

    return () => {
      cancelled = true;
      if (activeSession) {
        activeSession.dispose();
      }
    };
  }, [file]);

  useEffect(() => {
    if (!file) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [file, isSubmitting, onClose]);

  if (!file) return null;

  const trimmedModelName = modelName.trim();
  const trimmedAnimName = animationName.trim();
  const modelNameValid = !saveModel || isValidAssetName(trimmedModelName);
  const animNameValid = !saveAnimation || isValidAssetName(trimmedAnimName);
  const hasAnySelected = saveModel || saveAnimation;
  const canSubmit =
    Boolean(session) &&
    !isParsing &&
    !isSubmitting &&
    hasAnySelected &&
    modelNameValid &&
    animNameValid;

  const modelWillOverwrite =
    saveModel &&
    Boolean(trimmedModelName) &&
    existingModelNames.includes(trimmedModelName);
  const animWillOverwrite =
    saveAnimation &&
    Boolean(trimmedAnimName) &&
    existingAnimationNames.includes(trimmedAnimName);

  const handleConfirm = async () => {
    if (!session || !canSubmit) return;

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const exported: SplitExportResult = await session.exportGlbs({
        saveModel,
        modelName: trimmedModelName,
        saveAnimation,
        animationName: trimmedAnimName,
        clipIndex,
      });

      await onSubmitSplit({
        modelName: saveModel ? trimmedModelName : undefined,
        modelGlb: exported.modelGlb,
        animationName: saveAnimation ? trimmedAnimName : undefined,
        animationGlb: exported.animationGlb,
      });

      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '拆解或上传失败，请重试';
      setSubmitError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="fbx-upload-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 px-4 py-6"
    >
      <div className="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl border border-white/10 bg-[#14171f] text-slate-100 shadow-[0_24px_64px_rgba(0,0,0,0.65)]">
        {/* Modal header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="fbx-upload-modal-title"
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              拆解并上传 FBX
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-400" title={file.name}>
              {file.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="关闭弹窗"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Modal body */}
        <div className="overflow-y-auto px-5 py-4">
          {isParsing && (
            <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-sky-400" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-200">
                正在解析 FBX 模型与骨骼动作…
              </p>
              <p className="text-xs text-slate-400">大体积文件可能需要数秒时间</p>
            </div>
          )}

          {!isParsing && parseError && (
            <div className="flex items-start gap-3 rounded-lg border border-red-400/25 bg-red-500/10 p-3.5 text-sm text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-medium">无法解析该 FBX 文件</p>
                <p className="mt-1 text-xs text-red-200/80">{parseError}</p>
              </div>
            </div>
          )}

          {!isParsing && session && (
            <div className="space-y-4">
              {/* 3D Preview of parsed FBX before saving */}
              <FbxPreviewCanvas session={session} clipIndex={clipIndex} />

              {/* Quiet metadata summary including mesh names */}
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span>检测到 {session.meshCount} 个网格</span>
                  <span aria-hidden="true">·</span>
                  <span>{session.boneCount} 根骨骼</span>
                  <span aria-hidden="true">·</span>
                  <span>{session.clips.length} 段动画</span>
                </div>
                {session.meshNames.length > 0 && (
                  <p
                    className="truncate text-xs text-slate-500"
                    title={session.meshNames.join('、')}
                  >
                    网格名称：{session.meshNames.slice(0, 4).join('、')}
                    {session.meshNames.length > 4
                      ? ` 等 ${session.meshNames.length} 个`
                      : ''}
                  </p>
                )}
              </div>

              {/* Model export option */}
              <div className="space-y-2.5 border-t border-white/10 pt-4">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={saveModel}
                      disabled={!session.hasModel || isSubmitting}
                      onChange={(e) => setSaveModel(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 bg-slate-900 text-sky-400 focus:ring-sky-400/70 disabled:opacity-40"
                    />
                    <Box className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span className="text-sm font-medium text-slate-100">保存模型</span>
                  </span>
                  {!session.hasModel && (
                    <span className="text-xs text-slate-500">未检测到网格</span>
                  )}
                </label>

                {saveModel && (
                  <div className="pl-6.5 space-y-1.5">
                    <input
                      type="text"
                      value={modelName}
                      disabled={isSubmitting}
                      onChange={(e) => setModelName(e.target.value)}
                      placeholder="输入模型名称，例如 soldier"
                      className="w-full rounded-lg border border-white/15 bg-[#0f1218] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                    />
                    {!modelNameValid ? (
                      <p className="text-xs text-red-300">
                        名称仅支持中英文、数字、下划线和短横线
                      </p>
                    ) : modelWillOverwrite ? (
                      <p className="text-xs text-amber-300">
                        已存在同名模型，确认保存将更新 /public/models/{trimmedModelName}.glb
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500">
                        保存至 /public/models/{trimmedModelName || '...'}.glb
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Animation export option */}
              <div className="space-y-2.5 border-t border-white/10 pt-4">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={saveAnimation}
                      disabled={session.clips.length === 0 || isSubmitting}
                      onChange={(e) => setSaveAnimation(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 bg-slate-900 text-sky-400 focus:ring-sky-400/70 disabled:opacity-40"
                    />
                    <Activity className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span className="text-sm font-medium text-slate-100">保存动作</span>
                  </span>
                  {session.clips.length === 0 && (
                    <span className="text-xs text-slate-500">未检测到动画</span>
                  )}
                </label>

                {saveAnimation && (
                  <div className="pl-6.5 space-y-2">
                    {session.clips.length > 1 && (
                      <select
                        value={clipIndex}
                        disabled={isSubmitting}
                        onChange={(e) => setClipIndex(Number(e.target.value))}
                        aria-label="选择动画片段"
                        className="w-full rounded-lg border border-white/15 bg-[#0f1218] px-3 py-2 text-xs text-slate-200 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
                      >
                        {session.clips.map((clip) => (
                          <option key={clip.index} value={clip.index}>
                            {clip.name} ({clip.duration.toFixed(2)}s · {clip.trackCount} 轨道)
                          </option>
                        ))}
                      </select>
                    )}

                    <input
                      type="text"
                      value={animationName}
                      disabled={isSubmitting}
                      onChange={(e) => setAnimationName(e.target.value)}
                      placeholder="输入动作名称，例如 开火"
                      className="w-full rounded-lg border border-white/15 bg-[#0f1218] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30 disabled:opacity-50"
                    />
                    {!animNameValid ? (
                      <p className="text-xs text-red-300">
                        名称仅支持中英文、数字、下划线和短横线
                      </p>
                    ) : animWillOverwrite ? (
                      <p className="text-xs text-amber-300">
                        已存在同名动作，确认保存将更新 /public/animations/{trimmedAnimName}.glb
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500">
                        保存至 /public/animations/{trimmedAnimName || '...'}.glb
                      </p>
                    )}
                  </div>
                )}
              </div>

              {!hasAnySelected && (
                <p className="text-xs text-amber-300">请至少勾选「保存模型」或「保存动作」其中一项。</p>
              )}

              {submitError && (
                <div className="flex items-start gap-2.5 rounded-lg border border-red-400/25 bg-red-500/10 p-3 text-xs text-red-200">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
                  <span>{submitError}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-white/10 px-5 py-3.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="min-h-[40px] rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canSubmit}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 active:bg-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>拆解保存中…</span>
              </>
            ) : (
              <>
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>确认拆解并保存</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
