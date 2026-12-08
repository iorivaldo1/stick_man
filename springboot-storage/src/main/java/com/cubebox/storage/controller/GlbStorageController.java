package com.cubebox.storage.controller;

import com.cubebox.storage.service.GlbStorageService;
import com.cubebox.storage.service.GlbStorageService.AssetSummary;
import com.cubebox.storage.service.GlbStorageService.ChunkProgressResult;
import com.cubebox.storage.service.GlbStorageService.InitUploadResult;
import com.cubebox.storage.service.GlbStorageService.StorageException;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@RestController
@RequestMapping("/api/glb-storage")
public class GlbStorageController {

  private static final Pattern RANGE_PATTERN = Pattern.compile("^bytes=(\\d+)-(\\d*)$");
  private static final MediaType GLB_MEDIA_TYPE = MediaType.parseMediaType("model/gltf-binary");

  private final GlbStorageService storageService;

  public GlbStorageController(GlbStorageService storageService) {
    this.storageService = storageService;
  }

  /** Public health & capability probe */
  @GetMapping("/health")
  public ResponseEntity<Map<String, Object>> health() {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("ok", true);
    body.put("authRequired", storageService.isAuthRequired());
    return ResponseEntity.ok(body);
  }

  /** Public read-only asset catalog for visitors */
  @GetMapping("/assets")
  public ResponseEntity<Map<String, List<AssetSummary>>> listAssets() throws IOException {
    return ResponseEntity.ok(storageService.listAllAssets());
  }

  /** Admin write-access token verification */
  @PostMapping("/auth/verify")
  public ResponseEntity<Map<String, Object>> verifyAuth(
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader) {
    requireAuthorized(authHeader);
    return ResponseEntity.ok(Map.of("ok", true));
  }

