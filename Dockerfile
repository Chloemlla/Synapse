# ============================================
# Stage 1: Frontend Build
# ============================================
FROM node:24.20.0-alpine AS frontend-builder

RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    apk del tzdata

ENV NODE_OPTIONS="--max-old-space-size=11264"
ENV VITE_BASE_URL="/static/"
RUN corepack enable && corepack prepare pnpm@11.11.0 --activate

WORKDIR /app/frontend

# 页脚「前后端版本 + 短 SHA」的构建期来源：
# - 后端版本要读仓库根 package.json，而本阶段只 COPY frontend/，所以单独拷一份到 /app/package.json；
# - 构建上下文排除了 .git（见 .dockerignore），短 SHA 无法 git 读取，只能由 CI 通过 GIT_SHA 构建参数传入。
ARG GIT_SHA=unknown
ENV VITE_GIT_SHA=$GIT_SHA

# 构建版本（YY.MM.DD）：两个构建阶段各自跑一次版本同步，而它们的层缓存命中的时间点可能
# 不同——跨 UTC+8 午夜时会一侧是今天、另一侧还是昨天，运行时的 verify-build-info 直接让构建失败。
# 所以 CI 只算一次版本（scripts/sync-package-version.mjs --print）并用同一个 BUILD_VERSION 喂给
# 两个阶段；把它写进 RUN 命令行也让层缓存跟着版本走，不再出现新旧混用。
ARG BUILD_VERSION=

# 版本号同步脚本：package.json 的 version 由构建期按当天（UTC+8）日期重写，
# 本阶段 WORKDIR 是 /app/frontend，脚本按 `../scripts/` 解析到 /app/scripts，
# 因此必须显式拷到那里（这一步同时让 /app/package.json 与 frontend 的版本一起更新）。
COPY scripts/sync-package-version.mjs /app/scripts/sync-package-version.mjs

# 利用 Docker 缓存层：先复制依赖声明文件
COPY package.json /app/package.json
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml frontend/.npmrc ./

# 安装依赖（frozen-lockfile 保证一致性）
# 保留 --ignore-scripts：pnpm 11 在 .npmrc 白名单外的包有未批准 build 时会 ERR_PNPM_IGNORED_BUILDS。
# 关键：@tailwindcss/oxide 与 lightningcss 没有 install 生命周期脚本，
# 它们的平台二进制通过 optionalDependencies 自动选择，因此 --ignore-scripts 不影响它们。
RUN pnpm install --frozen-lockfile --ignore-scripts

# 再复制源代码
COPY frontend/ .

# 构建前端
RUN echo "[version] BUILD_VERSION=${BUILD_VERSION:-（未指定，按构建当天计算）}" && pnpm run build

# 校验 Tailwind 工具类已正确生成（防止 PostCSS 配置错位导致 CSS 只剩第三方库样式）。
# 真因（已修复，9cb53b5）：index.css 中 @config 必须在 @import "tailwindcss" 之后；
# 这一守护用于把任何同类回归立刻在 image build 阶段抛出。
RUN set -eu; \
    cssfile=$(ls dist/assets/css/index.*.css 2>/dev/null | head -1 || true); \
    if [ -z "$cssfile" ]; then \
        echo "ERROR: No dist/assets/css/index.*.css produced" >&2; \
        ls -la dist/assets/ >&2 || true; \
        exit 1; \
    fi; \
    size=$(wc -c < "$cssfile"); \
    tw_hits=$( (grep -oE '\.(flex|grid|bg-[a-z]|text-[a-z]|rounded|shadow|p-[0-9]|m-[0-9])[a-z0-9_-]*\{' "$cssfile" || true) | wc -l); \
    echo "[verify] $cssfile size=$size tailwind_hits=$tw_hits"; \
    if [ "$size" -lt 50000 ] || [ "$tw_hits" -lt 20 ]; then \
        echo "ERROR: Frontend CSS appears to be missing Tailwind utilities (size=$size, hits=$tw_hits)" >&2; \
        head -c 800 "$cssfile" >&2 || true; \
        echo "" >&2; \
        exit 1; \
    fi

