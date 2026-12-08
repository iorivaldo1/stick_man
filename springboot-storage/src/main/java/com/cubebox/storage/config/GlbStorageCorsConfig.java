package com.cubebox.storage.config;

import java.util.List;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class GlbStorageCorsConfig implements WebMvcConfigurer {

  private final GlbStorageProperties properties;

  public GlbStorageCorsConfig(GlbStorageProperties properties) {
    this.properties = properties;
  }

  @Override
  public void addCorsMappings(CorsRegistry registry) {
    List<String> origins = properties.getAllowedOrigins();
    String[] patterns =
        (origins == null || origins.isEmpty())
            ? new String[] {"*"}
            : origins.toArray(new String[0]);

    registry
        .addMapping("/api/glb-storage/**")
        .allowedOriginPatterns(patterns)
        .allowedMethods("GET", "HEAD", "POST", "DELETE", "OPTIONS")
        .allowedHeaders(
            "Authorization",
            "Content-Type",
            "Range",
            "X-Upload-Id",
            "X-Chunk-Index")
        .exposedHeaders("Content-Range", "Accept-Ranges", "Content-Length")
        .allowCredentials(false)
        .maxAge(3600);
  }
}
