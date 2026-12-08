# CubeBox GLB 云端存储服务（Spring Boot WAR / Tomcat 部署）

本目录是一个**独立、零额外第三方依赖**的 Spring Boot 3 WAR 项目，专门用于部署到你云服务器现有的 **Apache Tomcat** 中，为 3D 角色动作展示台提供大体积 `.glb` 模型与动作（最高 500 MB）的持久化存储、4 MB 分片上传、HTTP 206 Range 流式下载与管理员口令鉴权。

> **Tomcat 版本提示**：当前 `pom.xml` 基于 Spring Boot 3.4（Jakarta EE），适用于 **Tomcat 10.1+ 与 JDK 17+**。如果你的服务器运行的是 **Tomcat 9（JDK 8/11）**，请参考文末的「Tomcat 9 兼容说明」。

---

## 方式一：打包为独立 WAR 部署到 Tomcat（推荐）

### 1. 构建 `glb-storage.war`
在本地开发机或云服务器上执行 Maven 打包：

```bash
cd springboot-storage
mvn clean package -DskipTests
```

打包完成后会生成 `target/glb-storage.war`。

### 2. 配置 Tomcat 环境变量与单次请求体上限（重要）
1. **在 `$TOMCAT_HOME/bin/setenv.sh` 中配置存储目录与上传口令**（如文件不存在则新建，并赋予 `chmod +x`）：
   ```bash
   export GLB_STORAGE_DIR="/data/cubebox-assets"
   export GLB_STORAGE_TOKEN="替换为你自己的高强度随机口令"
   export GLB_ALLOWED_ORIGINS="https://你的前端域名,https://*.run.app"
   ```
   确保 Tomcat 运行用户对 `/data/cubebox-assets` 目录具有读写权限：
   ```bash
   mkdir -p /data/cubebox-assets
   ```

2. **调大 Tomcat 默认 `maxPostSize`（关键）**：
   Tomcat 默认单次 POST 上限为 2 MB，而本前端按 **4 MB** 分片上传。请检查 `$TOMCAT_HOME/conf/server.xml` 中的 `<Connector port="8080" ...>`，添加或修改以下两个属性为 10 MB：
   ```xml
   <Connector port="8080" protocol="HTTP/1.1"
              connectionTimeout="60000"
              maxPostSize="10485760"
              maxSwallowSize="10485760"
              redirectPort="8443" />
   ```

### 3. 放入 `webapps/` 并重启 Tomcat
```bash
cp target/glb-storage.war $TOMCAT_HOME/webapps/glb-storage.war
$TOMCAT_HOME/bin/shutdown.sh
$TOMCAT_HOME/bin/startup.sh
```

Tomcat 会自动将其挂载到 `/glb-storage` 上下文路径。

### 4. 配置 Nginx 与联调自检
将 `nginx.conf.example` 中的 `location /glb-storage/api/glb-storage/` 片段加入你的域名 HTTPS 配置并 `nginx -s reload`，然后测试：

```bash
# 1) 检查服务健康状态
curl -i https://你的域名/glb-storage/api/glb-storage/health

# 2) 验证管理员口令
curl -i -X POST https://你的域名/glb-storage/api/glb-storage/auth/verify \
  -H "Authorization: Bearer 你的口令"
```

### 5. 配置前端展示台
在本前端环境变量中填入带上下文路径的基地址（无尾部斜杠）：

```env
VITE_API_BASE_URL=https://你的域名/glb-storage
```

刷新展示台点击「添加资产」，显示「云服务器已连接」后即可验证口令并分片上传大体积 FBX / GLB。

---

## 方式二：直接合入你现有的 Spring Boot WAR 项目

如果你不想多部署一个 WAR，只需将以下 4 个 Java 文件复制到你现有的 Spring Boot 项目中：
1. `config/GlbStorageProperties.java`
2. `config/GlbStorageCorsConfig.java`
3. `service/GlbStorageService.java`
4. `controller/GlbStorageController.java`

并在你现有启动类上确认启用 `@EnableScheduling` 和 `@EnableConfigurationProperties(GlbStorageProperties.class)`，合并 `application.yml` 中的 `glb.storage.*` 配置即可。若现有项目启用了 Spring Security 或拦截器，请放行 `/api/glb-storage/**`（由本控制器自带的 Bearer 口令校验接管写权限）。

---

## Tomcat 9 / JDK 8-11 兼容说明

若你的云服务器运行的是 **Tomcat 9（使用 `javax.servlet` 而非 `jakarta.servlet`）**：
1. 在 `pom.xml` 中将 `spring-boot-starter-parent` 改为 `2.7.18`，`<java.version>` 改为 `11`（或 `1.8`）；
2. 将 `GlbStorageService.java` 与 `GlbStorageController.java` 中的 `jakarta.annotation.PostConstruct`、`jakarta.servlet.http.HttpServletRequest` 替换为 `javax.*`；
3. 将 `GlbStorageService` 与 `GlbStorageController` 中的几个 `record` 内部类改为普通类（仅 JDK 8 需要，JDK 17 无需改动）。