# 确保 favicon.ico 存在（占位；运行时后端会将 /favicon.ico 重定向到 CDN）
RUN touch dist/favicon.ico

# ============================================
# Stage 2: Backend Build
# ============================================
FROM node:24.20.0-alpine AS backend-builder

RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    apk del tzdata

ENV NODE_OPTIONS="--max-old-space-size=3048"
RUN corepack enable && corepack prepare pnpm@11.11.0 --activate

WORKDIR /app

# 与前端阶段用同一个钉死的版本号，避免一侧命中旧缓存时两边日期不同（见前端阶段的说明）。
ARG BUILD_VERSION=

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# 依赖已在仓库清单和 lockfile 中声明，构建阶段不再动态修改依赖图
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY scripts/ ./scripts/
COPY src/ ./src/
COPY tsconfig.json ./

# build:backend 的第一步（scripts/generate-admin-spa-paths.js）要从管理面板 loader 表推导
# /admin SPA 路径清单、并从 App.tsx 推导全部前端路由清单，所以后端阶段必须看得见这两个
# 文件。只拷这两个文件：生成的清单 src/generated/adminSpaModulePaths.ts 已入库，其余前端
# 源码在后端阶段没用，整个 frontend/ 拉进来只会多占一层缓存。缺了它们构建会以「找不到
# 管理模块注册表 / 前端路由表」直接失败（故意不降级，免得清单少页面时线上表现为深链 308
# 到 API）。
COPY frontend/src/components/admin/adminModules.tsx ./frontend/src/components/admin/adminModules.tsx
COPY frontend/src/App.tsx ./frontend/src/App.tsx

