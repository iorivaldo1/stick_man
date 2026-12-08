package com.cubebox.storage.config;

import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "glb.storage")
public class GlbStorageProperties {

  /** Root directory on cloud server disk for models, animations, and temporary chunks */
  private String rootDir = "./data/cubebox-assets";

  /** Bearer token protecting write/delete routes; set via GLB_STORAGE_TOKEN env var */
  private String apiToken = "";

  /** Maximum allowed size per single GLB file (default 500 MB) */
  private long maxFileBytes = 500L * 1024 * 1024;

  /** Maximum allowed size per single upload or Range download chunk (default 8 MB) */
  private long maxChunkBytes = 8L * 1024 * 1024;

  /** Maximum concurrent active chunk upload sessions */
  private int maxConcurrentUploads = 20;

  /** Minutes before an unfinished chunk upload session is cleaned up */
  private long sessionTtlMinutes = 30;

  /** Allowed CORS origin patterns (comma-separated via GLB_ALLOWED_ORIGINS env var) */
  private List<String> allowedOrigins = new ArrayList<>(List.of("*"));

  public String getRootDir() {
    return rootDir;
  }

  public void setRootDir(String rootDir) {
    this.rootDir = rootDir;
  }

  public String getApiToken() {
    return apiToken;
  }

  public void setApiToken(String apiToken) {
    this.apiToken = apiToken == null ? "" : apiToken.trim();
  }

  public long getMaxFileBytes() {
    return maxFileBytes;
  }

  public void setMaxFileBytes(long maxFileBytes) {
    this.maxFileBytes = maxFileBytes;
  }

  public long getMaxChunkBytes() {
    return maxChunkBytes;
  }

  public void setMaxChunkBytes(long maxChunkBytes) {
    this.maxChunkBytes = maxChunkBytes;
  }

  public int getMaxConcurrentUploads() {
    return maxConcurrentUploads;
  }

  public void setMaxConcurrentUploads(int maxConcurrentUploads) {
    this.maxConcurrentUploads = maxConcurrentUploads;
  }

  public long getSessionTtlMinutes() {
    return sessionTtlMinutes;
  }

  public void setSessionTtlMinutes(long sessionTtlMinutes) {
    this.sessionTtlMinutes = sessionTtlMinutes;
  }

  public List<String> getAllowedOrigins() {
    return allowedOrigins;
  }

  public void setAllowedOrigins(List<String> allowedOrigins) {
    this.allowedOrigins = allowedOrigins;
  }
}
