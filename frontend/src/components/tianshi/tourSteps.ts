/**
 * 「天时」新手引导的步骤定义。
 *
 * 步骤只描述「看哪里、讲什么、要不要顺手切到某卷/某个动画页签」，
 * 具体的页面状态（切卷、切动画、打开示例知识卡）由 TianshiPage 在 onStepChange 里执行，
 * 这样引导组件本身不依赖页面内部状态，便于单独维护与测试。
 */
export type TianshiTourTab = 'sky' | 'quiz' | 'learn';
export type TianshiTourStageTab = 'moon' | 'tide' | 'solar' | 'shichen' | 'lunar' | 'sky';

export interface TianshiTourStep {
  id: string;
  title: string;
  body: string;
  tip?: string;
  /** 页面上用 data-tianshi-tour="<target>" 标记的高亮目标；缺省则居中显示。 */
  target?: string;
  /** 进入该步时自动切换到的「三卷」页签。 */
  tab?: TianshiTourTab;
  /** 进入该步时自动切换到的「六域动画」页签。 */
  stageTab?: TianshiTourStageTab;
  /** 进入该步时自动打开的知识卡（补救面板）；离开时由页面收起。 */
  openCardId?: string;
}

export const TIANSHI_TOUR_STEPS: TianshiTourStep[] = [
  {
    id: 'welcome',
    target: 'hero-title',
    tab: 'sky',
    title: '欢迎来到「天时」',
    body:
      '这里把二十四节气、农历、月相、时辰与观象，做成一套「看得见、测得出、补得上」的时间课。' +
      '花一分钟走一遍，关键功能和一些容易忽略的小细节都会带你点到。',
    tip: '随时可以点右上角关闭；之后也能用页面顶部的「新手引导」按钮重新打开。',
  },
  {
    id: 'volumes',
    target: 'volume-tabs',
    tab: 'sky',
    title: '三卷，一条学习路径',
    body:
      '卷上「观天象」看任意一天的天象与动画；卷中「试所学」做一次误概念诊断；' +
      '卷下「补学识」翻十六张知识卡。三步走完，就是一次完整的「诊断 → 补救 → 复测」。',
    tip: '也可以直接按键盘左右方向键，在三卷卷签之间切换。',
  },
  {
    id: 'almanac',
    target: 'almanac-table',
    tab: 'sky',
    title: '六栏历表，一天的天象都在这里',
    body:
      '农历、节气、月相、时辰、干支、太阳黄经——六栏都由天文历法按所选日期现算。' +
      '换一天，六栏一起变。',
  },
  {
    id: 'date',
    target: 'date-picker',
    tab: 'sky',
    title: '换一天看看',
    body:
      '可以直接选日期，也可以用「今天 / 下一个节气 / 冬至 / 夏至」快速跳转，或按前一日、后一日逐天翻。' +
      '试试你的生日，或苏轼写《赤壁赋》那一年。',
    tip: '日期范围支持 1900–2100 年。',
  },
  {
    id: 'today',
    target: 'today-panel',
    tab: 'sky',
    title: '今日历签',
    body:
      '历签把这一天的月相、农历、岁次和节气收在一张卡里。' +
      '手机上它会常驻在页签上方，不用左右找；桌面上则固定在右侧案头。',
    tip: '点「看这一天的六域动画」会直接回到卷上的动画剧场。',
  },
  {
    id: 'stage-tabs',
    target: 'stage-tabs',
    tab: 'sky',
    stageTab: 'moon',
    title: '六域动画剧场',
    body:
      '月相、潮汐、节气、时辰、历法、观象，六套动画共用同一个日期。' +
      '切一个页签，看不同知识域怎么连在一起。',
  },
  {
    id: 'stage-animation',
    target: 'stage-animation',
    tab: 'sky',
    stageTab: 'moon',
    title: '每张图都能拖',
    body:
      '拖月亮盘绕一圈就是一个农历月；拖潮汐曲线看大潮小潮；拖节气环绕一年；' +
      '拖时辰盘会跨过午夜进到下一天。键盘方向键也能步进。',
    tip: '每套动画下方都有一行小字，说明这张图在讲什么。',
  },
  {
    id: 'calendar',
    target: 'term-calendar',
    tab: 'sky',
    title: '年历与日历订阅',
    body:
      '「一年的节气与朔望」列出全年交节时刻与每次朔望，点任意节气就能跳到那天。' +
      '也可以下载 .ics，把节气和朔望导入手机或电脑日历。',
  },
  {
    id: 'quiz-modes',
    target: 'quiz-modes',
    tab: 'quiz',
    title: '卷中：选一种进入方式',
    body:
      '快测 10 题约 3 分钟，标准诊断 50 题约 8 分钟，主题闯关只深入一个知识域。' +
      '选好之后点「开始」，作答进度会自动保存，下次打开可以接着做。',
    tip: '免登录就能测；登录后误概念掌握度可以跨设备累计。',
  },
  {
    id: 'quiz-loop',
    target: 'quiz-loop',
    tab: 'quiz',
    title: '交卷后，你会拿到什么',
    body:
      '点上面的「开始」组卷作答；交卷后先看到五域雷达与逐题回顾，再是按影响面排序列出的每一条误概念：' +
      '可以点开知识卡看动画补救，最后用变式题复测是否真的补上。',
    tip: '报告还可以生成分享卡，只包含正确率、误概念名称与日期，不含任何身份信息。',
  },
  {
    id: 'quiz-rules',
    target: 'quiz-rules',
    tab: 'quiz',
    title: '判读规则与小细节',
    body:
      '同一误解被两个不同题面命中才判「确认」，只错一次记「疑似」，避免手滑被钉死。' +
      '答题时支持数字键选项、← → 翻页、Enter 下一题；任意跳题，未作答不判错，也可以提前交卷。',
    tip: '刷新或重新打开同一浏览器，会自动回到上次作答位置；匿名会话 7 天后自动清除。',
  },
  {
    id: 'learn-library',
    target: 'learn-library',
    tab: 'learn',
    title: '卷下：十六张知识卡',
    body:
      '每张知识卡对应诊断里可能命中的误解。可以在搜索框搜「闰月」「潮汐」等关键词，' +
      '点开卡片就能看到正文、出处与配套动画。',
  },
  {
    id: 'remedy-animation',
    target: 'remedy-animation',
    tab: 'learn',
    openCardId: 'K-LUNAR',
    title: '知识卡 × 动态演示',
    body:
      '这里以「农历是阴阳合历」为例：动画由天文历法按当前日期现算，' +
      '换日期或直接拖动动画，画面会重新计算。',
    tip: '演示结束后，这张卡片会自动收起，回到知识库。',
  },
  {
    id: 'remedy-ask',
    target: 'remedy-ask',
    tab: 'learn',
    openCardId: 'K-LUNAR',
    title: '还不懂，就着这张卡追问',
    body:
      '输入你的问题，AI 会结合这张知识卡和当前日期的天象数值来解释；' +
      '需要更长对话时，可以点「转到 LibreChat 继续问」。使用 AI 追问需要先登录并同意相关条款。',
  },
  {
    id: 'remedy-explain',
    target: 'remedy-explain',
    tab: 'learn',
    openCardId: 'K-LUNAR',
    title: '用自己的话讲一遍',
    body:
      '检验是不是真懂：写下你的理解，系统只判定你讲对了没有、还缺哪一环，不替你讲。' +
      '这个功能同样需要登录并同意相关条款。',
  },
  {
    id: 'done',
    target: 'tour-reopen',
    tab: 'sky',
    title: '准备好了吗？',
    body:
      '引导到这里就结束了。之后想再看，点页面顶部的「新手引导」按钮即可；' +
      '没走完的话，按钮会记住你上次停下的步骤。',
    tip: '建议先从 10 题快测开始，看看自己的误概念画像。',
  },
];