RUN echo "[version] BUILD_VERSION=${BUILD_VERSION:-（未指定，按构建当天计算）}" && pnpm run build:backend
RUN mkdir -p dist-obfuscated/templates && cp src/templates/*.html dist-obfuscated/templates/
RUN pnpm run generate:openapi

# ============================================
# Stage 3: Production Runtime
# ============================================
FROM node:24.20.0-alpine

# apk upgrade：基础镜像（node:24.20.0-alpine）构建后 Alpine 仓库可能已发布更新补丁
# （如 openssl 3.5.8-r0），显式升级可消除镜像扫描中残留的 OS 包 CVE。
RUN apk upgrade --no-cache && \
    apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone && \
    apk del tzdata

# media-tool 的外部依赖：B 站下载走 yt-dlp，默认音频模式（--extract-audio --audio-format）
# 与视频模式（--merge-output-format mp4）都要 ffmpeg，ffprobe 亦由 ffmpeg 包提供。
# 不装的话该功能在镜像里 100% 不可用（yt-dlp 不存在 + 探针永远报缺失）；
# 用户侧「语音转文本」走 LASR HTTP 接口，不依赖这两个二进制。
#
# yt-dlp 不走 apk：Alpine 仓库里的版本常年滞后，改为直接取 yt-dlp-master-builds 的
# musllinux 独立二进制（自带解释器，不再需要 python3，也不拉入 python3 的依赖树）。
# 取的是 master 分支的滚动构建（tag 形如 2026.09.16.074918），比官方 release 新，
# 但属于未发布代码：latest 指向的内容会随后续构建变化，同一份 Dockerfile 在不同时间
# 构建出不同镜像；上游若引入与 Alpine musl 不兼容的改动，由本层末尾的 `yt-dlp --version` 兜住。
# 资产名按构建机架构选（本文件不固定 --platform）：x86_64 → yt-dlp_musllinux，aarch64 → yt-dlp_musllinux_aarch64。
# 落点 /usr/local/bin/yt-dlp 即在 PATH 上，沿用设置页「留空自动探测 PATH」的约定。
# YT_DLP_VERSION 默认 latest（该仓库最新构建）；要钉构建、或让这一层重新拉取，用
#   --build-arg YT_DLP_VERSION=2026.09.16.074918
# 注意 Docker 按 URL 缓存层，默认 latest 在缓存命中时不会自动追新构建。
# ca-certificates 是给 openssl 系工具留的系统 CA 库；curl 只在下载期用，装完即卸，避免把它的 CVE 带进运行镜像。
ARG YT_DLP_VERSION=latest
RUN set -eu; \
    apk add --no-cache ffmpeg ca-certificates; \
    apk add --no-cache --virtual .yt-dlp-fetch curl; \
    case "$(uname -m)" in \
      x86_64) asset=yt-dlp_musllinux ;; \
      aarch64) asset=yt-dlp_musllinux_aarch64 ;; \
      *) echo "ERROR: 上游未提供该架构的 musllinux 二进制: $(uname -m)" >&2; exit 1 ;; \
    esac; \
    base="https://github.com/yt-dlp/yt-dlp-master-builds/releases/${YT_DLP_VERSION}/download"; \
    curl -fsSL --retry 3 --retry-delay 2 "$base/$asset" -o "/tmp/$asset"; \
    curl -fsSL --retry 3 --retry-delay 2 "$base/SHA2-256SUMS" -o /tmp/SHA2-256SUMS; \
    awk -v a="$asset" '$2 == a' /tmp/SHA2-256SUMS > /tmp/want.sums; \
    test -s /tmp/want.sums; \
    ( cd /tmp && sha256sum -c want.sums ); \
    cp "/tmp/$asset" /usr/local/bin/yt-dlp; \
    chmod 0755 /usr/local/bin/yt-dlp; \
    rm -f "/tmp/$asset" /tmp/SHA2-256SUMS /tmp/want.sums; \
    apk del .yt-dlp-fetch; \
    yt-dlp --version

# doc-tool 的外部依赖：Markdown → Word 批量转换走 pandoc。
# 不装 apk add pandoc：Alpine 仓库里的 pandoc 版本常年滞后，而且它会拉入整套 GHC 运行时
# 依赖树（数百 MB），而我们只用它的转换能力，不值得为此背上那份依赖面。
# 改为直接取 jgm/pandoc 官方 release 的静态二进制。已取证（本机只读检查上游产物）：
# tarball 里的 bin/pandoc 是完全静态 ELF —— e_type=ET_EXEC、无 PT_INTERP、无 GLIBC_2.*
# 符号版本引用、无 DT_NEEDED，因此在 Alpine(musl) 上可直接运行，不需要 gcompat。
# 二进制内嵌 data files（含 reference.docx），doc-tool 的「生成默认样式模板」
# （--print-default-data-file reference.docx）因此可用。
# 体积代价：保留的静态 bin/pandoc 约 158 MB；故只拷这一个文件、不留 tarball，
# 也不拷 pandoc-lua / pandoc-server（用不到）。
# 上游资产名带版本号（pandoc-<ver>-linux-<arch>.tar.gz），所以 releases/latest/download 拿不到固定资产。
# 默认就跟随上游最新 release（与 yt-dlp 层同为滚动最新）：先请求 /releases/latest 从重定向里解析出
# 当前版本号，再按版本号拼资产 URL。代价与 yt-dlp 层一致 —— 同一份 Dockerfile 在不同时间会构出不同镜像，
# 且 Docker 按 URL 缓存层，要确保追新得 --no-cache 或换 ARCH。
# 要可复现就显式钉版本（仅钉版本，不校校验和）：--build-arg PANDOC_VERSION=3.12.1
# 不做 SHA256 钉住：上游不发 checksums 文件，自己钉的那份得人工跟着每次升级更新，
# 一旦忘了就变成「新版镜像校验旧哈希」的假失败；层末 pandoc --version 已能挡住不能跑的产物。
# 资产名按构建机架构选（本文件不固定 --platform）：x86_64 → linux-amd64，aarch64 → linux-arm64。
# 落点 /usr/local/bin/pandoc 即在 PATH 上，与 yt-dlp 层同口径（设置侧「留空自动探测 PATH」）。
# 层末 pandoc --version 自证：构建期失败优于运行时静默不可用。
# curl 只在下载期用，装完即卸（本层单独装自己的 .pandoc-fetch；yt-dlp 层的 curl 已在它自己的 RUN 里删掉），
# 避免把 curl 的 CVE 留在运行镜像里。
ARG PANDOC_VERSION=latest
RUN set -eu; \
    apk add --no-cache --virtual .pandoc-fetch curl; \
    case "$(uname -m)" in \
      x86_64) arch=amd64 ;; \
      aarch64) arch=arm64 ;; \
      *) echo "ERROR: 上游未提供该架构的 pandoc 二进制: $(uname -m)" >&2; exit 1 ;; \
    esac; \
    version="${PANDOC_VERSION}"; \
    if [ "$version" = "latest" ]; then \
      version="$(curl -fsSLI --retry 3 --retry-delay 2 -o /dev/null -w '%{url_effective}' https://github.com/jgm/pandoc/releases/latest | sed 's#.*/tag/##')"; \
      test -n "$version" || { echo "ERROR: 无法从 /releases/latest 解析出 pandoc 版本号" >&2; exit 1; }; \
      case "$version" in \
        [0-9]*) ;; \
        *) echo "ERROR: /releases/latest 解析出的版本号不合法: ${version}" >&2; exit 1 ;; \
      esac; \
    fi; \
    echo "[pandoc] 安装版本 ${version}（架构 ${arch}）"; \
    asset="pandoc-${version}-linux-${arch}.tar.gz"; \
    curl -fsSL --retry 3 --retry-delay 2 \
      "https://github.com/jgm/pandoc/releases/download/${version}/${asset}" -o "/tmp/$asset"; \
    tar -xzf "/tmp/$asset" -C /tmp "pandoc-${version}/bin/pandoc"; \
    cp "/tmp/pandoc-${version}/bin/pandoc" /usr/local/bin/pandoc; \
    chmod 0755 /usr/local/bin/pandoc; \
    rm -rf "/tmp/$asset" "/tmp/pandoc-${version}"; \
    apk del .pandoc-fetch; \
    pandoc --version

