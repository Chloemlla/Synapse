/**
 * W1 题库：20 道人工审核题。
 *
 * 编写纪律：
 * - 每题恰好一个正确项，三个干扰项各绑一条真实误概念（见 misconceptions.ts）；
 * - 答案不写「常识认为」，只写能落到天文/历法定义上的话；
 * - `sources` 是给报告和答辩用的出处，引用公开文本，不引用不可查的网络帖子。
 */
import type { TianshiItem } from "./types";

export const TIANSHI_ITEMS: TianshiItem[] = [
  // ——————————————— D1 历法之基 ———————————————
  {
    id: "D1-M11-01",
    domain: "D1",
    difficulty: 1,
    stem: "农历是阴历吗？",
    options: [
      { id: "A", text: "是阴历，月份完全按月相定，不考虑太阳", misconceptionId: "M11" },
      { id: "B", text: "是阳历，和公历一样按太阳运行排月", misconceptionId: "M17" },
      { id: "C", text: "是阴历，一年固定 12 个月，闰月只是凑整", misconceptionId: "M12" },
      { id: "D", text: "是阴阳合历：月按朔望，年按回归年，用闰月协调两者" },
    ],
    answerOptionId: "D",
    knowledgeCardId: "K-LUNAR",
    explain:
      "农历的「月」由朔望决定（初一必是朔日，29 或 30 天），「年」要贴近回归年，两者每年差约 11 天，用闰月补回来。所以它是阴阳合历，不是纯阴历。",
    sources: ["GB/T 33661—2017《农历的编算和颁行》"],
  },
  {
    id: "D1-M12-01",
    domain: "D1",
    difficulty: 1,
    stem: "一个农历闰年通常有几个月？",
    options: [
      { id: "A", text: "12 个月，和平年一样", misconceptionId: "M12" },
      { id: "B", text: "13 个月", },
      { id: "C", text: "14 个月", misconceptionId: "M15" },
      { id: "D", text: "不一定，看当年加几个闰月", misconceptionId: "M16" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-LEAP",
    explain: "农历闰年只加一个闰月，共 13 个月，全年 383 或 384 天；平年 12 个月，354 或 355 天。",
    sources: ["GB/T 33661—2017《农历的编算和颁行》"],
  },
  {
    id: "D1-M13-01",
    domain: "D1",
    difficulty: 2,
    stem: "农历的闰月是按什么规则确定的？",
    options: [
      { id: "A", text: "两个十一月之间若有 13 个月，第一个没有中气的月就是闰月" },
      { id: "B", text: "每三年固定加一个闰月", misconceptionId: "M13" },
      { id: "C", text: "根据公历闰年补足 365 天", misconceptionId: "M14" },
      { id: "D", text: "由历官根据当年情况临时决定", misconceptionId: "M16" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-LEAP",
    explain:
      "冬至所在的农历月固定为十一月。两个相邻十一月之间如果出现 13 个月，说明多出一个，第一个不含中气的月即为闰月。「十九年七闰」只是长期近似，不是判定规则。",
    sources: ["GB/T 33661—2017《农历的编算和颁行》"],
  },
  {
    id: "D1-M14-01",
    domain: "D1",
    difficulty: 2,
    stem: "农历一年有多少天？",
    options: [
      { id: "A", text: "固定 365 天", misconceptionId: "M14" },
      { id: "B", text: "平年 354 或 355 天，闰年 383 或 384 天" },
      { id: "C", text: "固定 354 天", misconceptionId: "M12" },
      { id: "D", text: "固定 360 天，正好 12 个三十天", misconceptionId: "M18" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-SPRING",
    explain:
      "农历月按朔望是 29 或 30 天，平年 12 个月合计 354 或 355 天；闰年加一个月，383 或 384 天。正因为年长不固定，正月初一在公历 1 月 21 日至 2 月 20 日之间浮动。",
    sources: ["GB/T 33661—2017《农历的编算和颁行》"],
  },

  // ——————————————— D2 二十四节气 ———————————————
  {
    id: "D2-M21-01",
    domain: "D2",
    difficulty: 1,
    stem: "二十四节气是按什么划分的？",
    options: [
      { id: "A", text: "太阳在黄道上的位置，每 15° 一个节气" },
      { id: "B", text: "农历月份，每月固定两个", misconceptionId: "M21" },
      { id: "C", text: "月相变化，每个朔望周期分八段", misconceptionId: "M27" },
      { id: "D", text: "古代农事经验的总结，没有天文依据", misconceptionId: "M26" },
    ],
    answerOptionId: "A",
    knowledgeCardId: "K-TERM",
    explain:
      "春分定为太阳黄经 0°，此后每 15° 一个节气：清明 15°、夏至 90°、秋分 180°、冬至 270°。它属于阳历成分，所以节气在公历上的日期很稳定，在农历上反而飘忽。",
    sources: ["GB/T 33661—2017", "《淮南子·天文训》"],
  },
  {
    id: "D2-M22-01",
    domain: "D2",
    difficulty: 2,
    stem: "清明属于哪一类？",
    options: [
      { id: "A", text: "农历节日，固定在三月初", misconceptionId: "M22" },
      { id: "B", text: "节气，太阳黄经 15°，公历 4 月 4–6 日" },
      { id: "C", text: "公历节日，固定 4 月 5 日", misconceptionId: "M28" },
      { id: "D", text: "按月相定的节日", misconceptionId: "M27" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-QINGMING",
    explain:
      "清明是节气，由太阳到达黄经 15° 的时刻决定，所以落在公历 4 月 4–6 日之间。它同时是法定节假日，但日期依据是天文刻度，不是农历三月。",
    sources: ["GB/T 33661—2017", "《淮南子·天文训》"],
  },
  {
    id: "D2-M23-01",
    domain: "D2",
    difficulty: 2,
    stem: "冬至是一年中气温最低的一天吗？",
    options: [
      { id: "A", text: "是，太阳离我们最远，所以最冷", misconceptionId: "M23" },
      { id: "B", text: "是，因为这一天黑夜最长", misconceptionId: "M30" },
      { id: "C", text: "不是，最冷出现在冬至之前", misconceptionId: "M29" },
      { id: "D", text: "不是，最冷通常出现在此后约一个月的「三九」" },
    ],
    answerOptionId: "D",
    knowledgeCardId: "K-WINTER",
    explain:
      "冬至太阳高度最低、白昼最短，地面接收的太阳辐射最少；但热量收支有滞后，地面继续失热，气温通常还要再降，最冷多在冬至后约一个月（三九）。",
    sources: ["《月令七十二候集解》", "高中地理·地球运动"],
  },
  {
    id: "D2-M24-01",
    domain: "D2",
    difficulty: 3,
    stem: "相邻两个节气之间总是相隔约 15 天吗？",
    options: [
      { id: "A", text: "是，一年 365 天均分，正好 15 天左右", misconceptionId: "M24" },
      { id: "B", text: "不是，约 14.7–15.7 天，因为地球公转速度随日地距离变化" },
      { id: "C", text: "不是，随月相在 29 天和 30 天之间变化", misconceptionId: "M27" },
      { id: "D", text: "不是，逐年变化且没有规律", misconceptionId: "M19" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-TERM-GAP",
    explain:
      "节气按太阳黄经均分，但地球公转速度在近日点附近快、远日点附近慢，所以太阳走完 15° 所需时间并不相等：夏至前后约 15.7 天，冬至前后约 14.7 天。规律完全可计算。",
    sources: ["Meeus《Astronomical Algorithms》", "高中地理·地球公转"],
  },
  {
    id: "D2-M25-01",
    domain: "D2",
    difficulty: 1,
    stem: "春分这一天，太阳直射哪里？",
    options: [
      { id: "A", text: "北回归线", misconceptionId: "M83" },
      { id: "B", text: "南回归线", misconceptionId: "M84" },
      { id: "C", text: "赤道" },
      { id: "D", text: "北极点", misconceptionId: "M85" },
    ],
    answerOptionId: "C",
    knowledgeCardId: "K-EQUINOX",
    explain: "春分、秋分太阳直射赤道，全球昼夜等长；夏至直射北回归线，冬至直射南回归线。",
    sources: ["高中地理·地球运动"],
  },

  // ——————————————— D3 月相与潮汐 ———————————————
  {
    id: "D3-M31-01",
    domain: "D3",
    difficulty: 1,
    stem: "农历十五的月亮一定最圆吗？",
    options: [
      { id: "A", text: "一定，十五月圆是常识", misconceptionId: "M31" },
      { id: "B", text: "不一定，望可能落在十五、十六或十七" },
      { id: "C", text: "不一定，望其实总落在十七", misconceptionId: "M63" },
      { id: "D", text: "一定，中秋就是证明", misconceptionId: "M32" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-MOON-FULL",
    explain:
      "朔固定在初一，但从朔到望要 14.77 天，望的时刻落在哪一天取决于朔发生在一天中的哪一刻，所以望可能在十五、十六或十七，十六居多。「十五的月亮十六圆」就是说的这件事。",
    sources: ["Meeus《Astronomical Algorithms》第 49 章"],
  },
  {
    id: "D3-M32-01",
    domain: "D3",
    difficulty: 2,
    stem: "中秋节的月亮是一年里最圆的吗？",
    options: [
      { id: "A", text: "是，中秋就是为满月设的节日", misconceptionId: "M32" },
      { id: "B", text: "不一定，望的时刻未必落在八月十五当天" },
      { id: "C", text: "是，秋分前后月亮离地球最近", misconceptionId: "M62" },
      { id: "D", text: "不是，冬至的满月才最圆", misconceptionId: "M64" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-MOON-FULL",
    explain:
      "中秋固定在农历八月十五，但「望」是一个精确时刻，可能落在十四到十七之间；圆不圆只与相位有关，与季节、地月距离无关（距离只影响视直径大小）。",
    sources: ["Meeus《Astronomical Algorithms》第 49 章"],
  },
  {
    id: "D3-M33-01",
    domain: "D3",
    difficulty: 2,
    stem: "上弦月通常在什么时候能看到？",
    options: [
      { id: "A", text: "整夜可见，从日落到日出", misconceptionId: "M33" },
      { id: "B", text: "只在后半夜可见", misconceptionId: "M65" },
      { id: "C", text: "只在正午可见", misconceptionId: "M66" },
      { id: "D", text: "黄昏时在西南方，前半夜可见，午夜前后落下" },
    ],
    answerOptionId: "D",
    knowledgeCardId: "K-MOON-WHEN",
    explain:
      "上弦月出现在农历初七、初八：太阳落山时它正挂在西南方天空，午夜前后落下。下弦月相反，午夜升起、黎明在东南方。",
    sources: ["高中地理·月相", "Meeus《Astronomical Algorithms》"],
  },
  {
    id: "D3-M34-01",
    domain: "D3",
    difficulty: 1,
    stem: "月相是怎么形成的？",
    options: [
      { id: "A", text: "地球的影子落在月球上", misconceptionId: "M34" },
      { id: "B", text: "月球自己会发光，亮度周期性变化", misconceptionId: "M67" },
      { id: "C", text: "云层遮挡造成的", misconceptionId: "M68" },
      { id: "D", text: "日、地、月相对位置变化，我们看到被照亮部分的比例不同" },
    ],
    answerOptionId: "D",
    knowledgeCardId: "K-MOON-SHAPE",
    explain:
      "月球不发光，我们看到的是它被太阳照亮的一半。随着月球绕地球公转，被照亮部分朝向地球的比例改变，就形成月相。地球影子落到月球上造成的是月食，不是月相。",
    sources: ["高中地理·月相"],
  },
  {
    id: "D3-M35-01",
    domain: "D3",
    difficulty: 2,
    stem: "《赤壁赋》「壬戌之秋，七月既望」中的「既望」指农历哪一天？",
    options: [
      { id: "A", text: "十五", misconceptionId: "M35" },
      { id: "B", text: "初一", misconceptionId: "M69" },
      { id: "C", text: "十六" },
      { id: "D", text: "三十", misconceptionId: "M70" },
    ],
    answerOptionId: "C",
    knowledgeCardId: "K-JIWANG",
    explain: "「望」是满月那天，「既望」是望日之后一天，通常为十六。初一是朔，月末是晦。",
    sources: ["苏轼《赤壁赋》", "《说文解字》望、朔、晦条"],
  },

  // ——————————————— D4 时辰与纪年 ———————————————
  {
    id: "D4-M41-01",
    domain: "D4",
    difficulty: 1,
    stem: "十二时辰中的「子时」是现在的几点到几点？",
    options: [
      { id: "A", text: "00:00–02:00", misconceptionId: "M41" },
      { id: "B", text: "01:00–03:00", misconceptionId: "M71" },
      { id: "C", text: "22:00–24:00", misconceptionId: "M72" },
      { id: "D", text: "23:00–次日 01:00" },
    ],
    answerOptionId: "D",
    knowledgeCardId: "K-SHICHEN",
    explain:
      "十二时辰以子时为首：子时 23:00–01:00，丑时 01:00–03:00，依此类推。子时跨日，命理里还有「早子/晚子」两种换日口径。",
    sources: ["《汉书·律历志》", "GB/T 33661—2017 附录"],
  },
  {
    id: "D4-M42-01",
    domain: "D4",
    difficulty: 2,
    stem: "俗语「三更半夜」中的「三更」是几点？",
    options: [
      { id: "A", text: "凌晨三点", misconceptionId: "M42" },
      { id: "B", text: "21:00–23:00", misconceptionId: "M73" },
      { id: "C", text: "23:00–次日 01:00" },
      { id: "D", text: "01:00–03:00", misconceptionId: "M74" },
    ],
    answerOptionId: "C",
    knowledgeCardId: "K-WATCH",
    explain:
      "一夜分五更：一更 19–21，二更 21–23，三更 23–01，四更 01–03，五更 03–05。三更正好是子时，所以叫「三更半夜」。",
    sources: ["《颜氏家训》更鼓记载", "古代计时制度常识"],
  },
  {
    id: "D4-M45-01",
    domain: "D4",
    difficulty: 1,
    stem: "古代的一个时辰相当于现在的多久？",
    options: [
      { id: "A", text: "1 小时", misconceptionId: "M45" },
      { id: "B", text: "半小时", misconceptionId: "M75" },
      { id: "C", text: "2 小时" },
      { id: "D", text: "4 小时", misconceptionId: "M76" },
    ],
    answerOptionId: "C",
    knowledgeCardId: "K-SHICHEN",
    explain: "一天分十二时辰，一个时辰 = 2 小时；一个时辰又分八刻，一刻约 15 分钟。",
    sources: ["《汉书·律历志》"],
  },

  // ——————————————— D5 观象与生活 ———————————————
  {
    id: "D5-M51-01",
    domain: "D5",
    difficulty: 2,
    stem: "「斗柄东指，天下皆春」说的是什么？",
    options: [
      { id: "A", text: "迷信说法，没有天文依据", misconceptionId: "M51" },
      { id: "B", text: "北斗七星整体向东移动", misconceptionId: "M77" },
      { id: "C", text: "春天北斗七星沉到地平线以下", misconceptionId: "M78" },
      { id: "D", text: "黄昏观测到斗柄指向东方时，对应春季" },
    ],
    answerOptionId: "D",
    knowledgeCardId: "K-DIPPER",
    explain:
      "北斗绕北极星周日旋转，同一黄昏时刻斗柄朝向随季节改变：东春、南夏、西秋、北冬。这是古人可重复观测、可验证的天象规律，不是迷信。",
    sources: ["《鹖冠子·环流》"],
  },
  {
    id: "D5-M52-01",
    domain: "D5",
    difficulty: 2,
    stem: "圭表最主要能测什么？",
    options: [
      { id: "A", text: "只能测一天中的时刻", misconceptionId: "M52" },
      { id: "B", text: "正午日影长度：影最长的一天是冬至，最短是夏至" },
      { id: "C", text: "只能测节气，不能测时刻", misconceptionId: "M79" },
      { id: "D", text: "用来测月亮的位置", misconceptionId: "M80" },
    ],
    answerOptionId: "B",
    knowledgeCardId: "K-GNOMON",
    explain:
      "圭表由直立的表和水平的圭组成。正午影长在一年中周期性变化，最长的一天定为冬至、最短为夏至——节气的观测起源就在这里；同时它也能通过影长和方位读出一天中的时刻。",
    sources: ["《周礼·地官·大司徒》", "《淮南子·天文训》"],
  },
  {
    id: "D5-M55-01",
    domain: "D5",
    difficulty: 1,
    stem: "「一寸光阴一寸金」中的「光阴」本义是什么？",
    options: [
      { id: "A", text: "只是文学比喻，没有实物依据", misconceptionId: "M55" },
      { id: "B", text: "指月光的明暗", misconceptionId: "M81" },
      { id: "C", text: "指蜡烛燃烧的长度", misconceptionId: "M82" },
      { id: "D", text: "日晷或圭表上日影的移动，影长就是时间刻度" },
    ],
    answerOptionId: "D",
    knowledgeCardId: "K-GNOMON",
    explain:
      "古人用日晷测影计时，「光阴」就是日影的移动：影长一寸，对应一段时间。所以这句话原本不是纯修辞，而是有计量实物支撑的。",
    sources: ["《淮南子·天文训》", "中国古代计时制度"],
  },
];

const ITEM_BY_ID = new Map(TIANSHI_ITEMS.map((item) => [item.id, item]));

export function getItem(id: string): TianshiItem | undefined {
  return ITEM_BY_ID.get(id);
}
