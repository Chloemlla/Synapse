/**
 * 变式复测题：只服务于「补救后回头验证」，不进入 50 题正式卷。
 *
 * 为什么单独成文件：
 * - 正式卷要保证 50 题的诊断覆盖面，复测题混进去会挤占配额；
 * - 复测题必须与正式卷**同一机制、不同题面**，否则测到的只是记忆力而不是理解；
 * - 每条变式都显式绑定它要复测的误概念 id，这样「复测针对哪几条」是可追溯的。
 *
 * 覆盖原则：优先给「可被判定为确认」的误概念补变式（正式卷里至少两个题面命中过的那些），
 * 因为只有它们才可能出现在「确认误解」清单里、才需要复测。
 */
import type { TianshiItem } from "./types";

export const TIANSHI_VARIANT_ITEMS: TianshiItem[] = [
  // —— 月相 ——
  {
    id: "D3-V-M31",
    domain: "D3",
    source: "variant",
    difficulty: 2,
    stem: "农历十六的月亮，什么时候最圆？",
    options: [
      { id: "A", text: "十五那晚最圆，十六只是看起来圆", misconceptionId: "M31" },
      { id: "B", text: "取决于「望」这个时刻落在哪一天，可能十五、十六或十七" },
      { id: "C", text: "一定是十七最圆", misconceptionId: "M63" },
      { id: "D", text: "中秋那天最圆", misconceptionId: "M32" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-MOON-FULL",
    explain:
      "「圆」是望这个精确时刻。朔固定在初一，望在其后约 14.77 天，落在哪一天取决于朔发生在几点，所以望可能在十五、十六或十七。",
    sources: ["Meeus《Astronomical Algorithms》第 49 章"],
  },
  {
    id: "D3-V-M34",
    domain: "D3",
    source: "variant",
    difficulty: 1,
    stem: "为什么我们看不到月亮被太阳照亮的那一半？",
    options: [
      { id: "A", text: "因为地球挡住了太阳光", misconceptionId: "M34" },
      { id: "B", text: "因为月球自己在发光，明暗是它自己变的", misconceptionId: "M67" },
      { id: "C", text: "因为一半朝向地球、一半背向地球，朝向角度决定我们看到多少" },
      { id: "D", text: "因为大气层把光线散射掉了", misconceptionId: "M68" },
    ],
    answerOptionId: "C",
    knowledgeCardId: "K-MOON-SHAPE",
    explain:
      "月球永远只有一半被照亮。它绕地球转时，这一半朝向地球的角度不断变化，我们看到的比例随之改变。地球影子遮住月球是月食，与月相是两回事。",
    sources: ["高中地理·月相"],
  },
  {
    id: "D3-V-M33",
    domain: "D3",
    source: "variant",
    difficulty: 2,
    stem: "农历初七、初八的傍晚，月亮在天空的什么位置？",
    options: [
      { id: "A", text: "东方地平线，整夜可见", misconceptionId: "M33" },
      { id: "B", text: "西南方天空，前半夜可见", },
      { id: "C", text: "正南方，只在后半夜出现", misconceptionId: "M65" },
      { id: "D", text: "正上方，只在正午可见", misconceptionId: "M66" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-MOON-WHEN",
    explain:
      "上弦月比太阳晚升约 6 小时：黄昏时挂在西南方，午夜前后落下。所以初七、初八的傍晚往西南看，能看到半个月亮。",
    sources: ["高中地理·月相"],
  },
  {
    id: "D3-V-M35",
    domain: "D3",
    source: "variant",
    difficulty: 2,
    stem: "「望」的前一天在农历里叫什么？",
    options: [
      { id: "A", text: "既望", misconceptionId: "M35" },
      { id: "B", text: "十四", },
      { id: "C", text: "晦", misconceptionId: "M70" },
      { id: "D", text: "朔", misconceptionId: "M69" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-JIWANG",
    explain:
      "「望」当天是十五前后；望的前一天就是十四，没有专门的古称。「既望」是望日之后一天（通常十六），「朔」是初一，「晦」是月末。",
    sources: ["《说文解字》望、朔、晦条"],
  },

  // —— 节气 ——
  {
    id: "D2-V-M21",
    domain: "D2",
    source: "variant",
    difficulty: 2,
    stem: "同一个节气，在农历上的日期每年一样吗？",
    options: [
      { id: "A", text: "一样，因为节气按农历月份排", misconceptionId: "M21" },
      { id: "B", text: "不一样，节气按太阳黄经定，在农历上的日期会飘", },
      { id: "C", text: "一样，每年都是同一天", misconceptionId: "M100" },
      { id: "D", text: "不一样，因为节气跟着月相变", misconceptionId: "M27" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-TERM",
    explain:
      "节气是阳历成分：按太阳黄经每 15° 划分，所以在公历上很稳定、在农历上反而每年不同。这正是「节气不属于农历」的最直接证据。",
    sources: ["GB/T 33661—2017", "《淮南子·天文训》"],
  },
  {
    id: "D2-V-M22",
    domain: "D2",
    source: "variant",
    difficulty: 2,
    stem: "「清明前后，种瓜点豆」这句农谚里的清明，是按什么定的？",
    options: [
      { id: "A", text: "按农历三月初", misconceptionId: "M22" },
      { id: "B", text: "按太阳到达黄经 15° 的时刻", },
      { id: "C", text: "按月相，每年开春的第一次满月", misconceptionId: "M27" },
      { id: "D", text: "按公历固定 4 月 5 日", misconceptionId: "M28" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-QINGMING",
    explain:
      "农谚里的节气依然是节气：太阳黄经 15° 交清明，公历 4 月 4–6 日之间。农历三月初只是它大致落点，不是判定依据。",
    sources: ["GB/T 33661—2017"],
  },
  {
    id: "D2-V-M23",
    domain: "D2",
    source: "variant",
    difficulty: 2,
    stem: "「夏至」这一天是一年中最热的一天吗？",
    options: [
      { id: "A", text: "是，太阳最高所以最热", misconceptionId: "M23" },
      { id: "B", text: "不是，最热通常在夏至后一段时间", },
      { id: "C", text: "是，白昼最长所以最热", misconceptionId: "M30" },
      { id: "D", text: "不是，最热在夏至之前", misconceptionId: "M29" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-WINTER",
    explain:
      "夏至太阳最高、白昼最长，但地面热量有惯性：吸热仍多于散热，气温继续上升，最热通常出现在夏至后约一个月（三伏）。冬至同理。",
    sources: ["《月令七十二候集解》", "高中地理·地球运动"],
  },
  {
    id: "D2-V-M24",
    domain: "D2",
    source: "variant",
    difficulty: 3,
    stem: "为什么夏至前后的节气间隔比冬至前后略长？",
    options: [
      { id: "A", text: "因为节气间隔本来就是平均 15 天", misconceptionId: "M24" },
      { id: "B", text: "因为地球在远日点附近公转较慢，走完 15° 需要更久", },
      { id: "C", text: "因为夏至前后月亮走得慢", misconceptionId: "M27" },
      { id: "D", text: "因为节气间隔没有规律", misconceptionId: "M19" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-TERM-GAP",
    explain:
      "节气按黄经均分，但地球公转速度随日地距离变化：7 月初在远日点附近较慢，所以夏至前后每个节气约 15.7 天；1 月初近日点较快，约 14.7 天。",
    sources: ["Meeus《Astronomical Algorithms》", "高中地理·地球公转"],
  },
  {
    id: "D2-V-M26",
    domain: "D2",
    source: "variant",
    difficulty: 1,
    stem: "二十四节气最初是为了什么而定的？",
    options: [
      { id: "A", text: "记录农事经验", misconceptionId: "M26" },
      { id: "B", text: "确定太阳在黄道上的位置刻度", },
      { id: "C", text: "划分月相周期", misconceptionId: "M97" },
      { id: "D", text: "安排农历月份", misconceptionId: "M21" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-TERM",
    explain:
      "节气先是天文刻度：古人用圭表测影、再按黄经等分，农业只是这套刻度的应用。非遗认定的是它的天文历法价值，不只是农谚。",
    sources: ["《周礼·地官·大司徒》", "《淮南子·天文训》"],
  },

  // —— 历法 ——
  {
    id: "D1-V-M11",
    domain: "D1",
    source: "variant",
    difficulty: 2,
    stem: "为什么农历要加闰月，而不是每年固定 12 个月？",
    options: [
      { id: "A", text: "因为农历想跟月亮走，不需要管太阳", misconceptionId: "M11" },
      { id: "B", text: "因为 12 个朔望月只有约 354 天，比回归年短约 11 天，不加闰月季节会漂移", },
      { id: "C", text: "因为农历每年都要补两个月", misconceptionId: "M15" },
      { id: "D", text: "因为公历闰年的影响", misconceptionId: "M14" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-LUNAR",
    explain:
      "纯阴历每年比回归年短约 11 天，几十年后春节就会跑到夏天。农历用闰月把「月亮的年」拉回「太阳的年」，所以它是阴阳合历。",
    sources: ["GB/T 33661—2017《农历的编算和颁行》"],
  },
  {
    id: "D1-V-M12",
    domain: "D1",
    source: "variant",
    difficulty: 2,
    stem: "农历闰年比平年多出多少天？",
    options: [
      { id: "A", text: "多一个月，约 29 或 30 天", },
      { id: "B", text: "多两个月，约 60 天", misconceptionId: "M15" },
      { id: "C", text: "农历年固定 12 个月，没有真正多出来的月", misconceptionId: "M12" },
      { id: "D", text: "多出的天数不确定，由历官决定", misconceptionId: "M16" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-LEAP",
    explain:
      "闰年只加一个闰月，所以多出的就是这一个月本身：29 或 30 天。平年 354/355 天，闰年 383/384 天。",
    sources: ["GB/T 33661—2017"],
  },
  {
    id: "D1-V-M13",
    domain: "D1",
    source: "variant",
    difficulty: 3,
    stem: "「今年闰哪个月」是怎么定出来的？",
    options: [
      { id: "A", text: "按固定的十九年七闰表查", misconceptionId: "M13" },
      { id: "B", text: "在冬至所在月与下一个冬至月之间，找第一个没有中气的月", },
      { id: "C", text: "随机指定，只要一年 13 个月", misconceptionId: "M16" },
      { id: "D", text: "按公历日期的落点决定", misconceptionId: "M14" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-LEAP",
    explain:
      "规则是确定性的：冬至所在月为十一月；两个十一月之间有 13 个月时，第一个不含中气的月为闰月。十九年七闰只是长期统计，不是查表规则。",
    sources: ["GB/T 33661—2017"],
  },

  // —— 时辰 ——
  {
    id: "D4-V-M41",
    domain: "D4",
    source: "variant",
    difficulty: 1,
    stem: "晚上 23:30 属于哪个时辰？",
    options: [
      { id: "A", text: "子时", },
      { id: "B", text: "亥时", misconceptionId: "M72" },
      { id: "C", text: "丑时", misconceptionId: "M71" },
      { id: "D", text: "已经过了子时，属于第二天", misconceptionId: "M41" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-SHICHEN",
    explain: "子时是 23:00–01:00，23:30 正处在子时的前半段。子时跨日，所以才有「早子/晚子」的换日说法。",
    sources: ["《汉书·律历志》"],
  },
  {
    id: "D4-V-M42",
    domain: "D4",
    source: "variant",
    difficulty: 2,
    stem: "凌晨 02:00 是几更？",
    options: [
      { id: "A", text: "四更", },
      { id: "B", text: "三更", misconceptionId: "M42" },
      { id: "C", text: "五更", misconceptionId: "M106" },
      { id: "D", text: "二更", misconceptionId: "M105" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-WATCH",
    explain: "一更 19–21，二更 21–23，三更 23–01，四更 01–03，五更 03–05。凌晨 2 点在四更。",
    sources: ["古代计时制度"],
  },
  {
    id: "D4-V-M45",
    domain: "D4",
    source: "variant",
    difficulty: 1,
    stem: "古代的一个时辰相当于现代多长时间？",
    options: [
      { id: "A", text: "2 小时" },
      { id: "B", text: "1 小时", misconceptionId: "M45" },
      { id: "C", text: "4 小时", misconceptionId: "M76" },
      { id: "D", text: "半小时", misconceptionId: "M75" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-SHICHEN",
    explain: "一天 12 个时辰，一个时辰正好 2 小时：午时 11–13，未时 13–15。",
    sources: ["《汉书·律历志》"],
  },

  // —— 观象 ——
  {
    id: "D5-V-M51",
    domain: "D5",
    source: "variant",
    difficulty: 2,
    stem: "古人为什么能靠看北斗判断季节？",
    options: [
      { id: "A", text: "因为这是流传下来的迷信习惯", misconceptionId: "M51" },
      { id: "B", text: "因为北斗绕北天极旋转，同一黄昏时刻斗柄朝向随季节改变", },
      { id: "C", text: "因为北斗整体每年向东移动一圈", misconceptionId: "M77" },
      { id: "D", text: "因为春天北斗会沉到地平线以下", misconceptionId: "M78" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-DIPPER",
    explain:
      "地球公转使同一时刻的星空整体西移，北斗的斗柄朝向因此随季节变化：东春、南夏、西秋、北冬。这是可重复观测的天象规律。",
    sources: ["《鹖冠子·环流》"],
  },
  {
    id: "D5-V-M52",
    domain: "D5",
    source: "variant",
    difficulty: 2,
    stem: "古人如何用圭表确定「冬至」这一天？",
    options: [
      { id: "A", text: "测一年中正午影长最长的那一天", },
      { id: "B", text: "测一天中影子的方向变化", misconceptionId: "M52" },
      { id: "C", text: "看月亮最圆的那一天", misconceptionId: "M80" },
      { id: "D", text: "以农历十一月初一为准", misconceptionId: "M79" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-GNOMON",
    explain:
      "圭表测正午影长：影最长的一天就是冬至（太阳高度最低），最短的是夏至。这是节气的观测起源，与农历月份无关。",
    sources: ["《周礼·地官·大司徒》", "《淮南子·天文训》"],
  },
  {
    id: "D5-V-M55",
    domain: "D5",
    source: "variant",
    difficulty: 1,
    stem: "「日晷」上影子移动一「寸」，古人用来表示什么？",
    options: [
      { id: "A", text: "一段时间", },
      { id: "B", text: "一种文学修辞，没有实际计量", misconceptionId: "M55" },
      { id: "C", text: "月亮的圆缺程度", misconceptionId: "M81" },
      { id: "D", text: "蜡烛燃烧的长度", misconceptionId: "M82" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-GNOMON",
    explain:
      "日晷以影计时，影长与方位对应具体时刻。「一寸光阴」正是从「影长一寸 = 一段时间」这句话来的。",
    sources: ["《淮南子·天文训》", "中国古代计时制度"],
  },
];

const VARIANT_BY_ID = new Map(TIANSHI_VARIANT_ITEMS.map((item) => [item.id, item]));

export function getVariantItem(id: string): TianshiItem | undefined {
  return VARIANT_BY_ID.get(id);
}