ENV TZ=Asia/Shanghai \
    NODE_ENV=production \
    NODE_OPTIONS="--max-old-space-size=2048" \
    FRONTEND_DIST_DIR="/app/frontend/dist" \
    OPENAPI_JSON_PATH="/app/openapi.json"

RUN corepack enable && corepack prepare pnpm@11.11.0 --activate

WORKDIR /app

# 安装生产依赖。--prod 排除 devDependencies（typescript 7.x = typescript-go 原生二进制，
# 携带 Go stdlib/golang.org/x/text 的 11 个扫描 CVE，而运行时 dist/app.js 并不需要它）。
# --ignore-scripts 保持原生模块不构建（与先前一致，应用在部署中已验证可正常运行）。
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --prod --frozen-lockfile --ignore-scripts && \
    # 运行时直接 `node dist/app.js` 启动，不需要任何包管理器。node 基础镜像自带的
    # npm CLI 捆绑 undici@6.27.0 / ip-address@10.2.0 / brace-expansion@5.0.7 /
    # tar@7.5.19（镜像扫描 high/medium CVE），corepack/pnpm 亦仅安装期需要；
    # 一并移除，杜绝该部分 CVE 随构建重新引入。
    rm -rf /usr/local/lib/node_modules/npm \
           /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm \
           /usr/local/bin/npx \
           /usr/local/bin/corepack \
           /usr/local/bin/pnpm \
           /usr/local/bin/pnpx \
           /usr/local/bin/yarn \
           /usr/local/bin/yarnpkg \
           /root/.cache/node/corepack

