import type { IconType } from 'react-icons';
import {
  FaBars,
  FaBirthdayCake,
  FaBook,
  FaBug,
  FaChartBar,
  FaChartLine,
  FaComments,
  FaCoins,
  FaCookieBite,
  FaDatabase,
  FaDollarSign,
  FaDownload,
  FaEnvelope,
  FaExchangeAlt,
  FaExclamationTriangle,
  FaEyeSlash,
  FaFileAlt,
  FaFileSignature,
  FaFileWord,
  FaFlask,
  FaFont,
  FaGamepad,
  FaGavel,
  FaGift,
  FaHeadset,
  FaHome,
  FaImage,
  FaLanguage,
  FaLink,
  FaList,
  FaMicrophone,
  FaMoon,
  FaPaperPlane,
  FaProjectDiagram,
  FaSearch,
  FaShareAlt,
  FaShieldAlt,
  FaStore,
  FaTachometerAlt,
  FaTerminal,
  FaUser,
  FaUserShield,
  FaVolumeUp,
} from 'react-icons/fa';

import type { NavGroup, NavItem } from '@/layout/types';
import { adminModuleFromUrl, adminPageKeyForModule, normalizeGrantedPages } from '@/utils/rbac';

/**
 * Shared navigation configuration (SSOT) for AppSidebar + MobileNav + AdminHub.
 *
 * Desktop: useSidebarView → getRootNavGroups / getAdminNavGroups
 * Mobile:  getMobileRootNavGroups / getMobileAdminNavGroups
 */

export type NavVisibilityContext = {
  isAdmin: boolean;
  isSuperAdmin: boolean;
  canUseTranslation: boolean;
  /**
   * 服务端返回的「普通管理员可见页面」集合（`GET /api/admin/admin-scope/me` → `pages`）。
   * `undefined` = 尚未拿到（按 `utils/rbac` 的回退集合判定）。超管不参与该判定。
   */
  grantedAdminPages?: readonly string[];
  /**
   * 站点页面可见性（`GET /api/page-access/me` 的 `paths`）。
   * `undefined` = 尚未拿到，此时**不过滤**——导航不该因为配置服务抖动而变空；
   * 请求侧的后端判定仍是最终判据。
   */
  visibleSitePaths?: readonly string[];
  /** 登记表里全部受管路径（`registryPaths`）：不在其中的入口不受本配置影响。 */
  registrySitePaths?: readonly string[];
};