  /** Initialize a chunked upload session */
  @PostMapping("/upload/init")
  public ResponseEntity<InitUploadResult> initUpload(
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader,
      @RequestBody InitUploadRequest request)
      throws IOException {
    requireAuthorized(authHeader);
    if (request == null) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "缺少上传初始化参数");
    }
    InitUploadResult result =
        storageService.initUpload(
            request.category(), request.name(), request.totalBytes(), request.totalChunks());
    return ResponseEntity.status(HttpStatus.CREATED).body(result);
  }

  /** Append one sequential binary chunk (typically 4 MB) */
  @PostMapping(value = "/upload/chunk", consumes = MediaType.APPLICATION_OCTET_STREAM_VALUE)
  public ResponseEntity<ChunkProgressResult> uploadChunk(
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader,
      @RequestHeader("X-Upload-Id") String uploadId,
      @RequestHeader("X-Chunk-Index") int chunkIndex,
      HttpServletRequest request)
      throws IOException {
    requireAuthorized(authHeader);
    ChunkProgressResult result =
        storageService.appendChunk(uploadId, chunkIndex, request.getInputStream());
    return ResponseEntity.ok(result);
  }

  /** Finalize upload and atomically publish GLB file */
  @PostMapping("/upload/complete")
  public ResponseEntity<Map<String, Object>> completeUpload(
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader,
      @RequestBody UploadIdRequest request)
      throws IOException {
    requireAuthorized(authHeader);
    if (request == null || request.uploadId() == null) {
      throw new StorageException(HttpStatus.BAD_REQUEST, "缺少 uploadId 参数");
    }
    AssetSummary saved = storageService.completeUpload(request.uploadId());
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("saved", saved));
  }

  /** Abort an incomplete upload and delete its temporary file */
  @PostMapping("/upload/abort")
  public ResponseEntity<Map<String, Object>> abortUpload(
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader,
      @RequestBody UploadIdRequest request) {
    requireAuthorized(authHeader);
    if (request != null) {
      storageService.abortUpload(request.uploadId());
    }
    return ResponseEntity.ok(Map.of("aborted", true));
  }

  /** Public HEAD metadata probe for asset file */
  @RequestMapping(value = "/files/{category}/{name}", method = RequestMethod.HEAD)
  public ResponseEntity<Void> headFile(
      @PathVariable String category, @PathVariable String name) throws IOException {
    Path filePath = storageService.getExistingAssetPath(category, name);
    long fileSize = Files.size(filePath);
    return ResponseEntity.ok()
        .contentType(GLB_MEDIA_TYPE)
        .header(HttpHeaders.ACCEPT_RANGES, "bytes")
        .contentLength(fileSize)
        .build();
  }

  /** Public GET streaming download with full HTTP 206 Range support */
  @GetMapping("/files/{category}/{name}")
  public ResponseEntity<StreamingResponseBody> downloadFile(
      @PathVariable String category,
      @PathVariable String name,
      @RequestHeader(value = HttpHeaders.RANGE, required = false) String rangeHeader)
      throws IOException {
    Path filePath = storageService.getExistingAssetPath(category, name);
    long fileSize = Files.size(filePath);

    if (rangeHeader != null && !rangeHeader.isBlank()) {
      Matcher matcher = RANGE_PATTERN.matcher(rangeHeader.trim());
      if (!matcher.matches()) {
        return ResponseEntity.status(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            .header(HttpHeaders.CONTENT_RANGE, "bytes */" + fileSize)
            .build();
      }

      long start = Long.parseLong(matcher.group(1));
      long end =
          matcher.group(2).isEmpty() ? fileSize - 1 : Long.parseLong(matcher.group(2));

      if (start >= fileSize || end < start) {
        return ResponseEntity.status(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            .header(HttpHeaders.CONTENT_RANGE, "bytes */" + fileSize)
            .build();
      }
      if (end >= fileSize) {
        end = fileSize - 1;
      }

      long contentLength = end - start + 1;
      final long sliceStart = start;
      final long sliceLength = contentLength;

      StreamingResponseBody body =
          out -> storageService.streamFileSlice(filePath, sliceStart, sliceLength, out);

      return ResponseEntity.status(HttpStatus.PARTIAL_CONTENT)
          .contentType(GLB_MEDIA_TYPE)
          .header(HttpHeaders.ACCEPT_RANGES, "bytes")
          .header(HttpHeaders.CONTENT_RANGE, "bytes " + start + "-" + end + "/" + fileSize)
          .header(HttpHeaders.CACHE_CONTROL, "public, max-age=31536000, immutable")
          .contentLength(contentLength)
          .body(body);
    }

    StreamingResponseBody body =
        out -> storageService.streamFileSlice(filePath, 0, fileSize, out);

    return ResponseEntity.ok()
        .contentType(GLB_MEDIA_TYPE)
        .header(HttpHeaders.ACCEPT_RANGES, "bytes")
        .header(HttpHeaders.CACHE_CONTROL, "public, max-age=31536000, immutable")
        .contentLength(fileSize)
        .body(body);
  }

  /** Delete an asset stored on the cloud server */
  @DeleteMapping("/files/{category}/{name}")
  public ResponseEntity<Map<String, Object>> deleteFile(
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader,
      @PathVariable String category,
      @PathVariable String name)
      throws IOException {
    requireAuthorized(authHeader);
    storageService.deleteAsset(category, name);
    return ResponseEntity.ok(Map.of("deleted", true, "category", category, "name", name));
  }

  @ExceptionHandler(StorageException.class)
  public ResponseEntity<Map<String, Object>> handleStorageException(StorageException ex) {
    return ResponseEntity.status(ex.getStatus()).body(Map.of("error", ex.getMessage()));
  }

  @ExceptionHandler(IOException.class)
  public ResponseEntity<Map<String, Object>> handleIoException(IOException ex) {
    return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
        .body(Map.of("error", "云端磁盘读写失败，请检查服务器存储目录权限"));
  }

  private void requireAuthorized(String authHeader) {
    if (!storageService.isAuthorized(authHeader)) {
      throw new StorageException(HttpStatus.UNAUTHORIZED, "管理员口令未验证或不正确");
    }
  }

  public record InitUploadRequest(
      String category, String name, long totalBytes, int totalChunks) {}

  public record UploadIdRequest(String uploadId) {}
}