# 从构建阶段复制产物
# 安装依赖时保留缓存层；运行时版本必须继承构建期同步后的manifest，不能用工作区旧版本。
COPY --from=backend-builder /app/package.json ./package.json
COPY --from=backend-builder /app/dist-obfuscated ./dist
COPY --from=backend-builder /app/openapi.json ./openapi.json
COPY --from=backend-builder /app/openapi.json ./dist/openapi.json
COPY --from=backend-builder /app/scripts/profiling/run-node-with-profiling.js ./scripts/profiling/run-node-with-profiling.js
COPY --from=backend-builder /app/scripts/profiling/run-load-profile-report.js ./scripts/profiling/run-load-profile-report.js
COPY --from=backend-builder /app/scripts/profiling/README.md ./scripts/profiling/README.md
COPY --from=backend-builder /app/scripts/migrations/migrate-admin-to-superadmin.js ./scripts/migrations/migrate-admin-to-superadmin.js
COPY --from=backend-builder /app/scripts/migrations/backfill-lumen-ttl.js ./scripts/migrations/backfill-lumen-ttl.js
COPY --from=backend-builder /app/scripts/migrations/backfill-mobile-token-lineage.js ./scripts/migrations/backfill-mobile-token-lineage.js
# 前端由后端 Express 提供：frontend/dist 命中 registerStaticRoutes 的候选路径。
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
# 浏览器扩展源码：下载接口（/api/bilibili-cookie-sync/extension/download）在请求时
# 读取 extension/bilibili-sync/ 并注入部署方配置打包成 zip，因此运行镜像必须带上它。
COPY extension ./extension
COPY --from=backend-builder /app/scripts/verify-build-info.mjs ./scripts/verify-build-info.mjs

# 非 root 用户运行
# /app/data 是 media-tool 工作根（resolveRootDir 兜底 <cwd>/data/media-tool）、
# tamper/modlist/userGeneration 等落盘目录的共同根。它必须在 chown -R 之前建出来，
# 否则命名卷首次挂载时拿不到 nodejs 属主，非 root 进程写不进去。
#
# 这个目录必须挂在持久卷上，不能写在容器可写层：写层里的东西会随 `docker rm` 一起没，
# 等于每次重新部署把下载产物、转写正文、上传收件箱全清掉。
# 容器重建由 scripts/deploy_image.js 用 docker run 完成（不是 docker-compose），它会从旧容器
# 继承 Mounts，但“第一次”无人可继承：需先建宿主目录并把属主给到容器里的 nodejs（uid=100 gid=101，
# 宿主机上名字可能解析成别的用户，看数字就行）：
#   mkdir -p /srv/tts-node/data && chown -R 100:101 /srv/tts-node/data
#   docker run ... -v /srv/tts-node/data:/app/data ...
# 之后每一轮部署都会自己把这条挂载带下去。
RUN addgroup -S nodejs && adduser -S nodejs -G nodejs && \
    mkdir -p /app/data && \
    chown -R nodejs:nodejs /app

# 页脚「后端版本 + 短 SHA」：版本由运行时读 /app/package.json 得到，短 SHA 在构建上下文里
# 无法 git 读取（.dockerignore 排除 .git），由 CI 通过 GIT_SHA 构建参数固化。
# 放在所有重层之后，避免每次 commit 都让 prod 依赖安装层失效。
#
# 同时落一份 /app/.build-sha 作为保险：环境变量在 docker inspect 的 Config.Env 里与镜像自带
# ENV 混在一起，部署脚本历史上把它当用户覆盖继承成新容器的显式 -e，而 -e 优先于新镜像 ENV
# —— 页脚短 SHA 就是这样冻在首次部署那一版的（差集修复见 scripts/deploy_image.js
# shouldInheritEnv）。文件不参与 env 继承，任何部署方式都只会随镜像走。
ARG GIT_SHA=unknown
ENV APP_GIT_SHA=$GIT_SHA
RUN printf '%s' "$GIT_SHA" > /app/.build-sha && \
    chown nodejs:nodejs /app/.build-sha

# 在真实生产产物上核对前端注入、后端manifest与镜像SHA，漂移必须让构建失败。
RUN node scripts/verify-build-info.mjs

USER nodejs

EXPOSE 3000

# 存活探测：/health 由 src/routes/healthRoutes.ts 提供（含 Mongo/WebSocket 状态）。
# 端口取 PORT 环境变量，避免与部署时继承的端口不一致导致误报。
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "const p=process.env.PORT||3000;fetch('http://127.0.0.1:'+p+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Node 作为主进程运行
CMD ["node", "dist/app.js"]