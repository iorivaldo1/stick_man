package com.cubebox.storage.service;

import com.cubebox.storage.config.GlbStorageProperties;
import jakarta.annotation.PostConstruct;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class GlbStorageService {

  private static final Pattern VALID_NAME_PATTERN =
      Pattern.compile("^[\\u4e00-\\u9fa5A-Za-z0-9_-]{1,64}$");
  private static final Pattern UPLOAD_ID_PATTERN = Pattern.compile("^[a-f0-9]{32}$");
  private static final byte[] GLB_MAGIC = new byte[] {0x67, 0x6C, 0x54, 0x46}; // "glTF"

  private final GlbStorageProperties properties;
  private final SecureRandom secureRandom = new SecureRandom();
  private final Map<String, UploadSession> sessions = new ConcurrentHashMap<>();

  private Path rootDir;
  private Path modelsDir;
  private Path animationsDir;
  private Path tmpDir;

  public GlbStorageService(GlbStorageProperties properties) {
    this.properties = properties;
  }

  @PostConstruct
  public void initDirectories() throws IOException {
    this.rootDir = Path.of(properties.getRootDir()).toAbsolutePath().normalize();
    this.modelsDir = this.rootDir.resolve("models").normalize();
    this.animationsDir = this.rootDir.resolve("animations").normalize();
    this.tmpDir = this.rootDir.resolve(".tmp").normalize();

    Files.createDirectories(modelsDir);
    Files.createDirectories(animationsDir);
    Files.createDirectories(tmpDir);
    cleanupOrphanTempFiles();
  }

  public boolean isAuthRequired() {
    return properties.getApiToken() != null && !properties.getApiToken().isEmpty();
  }

  public boolean isAuthorized(String authorizationHeader) {
    if (!isAuthRequired()) {
      return true;
    }
    if (authorizationHeader == null || !authorizationHeader.startsWith("Bearer ")) {
      return false;
    }
    String provided = authorizationHeader.substring(7).trim();
    byte[] expectedBytes = properties.getApiToken().getBytes(StandardCharsets.UTF_8);
    byte[] providedBytes = provided.getBytes(StandardCharsets.UTF_8);
    return MessageDigest.isEqual(expectedBytes, providedBytes);
  }

  public Map<String, List<AssetSummary>> listAllAssets() throws IOException {
    Map<String, List<AssetSummary>> result = new LinkedHashMap<>();
    result.put("models", scanDirectory(modelsDir));
    result.put("animations", scanDirectory(animationsDir));
    return result;
  }

  public InitUploadResult initUpload(
      String category, String name, long totalBytes, int totalChunks) throws IOException {
    validateCategory(category);
    String safeName = validateAssetName(name);

    if (totalBytes < 12 || totalBytes > properties.getMaxFileBytes()) {
      throw new StorageException(
          HttpStatus.BAD_REQUEST,
          "文件体积不合法，单文件支持最大 " + (properties.getMaxFileBytes() / 1024 / 1024) + " MB");
    }
    if (totalChunks < 1 || totalChunks > 256) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "分片数量参数不合法");
    }

    cleanupExpiredSessions();
    if (sessions.size() >= properties.getMaxConcurrentUploads()) {
      throw new StorageException(HttpStatus.TOO_MANY_REQUESTS, "当前并发上传任务过多，请稍后再试");
    }

    byte[] randomBytes = new byte[16];
    secureRandom.nextBytes(randomBytes);
    String uploadId = HexFormat.of().formatHex(randomBytes);
    Path tempPath = resolveSafeTempPath(uploadId);
    Files.write(tempPath, new byte[0], StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING);

    long now = Instant.now().toEpochMilli();
    sessions.put(
        uploadId,
        new UploadSession(uploadId, category, safeName, totalBytes, totalChunks, tempPath, now));

    return new InitUploadResult(uploadId, properties.getMaxChunkBytes());
  }

  public ChunkProgressResult appendChunk(String uploadId, int chunkIndex, InputStream bodyStream)
      throws IOException {
    if (uploadId == null || !UPLOAD_ID_PATTERN.matcher(uploadId).matches()) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "无效的上传会话 ID");
    }
    UploadSession session = sessions.get(uploadId);
    if (session == null) {
      throw new StorageException(HttpStatus.NOT_FOUND, "上传会话不存在或已过期，请重新上传");
    }

    synchronized (session) {
      if (chunkIndex != session.receivedChunks) {
        throw new StorageException(
            HttpStatus.CONFLICT, "分片顺序异常，期望第 " + (session.receivedChunks + 1) + " 片");
      }

      long maxChunk = properties.getMaxChunkBytes();
      byte[] buffer = new byte[64 * 1024];
      byte[] magicProbe = new byte[12];
      int magicCaptured = 0;
      long chunkBytesWritten = 0;

      try (OutputStream out =
          Files.newOutputStream(session.tempPath, StandardOpenOption.WRITE, StandardOpenOption.APPEND)) {
        int read;
        while ((read = bodyStream.read(buffer)) != -1) {
          if (read == 0) continue;
          chunkBytesWritten += read;
          if (chunkBytesWritten > maxChunk) {
            abortSessionInternal(session);
            throw new StorageException(
                HttpStatus.PAYLOAD_TOO_LARGE,
                "单个上传分片不能超过 " + (maxChunk / 1024 / 1024) + " MB");
          }
          if (session.receivedBytes + chunkBytesWritten > session.totalBytes) {
            abortSessionInternal(session);
            throw new StorageException(HttpStatus.BAD_REQUEST, "分片总大小超出声明的文件体积");
          }
          if (chunkIndex == 0 && magicCaptured < magicProbe.length) {
            int toCopy = Math.min(read, magicProbe.length - magicCaptured);
            System.arraycopy(buffer, 0, magicProbe, magicCaptured, toCopy);
            magicCaptured += toCopy;
          }
          out.write(buffer, 0, read);
        }
      }

      if (chunkBytesWritten == 0) {
        throw new StorageException(HttpStatus.BAD_REQUEST, "分片数据为空");
      }
      if (chunkIndex == 0 && !isValidGlbHeader(magicProbe, magicCaptured)) {
        abortSessionInternal(session);
        throw new StorageException(HttpStatus.BAD_REQUEST, "文件不是有效的二进制 GLB 格式");
      }

      session.receivedChunks += 1;
      session.receivedBytes += chunkBytesWritten;
      session.updatedAt = Instant.now().toEpochMilli();
      return new ChunkProgressResult(session.receivedChunks, session.receivedBytes);
    }
  }

  public AssetSummary completeUpload(String uploadId) throws IOException {
    if (uploadId == null || !UPLOAD_ID_PATTERN.matcher(uploadId).matches()) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "无效的上传会话 ID");
    }
    UploadSession session = sessions.get(uploadId);
    if (session == null) {
      throw new StorageException(HttpStatus.NOT_FOUND, "上传会话不存在或已过期");
    }

    synchronized (session) {
      if (session.receivedChunks != session.totalChunks
          || session.receivedBytes != session.totalBytes) {
        throw new StorageException(HttpStatus.BAD_REQUEST, "文件分片尚未上传完整，无法合并保存");
      }

      Path targetPath = resolveSafeAssetPath(session.category, session.name);
      Files.createDirectories(targetPath.getParent());
      try {
        Files.move(
            session.tempPath,
            targetPath,
            StandardCopyOption.ATOMIC_MOVE,
            StandardCopyOption.REPLACE_EXISTING);
      } catch (AtomicMoveNotSupportedException ex) {
        Files.move(session.tempPath, targetPath, StandardCopyOption.REPLACE_EXISTING);
      }

      sessions.remove(uploadId);
      long size = Files.size(targetPath);
      long mtime = Files.getLastModifiedTime(targetPath).toMillis();
      return new AssetSummary(session.name, size, mtime);
    }
  }

  public void abortUpload(String uploadId) {
    if (uploadId == null || !UPLOAD_ID_PATTERN.matcher(uploadId).matches()) {
      return;
    }
    UploadSession session = sessions.remove(uploadId);
    if (session != null) {
      synchronized (session) {
        try {
          Files.deleteIfExists(session.tempPath);
        } catch (IOException ignored) {
          // Best-effort cleanup
        }
      }
    }
  }

  public Path getExistingAssetPath(String category, String name) {
    validateCategory(category);
    String safeName = validateAssetName(name);
    Path target = resolveSafeAssetPath(category, safeName);
    if (!Files.exists(target) || !Files.isRegularFile(target)) {
      throw new StorageException(HttpStatus.NOT_FOUND, "未找到对应的模型或动作文件");
    }
    return target;
  }

  public void deleteAsset(String category, String name) throws IOException {
    Path target = getExistingAssetPath(category, name);
    Files.delete(target);
  }

  public void streamFileSlice(Path filePath, long start, long length, OutputStream out)
      throws IOException {
    byte[] buffer = new byte[64 * 1024];
    try (RandomAccessFile raf = new RandomAccessFile(filePath.toFile(), "r")) {
      raf.seek(start);
      long remaining = length;
      while (remaining > 0) {
        int toRead = (int) Math.min(buffer.length, remaining);
        int read = raf.read(buffer, 0, toRead);
        if (read == -1) break;
        out.write(buffer, 0, read);
        remaining -= read;
      }
      out.flush();
    }
  }

  @Scheduled(fixedDelay = 600_000L)
  public void cleanupExpiredSessions() {
    long ttlMillis = properties.getSessionTtlMinutes() * 60_000L;
    long now = Instant.now().toEpochMilli();
    for (Map.Entry<String, UploadSession> entry : sessions.entrySet()) {
      UploadSession session = entry.getValue();
      if (now - session.updatedAt > ttlMillis) {
        abortUpload(entry.getKey());
      }
    }
  }

  private void cleanupOrphanTempFiles() {
    try (Stream<Path> stream = Files.list(tmpDir)) {
      stream
          .filter(Files::isRegularFile)
          .forEach(
              path -> {
                try {
                  if (path.normalize().startsWith(tmpDir)) {
                    Files.deleteIfExists(path);
                  }
                } catch (IOException ignored) {
                  // Non-fatal startup cleanup
                }
              });
    } catch (IOException ignored) {
      // Non-fatal startup cleanup
    }
  }

  private List<AssetSummary> scanDirectory(Path dir) throws IOException {
    if (!Files.exists(dir)) {
      return List.of();
    }
    List<AssetSummary> items = new ArrayList<>();
    try (Stream<Path> stream = Files.list(dir)) {
      stream
          .filter(Files::isRegularFile)
          .forEach(
              path -> {
                String fileName = path.getFileName().toString();
                if (fileName.startsWith(".") || !fileName.toLowerCase().endsWith(".glb")) {
                  return;
                }
                try {
                  String stem = fileName.substring(0, fileName.length() - 4);
                  long size = Files.size(path);
                  long updatedAt = Files.getLastModifiedTime(path).toMillis();
                  items.add(new AssetSummary(stem, size, updatedAt));
                } catch (IOException ignored) {
                  // Skip unreadable entries
                }
              });
    }
    items.sort(Comparator.comparingLong(AssetSummary::updatedAt).reversed());
    return items;
  }

  private void validateCategory(String category) {
    if (!"models".equals(category) && !"animations".equals(category)) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "资产分类仅支持 models 或 animations");
    }
  }

  private String validateAssetName(String name) {
    if (name == null) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "资产名称不能为空");
    }
    String trimmed = name.trim();
    if (trimmed.isEmpty()
        || ".".equals(trimmed)
        || "..".equals(trimmed)
        || trimmed.contains("..")
        || !VALID_NAME_PATTERN.matcher(trimmed).matches()) {
      throw new StorageException(
          HttpStatus.BAD_REQUEST, "资产名称不合法，仅支持中英文、数字、下划线和短横线");
    }
    return trimmed;
  }

  private Path resolveSafeAssetPath(String category, String safeName) {
    Path baseDir = "models".equals(category) ? modelsDir : animationsDir;
    Path resolved = baseDir.resolve(safeName + ".glb").normalize();
    if (!resolved.startsWith(baseDir)) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "非法文件路径");
    }
    return resolved;
  }

  private Path resolveSafeTempPath(String uploadId) {
    Path resolved = tmpDir.resolve(uploadId + ".part").normalize();
    if (!resolved.startsWith(tmpDir)) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "非法临时文件路径");
    }
    return resolved;
  }

  private boolean isValidGlbHeader(byte[] bytes, int length) {
    if (length < 12) return false;
    for (int i = 0; i < GLB_MAGIC.length; i++) {
      if (bytes[i] != GLB_MAGIC[i]) return false;
    }
    return true;
  }

  private void abortSessionInternal(UploadSession session) {
    sessions.remove(session.uploadId);
    try {
      Files.deleteIfExists(session.tempPath);
    } catch (IOException ignored) {
      // Best-effort cleanup
    }
  }

  public record AssetSummary(String name, long sizeBytes, long updatedAt) {}

  public record InitUploadResult(String uploadId, long maxChunkBytes) {}

  public record ChunkProgressResult(int receivedChunks, long receivedBytes) {}

  private static final class UploadSession {
    final String uploadId;
    final String category;
    final String name;
    final long totalBytes;
    final int totalChunks;
    final Path tempPath;
    int receivedChunks = 0;
    long receivedBytes = 0;
    long updatedAt;

    UploadSession(
        String uploadId,
        String category,
        String name,
        long totalBytes,
        int totalChunks,
        Path tempPath,
        long now) {
      this.uploadId = uploadId;
      this.category = category;
      this.name = name;
      this.totalBytes = totalBytes;
      this.totalChunks = totalChunks;
      this.tempPath = tempPath;
      this.updatedAt = now;
    }
  }

  public static class StorageException extends RuntimeException {
    private final HttpStatus status;

    public StorageException(HttpStatus status, String message) {
      super(message);
      this.status = status;
    }

    public HttpStatus getStatus() {
      return status;
    }
  }
}