/** 某个管理入口是否在授权范围内（超管由调用方短路）。 */
function isAdminItemGranted(item: NavItem, ctx: NavVisibilityContext): boolean {
  const url = 'url' in item && typeof item.url === 'string' ? item.url : '';
  const explicit = 'requiredPage' in item ? item.requiredPage : undefined;
  const module = explicit ?? adminModuleFromUrl(url) ?? url.replace(/^\//, '');
  if (!module) return true;
  const pageKey = adminPageKeyForModule(module);
  return normalizeGrantedPages(ctx.grantedAdminPages).includes(pageKey);
}

/**
 * 入口是否被站点页面配置放行。
 *
 * 只对**登记过**的路径生效：`/admin/*`、页内子路由等不在登记表的入口保持原行为。
 * 未拿到配置（`undefined`）时一律放行，避免一次请求失败把整条侧栏清空。
 */
function isSiteEntryVisible(url: string, ctx: NavVisibilityContext): boolean {
  const registry = ctx.registrySitePaths;
  const visible = ctx.visibleSitePaths;
  if (!registry || !visible || !url) return true;
  const matched = registry.filter((path) => url === path || url.startsWith(`${path}/`));
  if (matched.length === 0) return true;
  return matched.some((path) => visible.includes(path));
}

function filterByVisibility(
  items: NavItem[],
  ctx: NavVisibilityContext,
): NavItem[] {
  return items.filter((item) => {
    // 站点页面可见性（普通用户与普通管理员共用一份配置）：下线或未授权时入口直接不出现。
    if ('url' in item && typeof item.url === 'string' && !isSiteEntryVisible(item.url, ctx)) {
      return false;
    }
    if (item.requiredRole === 'admin' && !ctx.isAdmin) return false;
    if (item.requiredRole === 'superadmin' && !ctx.isSuperAdmin) return false;
    // 普通管理员能看到哪些管理页面，以**服务端授权**为准（`GET /api/admin/admin-scope/me`）；
    // 拿不到授权时回退到历史最小集合（fail-closed，见 utils/rbac.ts）。
    if (
      ctx.isAdmin &&
      !ctx.isSuperAdmin &&
      'url' in item &&
      typeof item.url === 'string' &&
      (item.url.startsWith('/admin/') || Boolean('requiredPage' in item && item.requiredPage)) &&
      !isAdminItemGranted(item, ctx)
    ) {
      return false;
    }
    // Translation-gated items use a sentinel url check below via id/url.
    if ('url' in item && item.url === '/translate' && !ctx.canUseTranslation) {
      return false;
    }
    return true;
  });
}

/** Root sidebar / mobile page-nav groups. */
export function getRootNavGroups(ctx: NavVisibilityContext): NavGroup[] {
  const groups: NavGroup[] = [
    {
      id: 'core',
      title: '核心功能',
      items: filterByVisibility(
        [
          { title: '首页', url: '/', icon: FaHome as IconType },
          { title: '语音合成', url: '/tts', icon: FaVolumeUp as IconType },
          { title: '语音转文本', url: '/transcribe', icon: FaMicrophone as IconType },
          {
            title: '资源商店',
            url: '/store',
            icon: FaStore as IconType,
            matchChildren: true,
          },
          {
            title: '文本翻译',
            url: '/translate',
            icon: FaLanguage as IconType,
          },
          { title: '个人中心', url: '/profile', icon: FaUser as IconType },
          { title: '支持中心', url: '/support', icon: FaHeadset as IconType },
        ],
        ctx,
      ),
    },
    {
      id: 'tools',
      title: '实用工具',
      items: filterByVisibility(
        [
          {
            title: '日志分享',
            url: '/logshare',
            icon: FaShareAlt as IconType,
            requiredRole: 'admin',
          },
          { title: '图片上传', url: '/image-upload', icon: FaImage as IconType },
          { title: 'GeoGebra 工作台', url: '/geogebra', icon: FaProjectDiagram as IconType },
          { title: 'B 站登录态同步', url: '/bilibili-sync', icon: FaCookieBite as IconType },
          { title: 'Pixel 自助折扣', url: '/pixel', icon: FaLink as IconType },
          {
            title: '公共短链',
            url: '/public-shortlink',
            icon: FaLink as IconType,
            // 只给管理员用：普通用户不显示入口，后端 /api/shorturl 的公共创建端点也会拒（见 shortUrlRoutes）
            requiredRole: 'admin',
          },
          {
            title: '大小写转换',
            url: '/case-converter',
            icon: FaFont as IconType,
          },
          {
            title: '字数统计',
            url: '/word-count',
            icon: FaChartBar as IconType,
          },
          {
            title: '年龄计算',
            url: '/age-calculator',
            icon: FaBirthdayCake as IconType,
          },
          {
            title: '天时',
            url: '/tianshi',
            icon: FaMoon as IconType,
          },
          {
            title: 'v-t 图比例',
            url: '/vt-ratios',
            icon: FaChartLine as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'MD 导出',
            url: '/markdown-export',
            icon: FaFileAlt as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'MD 转 Word',
            url: '/doc-convert',
            icon: FaFileWord as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'GitHub 账单',
            url: '/github-billing',
            icon: FaDollarSign as IconType,
            requiredRole: 'admin',
          },
          {
            title: '模组列表',
            url: '/modlist',
            icon: FaList as IconType,
            requiredRole: 'admin',
          },
          {
            title: '外部邮件',
            url: '/outemail',
            icon: FaEnvelope as IconType,
            requiredRole: 'admin',
          },
        ],
        ctx,
      ),
    },
    {
      id: 'playground',
      title: '娱乐与探索',
      items: filterByVisibility(
        [
          { title: '抽奖系统', url: '/lottery', icon: FaGift as IconType },
          {
            title: '老虎冒险',
            url: '/tiger-adventure',
            icon: FaGamepad as IconType,
          },
          {
            title: '硬币翻转',
            url: '/coin-flip',
            icon: FaExchangeAlt as IconType,
          },
          {
            title: 'LibreChat',
            url: '/librechat',
            icon: FaComments as IconType,
          },
        ],
        ctx,
      ),
    },
    {
      id: 'info',
      title: '信息与查询',
      items: filterByVisibility(
        [
          {
            title: 'FBI 通缉',
            url: '/fbi-wanted',
            icon: FaSearch as IconType,
          },
          {
            title: '安踏防伪',
            url: '/anti-counterfeit',
            icon: FaShieldAlt as IconType,
          },
          {
            title: '校园紧急',
            url: '/campus-emergency',
            icon: FaExclamationTriangle as IconType,
            requiredRole: 'admin',
          },
          { title: 'API 文档', url: '/api-docs', icon: FaBook as IconType, requiredRole: 'admin' },
          { title: '服务条款与隐私政策', url: '/policy', icon: FaGavel as IconType },
        ],
        ctx,
      ),
    },
  ];

  if (ctx.isAdmin) {
    groups.push({
      id: 'demo',
      title: '测试与演示',
      items: [
        {
          title: '演示中心',
          url: '/demo',
          icon: FaFlask as IconType,
          matchChildren: true,
        },
        {
          title: '人机验证',
          url: '/smart-human-check',
          icon: FaBug as IconType,
        },
        {
          title: '通知测试',
          url: '/notification-test',
          icon: FaEnvelope as IconType,
        },
        {
          title: '人机验证',
          url: '/captcha-verify',
          icon: FaShieldAlt as IconType,
        },
      ],
    });

    // Drill-in entry: clicking this swaps the whole sidebar to ADMIN_VIEW.
    groups.push({
      id: 'admin-entry',
      title: '管理',
      items: [
        {
          title: '管理后台',
          url: '/admin',
          icon: FaUserShield as IconType,
          matchChildren: true,
          requiredRole: 'admin',
        },
      ],
    });
  }

  return groups.filter((g) => g.items.length > 0);
}

/**
 * Admin drill-in sidebar groups + AdminHub cards.
 * Each item points at `/admin/<module>` or a dedicated admin route.
 */
export function getAdminNavGroups(ctx: NavVisibilityContext): NavGroup[] {
  return [
    {
      id: 'admin-hub',
      title: '总览',
      items: filterByVisibility(
        [
          {
            title: '管理总览',
            url: '/admin',
            icon: FaUserShield as IconType,
            // exact match only — children must not keep this lit
          },
        ],
        ctx,
      ),
    },
    {
      id: 'admin-identity',
      title: '身份与权限',
      items: filterByVisibility(
        [
          {
            title: '用户管理',
            url: '/admin/users',
            icon: FaUserShield as IconType,
            requiredRole: 'admin',
          },
          {
            title: '注册邀请码',
            url: '/admin/registration-invites',
            icon: FaList as IconType,
          },
          {
            title: 'API Key 管理',
            url: '/admin/apikeys',
            icon: FaDatabase as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'API Key 计费',
            url: '/admin/apikey-billing',
            icon: FaDollarSign as IconType,
          },
          {
            title: '审计聚合大屏',
            url: '/admin/audit-hub',
            icon: FaChartBar as IconType,
            requiredRole: 'admin',
            requiredPage: 'audit-hub',
          },
          {
            title: '操作审计',
            url: '/admin/audit-log',
            icon: FaFileAlt as IconType,
            requiredRole: 'admin',
          },
          {
            title: '翻译审计',
            url: '/admin/translation-audit',
            icon: FaLanguage as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'TTS 生成记录',
            url: '/admin/tts-history',
            icon: FaVolumeUp as IconType,
            requiredRole: 'admin',
          },
        ],
        ctx,
      ),
    },
    {
      id: 'admin-integration',
      title: '第三方接入',
      items: filterByVisibility(
        [
          {
            title: 'OAuth 接入',
            url: '/admin/oauth',
            icon: FaLink as IconType,
            requiredRole: 'admin',
          },
          {
            title: '集成健康中心',
            url: '/admin/integrations',
            icon: FaExchangeAlt as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'LibreChat 管理',
            url: '/admin/librechat',
            icon: FaComments as IconType,
          },
          {
            title: 'EcoEnchants 授权',
            url: '/admin/ecoenchants',
            icon: FaShieldAlt as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: 'EcoEnchants 远程运维',
            url: '/admin/ecoenchants-ops',
            icon: FaTerminal as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: 'Webhook 事件',
            url: '/admin/webhookevents',
            icon: FaExchangeAlt as IconType,
          },
          {
            title: 'PiliPlus 设置同步',
            url: '/admin/bilibili-sync',
            icon: FaDatabase as IconType,
          },
          {
            title: 'B 站凭据与设备',
            url: '/admin/bilibili-data',
            icon: FaDatabase as IconType,
          },
        ],
        ctx,
      ),
    },
    {
      id: 'admin-operations',
      title: '运营与内容',
      items: filterByVisibility(
        [
          {
            // 工单管理：读接口 admin + 页面授权 tickets（默认不授予，仅超管）；
            // 批量分诊仍由服务端 authenticateSuperAdmin 收口，页面按角色隐藏写按钮。
            title: '工单管理',
            url: '/admin/tickets',
            icon: FaHeadset as IconType,
            requiredPage: 'tickets',
          },
          {
            // 支持中心的管理端入口：与用户侧 /support 同一个工单组件。
            title: '支持中心',
            url: '/admin/support',
            icon: FaHeadset as IconType,
            requiredPage: 'support',
          },
          {
            title: '公告管理',
            url: '/admin/announcement',
            icon: FaFileAlt as IconType,
          },
          {
            // 文档转换运维：读接口 admin + 页面授权 doc-tool（默认仅超管）；清理另需安全会话。
            title: '文档转换运维',
            url: '/admin/doc-tool',
            icon: FaFileAlt as IconType,
            requiredPage: 'doc-tool',
          },
          {
            title: '媒体工具',
            url: '/admin/media-tool',
            icon: FaDownload as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'Markdown 文章',
            url: '/admin/markdown-articles',
            icon: FaBook as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '抽奖管理',
            url: '/admin/lottery',
            icon: FaGift as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '硬币翻转记录',
            url: '/admin/coin-flip',
            icon: FaCoins as IconType,
            requiredRole: 'admin',
          },
          {
            title: '外部邮件',
            url: '/admin/outemail',
            icon: FaEnvelope as IconType,
          },
          {
            // 邮件溯源与外部邮件共用 /api/outemail（登记表里只有一个授权 key `outemail`，
            // label 已改成「邮件外发与溯源」）：只授一个入口却放开同一批接口才是不一致，
            // 所以这里显式把两个入口都绑到同一个页面 key。
            title: '邮件溯源',
            url: '/admin/email-traceability',
            icon: FaEnvelope as IconType,
            requiredPage: 'outemail',
          },
          {
            title: '短链管理',
            url: '/admin/shortlink',
            icon: FaLink as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '短链迁移',
            url: '/admin/shorturlmigration',
            icon: FaExchangeAlt as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '命令管理',
            url: '/admin/command',
            icon: FaBars as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '日志分享',
            url: '/admin/logshare',
            icon: FaShareAlt as IconType,
          },
          {
            title: 'FBI 通缉犯管理',
            url: '/admin/fbiwanted',
            icon: FaSearch as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '广播推送',
            url: '/admin/broadcast',
            icon: FaPaperPlane as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '商店管理',
            url: '/admin/store',
            icon: FaStore as IconType,
            matchChildren: true,
          },
          {
            title: '资源管理',
            url: '/admin/store/resources',
            icon: FaDatabase as IconType,
          },
          {
            title: 'CDK 管理',
            url: '/admin/store/cdks',
            icon: FaList as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '邮件发送',
            url: '/email-sender',
            icon: FaPaperPlane as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '安全监控',
            url: '/nexai-security',
            icon: FaShieldAlt as IconType,
            // 该页调 /api/nexai/security/*（登记表 key = nexai-security）：不绑页面 key 的话，
            // 普通管理员在导航里看得到、点进去接口全 403。
            requiredPage: 'nexai-security',
          },
        ],
        ctx,
      ),
    },
    {
      id: 'admin-security',
      title: '安全与系统',
      items: filterByVisibility(
        [
          {
            title: '环境变量',
            url: '/admin/env',
            icon: FaDatabase as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '邮件系统配置',
            url: '/admin/mail-system',
            icon: FaEnvelope as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '人机验证供应商',
            url: '/admin/captcha-providers',
            icon: FaShieldAlt as IconType,
            requiredRole: 'admin',
          },
          {
            title: '人机验证日志',
            url: '/admin/humancheck',
            icon: FaBug as IconType,
          },
          {
            title: '数据收集管理',
            url: '/admin/data-collection',
            icon: FaChartBar as IconType,
            requiredRole: 'admin',
          },
          {
            title: '崩溃报告',
            url: '/admin/crash-reports',
            icon: FaBug as IconType,
            requiredRole: 'admin',
          },
          {
            // 用户报「问题追踪码」后在这里复盘：浏览器报错 + 首访验证结果。
            title: '客户端遥测',
            url: '/admin/client-errors',
            icon: FaBug as IconType,
            requiredRole: 'admin',
            requiredPage: 'client-errors',
          },
          {
            title: 'QQ 群纪律',
            url: '/admin/qq-guard',
            icon: FaShieldAlt as IconType,
            requiredRole: 'admin',
          },
          {
            title: 'GitHub 账单缓存',
            url: '/admin/github-billing-cache',
            icon: FaDollarSign as IconType,
          },
          {
            title: 'IP 封禁管理',
            url: '/admin/ip-ban',
            icon: FaShieldAlt as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '指纹管理',
            url: '/admin/fingerprint',
            icon: FaSearch as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: 'IP 风险日志',
            url: '/admin/ip-risk-logs',
            icon: FaShieldAlt as IconType,
            requiredRole: 'superadmin',
          },
          {
            // 账户风险与自动化信号：读接口走 admin + 页面授权（默认仅超管），
            // 需要下放时在「页面授权」里勾选 account-risk，不必改代码。
            title: '账户风险与信号',
            url: '/admin/account-risk',
            icon: FaUserShield as IconType,
            requiredPage: 'account-risk',
          },
          {
            // 限流 / 配额 / 资源闸门：同上，端点只做 admin + 页面授权，默认仅超管。
            title: '限流与配额',
            url: '/admin/rate-limits',
            icon: FaTachometerAlt as IconType,
            requiredPage: 'rate-limits',
          },
          {
            title: '登录令牌血缘',
            url: '/admin/mobile-token-lineage',
            icon: FaProjectDiagram as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '政策同意记录',
            url: '/admin/policy-consents',
            icon: FaFileSignature as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '法律保留与取证',
            url: '/admin/legal-holds',
            icon: FaFileSignature as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '系统管理',
            url: '/admin/system',
            icon: FaBars as IconType,
            requiredRole: 'superadmin',
          },
          {
            // 页面授权本身永远只能超管：路由侧 adminScope.ts 也已硬校 superadmin，
            // 且故意不在 adminPages 登记（不进「可授权页面」清单，以免被授给普通管理员）。
            title: '页面授权',
            url: '/admin/admin-scope',
            icon: FaUserShield as IconType,
            requiredRole: 'superadmin',
          },
          {
            // 全站页面可见性与上下线（普通用户 / 普通管理员）：同样只给超管，
            // 接口 /api/admin/page-access 在路由层硬校 superadmin。
            title: '页面可见性',
            url: '/admin/page-access',
            icon: FaEyeSlash as IconType,
            requiredRole: 'superadmin',
          },
          {
            // Passkey 现场诊断：读 `passkeyDebugLog` 内存单例（刷新即空）。页面无后端 API，
            // 因此 adminPages 登记为 apiPrefixes: []（仅超管），与 requiredRole 一致。
            title: '调试控制台',
            url: '/admin/debug-console',
            icon: FaTerminal as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '篡改检测',
            url: '/tamper-detection-demo',
            icon: FaBug as IconType,
            // 该页调 /api/tamper/admin/*（登记表 key = tamper-detection-demo）。
            requiredPage: 'tamper-detection-demo',
          },
        ],
        ctx,
      ),
    },
  ].filter((g) => g.items.length > 0);
}

/**
 * URLs whose NavItem is `requiredRole: 'superadmin'` (SSOT from
 * getAdminNavGroups). Used to gate direct-URL access to module pages:
 * the hub/sidebar already hide these for plain admins, but a deep link
 * would otherwise still render them.
 */
export function getSuperAdminOnlyPaths(): Set<string> {
  const fullCtx: NavVisibilityContext = {
    isAdmin: true,
    isSuperAdmin: true,
    canUseTranslation: true,
  };
  const paths = new Set<string>();
  for (const group of getAdminNavGroups(fullCtx)) {
    for (const item of group.items) {
      if ('url' in item && item.url && item.requiredRole === 'superadmin') {
        paths.add(item.url);
      }
    }
  }
  return paths;
}

/**
 * Map of legacy AdminDashboard `?tab=` keys → `/admin/<module>` paths.
 * Used by PR3 redirects so old deep links keep working.
 */
export const ADMIN_TAB_TO_PATH: Record<string, string> = {
  users: '/admin/users',
  'registration-invites': '/admin/registration-invites',
  librechat: '/admin/librechat',
  ecoenchants: '/admin/ecoenchants',
  'ecoenchants-ops': '/admin/ecoenchants-ops',
  announcement: '/admin/announcement',
  'markdown-articles': '/admin/markdown-articles',
  env: '/admin/env',
  'mail-system': '/admin/mail-system',
  lottery: '/admin/lottery',
  outemail: '/admin/outemail',
  shortlink: '/admin/shortlink',
  shorturlmigration: '/admin/shorturlmigration',
  command: '/admin/command',
  humancheck: '/admin/humancheck',
  'captcha-providers': '/admin/captcha-providers',
  logshare: '/admin/logshare',
  'media-tool': '/admin/media-tool',
  fbiwanted: '/admin/fbiwanted',
  webhookevents: '/admin/webhookevents',
  'bilibili-sync': '/admin/bilibili-sync',
  'bilibili-data': '/admin/bilibili-data',
  'data-collection': '/admin/data-collection',
  'crash-reports': '/admin/crash-reports',
  'client-errors': '/admin/client-errors',
  'github-billing-cache': '/admin/github-billing-cache',
  'ip-ban': '/admin/ip-ban',
  fingerprint: '/admin/fingerprint',
  'debug-console': '/admin/debug-console',
  'ip-risk-logs': '/admin/ip-risk-logs',
  'mobile-token-lineage': '/admin/mobile-token-lineage',
  'policy-consents': '/admin/policy-consents',
  'legal-holds': '/admin/legal-holds',
  broadcast: '/admin/broadcast',
  oauth: '/admin/oauth',
  apikeys: '/admin/apikeys',
  'apikey-billing': '/admin/apikey-billing',
  'audit-hub': '/admin/audit-hub',
  'audit-log': '/admin/audit-log',
  'translation-audit': '/admin/translation-audit',
  'tts-history': '/admin/tts-history',
  system: '/admin/system',
  store: '/admin/store',
  resources: '/admin/store/resources',
  cdks: '/admin/store/cdks',
  'email-sender': '/email-sender',
  'nexai-security': '/nexai-security',
  'tamper-detection': '/tamper-detection-demo',
};

/**
 * Mobile overlay root groups — same IA as desktop root, but without the
 * admin-entry chip (admin section is rendered separately).
 */
export function getMobileRootNavGroups(ctx: NavVisibilityContext): NavGroup[] {
  return getRootNavGroups(ctx).filter((g) => g.id !== 'admin-entry');
}

/**
 * Mobile overlay admin section — hub + high-frequency shortcuts only.
 * Full module catalog lives on AdminHub / desktop drill-in; dumping ~35
 * min-h-12 rows into the phone overlay is unusable.
 */
export function getMobileAdminNavGroups(ctx: NavVisibilityContext): NavGroup[] {
  return [
    {
      id: 'admin-mobile',
      title: '管理',
      items: filterByVisibility(
        [
          {
            title: '管理总览',
            url: '/admin',
            icon: FaUserShield as IconType,
            matchChildren: true,
          },
          {
            title: '用户管理',
            url: '/admin/users',
            icon: FaUserShield as IconType,
            requiredRole: 'admin',
          },
          {
            title: '商店管理',
            url: '/admin/store',
            icon: FaStore as IconType,
            matchChildren: true,
          },
          {
            title: '抽奖管理',
            url: '/admin/lottery',
            icon: FaGift as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '硬币翻转记录',
            url: '/admin/coin-flip',
            icon: FaCoins as IconType,
            requiredRole: 'admin',
          },
          {
            title: '邮件发送',
            url: '/email-sender',
            icon: FaPaperPlane as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '安全监控',
            url: '/nexai-security',
            icon: FaShieldAlt as IconType,
            requiredPage: 'nexai-security',
          },
          {
            title: '支持中心',
            url: '/admin/support',
            icon: FaHeadset as IconType,
            requiredPage: 'support',
          },
          {
            title: '系统管理',
            url: '/admin/system',
            icon: FaBars as IconType,
            requiredRole: 'superadmin',
          },
          {
            // 移动端是单层平铺组，桌面端的安全与系统组里的入口这里也得有一份，
            // 否则手机上超管找不到配置页（这是本轮新增的入口，不能只在桌面出现）。
            title: '页面授权',
            url: '/admin/admin-scope',
            icon: FaUserShield as IconType,
            requiredRole: 'superadmin',
          },
          {
            title: '页面可见性',
            url: '/admin/page-access',
            icon: FaEyeSlash as IconType,
            requiredRole: 'superadmin',
          },
        ],
        ctx,
      ),
    },
  ].filter((g) => g.items.length > 0);
}
