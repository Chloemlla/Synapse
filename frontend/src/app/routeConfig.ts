export const CLARITY_DISABLED_ROUTES = new Set(['/captcha-verify', '/hcaptcha-verify', '/challenge']);

export function isClarityDisabledPath(pathname: string): boolean {
  return CLARITY_DISABLED_ROUTES.has(pathname.replace(/\/+$/, '') || '/');
}

export const ANNOUNCEMENT_SUPPRESSED_ROUTES = new Set([
  '/welcome',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/cap-stepup',
  '/verify-email',
  '/oauth/authorize',
  '/cdn-cgi',
  // /challenge 本身就是首访验证界面：公告弹窗 z-[10050] 会压在它上面，不能让用户验证到一半被弹窗顶走。
  '/challenge',
]);

// 处于"鉴权/注册流程"中时隐藏导航的"立即登录"按钮，避免原地兜圈
export const AUTH_FLOW_PATHS = new Set([
  '/welcome',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/cap-stepup',
  '/verify-email',
  '/oauth/authorize',
  '/cdn-cgi',
]);

// 页面切换动画变体：保留极轻量的纵向位移，避免横向滑动打断阅读
export const pageVariants = {
  initial: {
    opacity: 0,
    y: 6,
    scale: 0.995,
  },
  in: {
    opacity: 1,
    y: 0,
    scale: 1,
  },
  out: {
    opacity: 0,
    y: -2,
    scale: 0.995,
  },
};

// 统一过渡常量，结合 useReducedMotion 可降级
// duration 收紧到 0.22s + easeOut，让 SPA 路由切换更跟手（mode="wait" 会串联进出动画）
export const PAGE_TRANSITION = { type: 'tween', ease: 'easeOut', duration: 0.22 } as const;
export const NAV_SPRING = { type: 'spring', stiffness: 100, damping: 20 } as const;
export const TOTP_SPRING = { type: 'spring', stiffness: 300, damping: 30 } as const;

// React 19 文档元数据：路由配置
export const routeConfig: {
  titles: Record<string, string>;
  descriptions: Record<string, string>;
} = {
  titles: {
    '/': 'Synapse - 综合服务平台',
    '/tts': 'Synapse - 语音合成',
    '/transcribe': 'Synapse - 语音转文本',
    '/welcome': 'Synapse - 欢迎页面',
    '/login': 'Synapse - 登录',
    '/register': 'Synapse - 注册',
    '/auth/linuxdo/callback': 'Synapse - Linux.do 登录',
    '/auth/provider/bind': 'Synapse - 绑定第三方登录',
    '/translate': 'Synapse - 翻译与朗读',
    '/policy': 'Synapse - 服务条款',
    '/api-docs': 'Synapse - API 文档',
    '/fbi-wanted': 'Synapse - FBI通缉犯查询',
    '/lottery': 'Synapse - 抽奖系统',
    '/anti-counterfeit': 'Synapse - 安踏防伪查询',
    '/admin/lottery': 'Synapse - 抽奖管理',
    '/admin/coin-flip': 'Synapse - 硬币翻转记录',
    '/admin/users': 'Synapse - 用户管理',
    '/admin': 'Synapse - 管理后台',
    '/github-billing': 'Synapse - GitHub账单查询',
    '/logshare': 'Synapse - 日志分享',
    '/case-converter': 'Synapse - 大小写转换',
    '/word-count': 'Synapse - 字数统计',
    '/age-calculator': 'Synapse - 年龄计算器',
    '/tianshi': 'Synapse - 天时',
    '/geogebra': 'Synapse - GeoGebra 工作台',
    '/geogebra/share': 'Synapse - GeoGebra 分享',
    '/bilibili-sync': 'Synapse - B 站登录态同步',
    '/pixel': 'Synapse - Pixel 自助折扣链接',
    '/vt-ratios': 'Synapse - v-t 图六个比例',
    '/email-sender': 'Synapse - 邮件发送',
    '/profile': 'Synapse - 个人资料',
    '/outemail': 'Synapse - 外部邮件',
    '/support': 'Synapse - 支持中心',
    '/admin/support': 'Synapse - 支持中心（管理端）',
    '/admin/page-access': 'Synapse - 页面可见性',
    '/modlist': 'Synapse - 模组列表',
    '/smart-human-check': 'Synapse - 智能人机验证',
    '/notification-test': 'Synapse - 通知测试',
    '/cdn-cgi': 'Synapse - Cloudflare 验证',
    '/captcha-verify': 'Synapse - 人机验证',
    '/hcaptcha-verify': 'Synapse - 人机验证',
    '/challenge': 'Synapse - 人机验证',
    '/artifacts': 'NexAI Artifacts',
    '/image-upload': 'Synapse - 图片上传',
    '/librechat': 'Synapse - LibreChat',
    '/tiger-adventure': 'Synapse - 老虎冒险',
    '/coin-flip': 'Synapse - 硬币翻转',
    '/markdown-export': 'Synapse - Markdown导出',
    '/doc-convert': 'Synapse - Markdown 转 Word',
    '/articles': 'Synapse - Markdown 文章',
    '/campus-emergency': 'Synapse - 校园紧急情况',
    '/tamper-detection-demo': 'Synapse - 篡改检测演示',
    '/demo': 'Synapse - 演示中心',
    '/demo/xiaohongshu': 'Synapse - 小红书演示',
    '/demo/meditation': 'Synapse - 冥想应用演示',
    '/demo/music': 'Synapse - 音乐播放器演示',
    '/demo/finance': 'Synapse - 金融应用演示',
    '/store': 'Synapse - 资源商店',
    '/admin/store': 'Synapse - 商店管理',
    '/admin/store/resources': 'Synapse - 资源管理',
    '/admin/store/cdks': 'Synapse - CDK管理',
    '/admin/mobile-token-lineage': 'Synapse - 登录令牌血缘',
    '/admin/policy-consents': 'Synapse - 政策同意记录',
    '/public-shortlink': 'Synapse - 公共短链创建',
  },
  descriptions: {
    '/': 'Synapse综合服务平台，汇集语音合成、文本翻译、资源商店、效率工具与信息查询',
    '/tts': '使用Synapse进行高质量的文本转语音合成',
    '/transcribe': '上传录音即可转写为文字,支持纯文本、带时间线文本与 SRT 字幕三种产物',
    '/translate': '使用 CDict 或 DeepLX 翻译文本，查看音标与词典释义，并朗读原文和译文',
    '/lottery': '参与Synapse抽奖活动，赢取丰厚奖励',
    '/word-count': '精确统计文本字数、字符数、段落数等信息',
    '/age-calculator': '精确计算年龄，支持多种日期格式和时区',
    '/tianshi': '诊断你对中国传统时间文化的真实理解：按误解给出动画补救、知识卡与变式复测',
    '/geogebra': '编写数学脚本、运行交互画布并管理项目',
    '/geogebra/share': '查看 GeoGebra 公开分享的画布',
    '/bilibili-sync': '在设备之间同步 B 站登录态，下载配套浏览器扩展',
    '/pixel': '用卡密提交账号，自助获取折扣链接与绑卡结果',
    '/vt-ratios': '用 v-t 图交互演示初速度为零的匀变速直线运动的六条比例推论',
    '/logshare': '安全分享和查看日志文件，支持加密传输',
    '/artifacts': 'View a shared NexAI Artifact.',
    '/store': '浏览和下载优质资源，提升开发效率',
  },
};
