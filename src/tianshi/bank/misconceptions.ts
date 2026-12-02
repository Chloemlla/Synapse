/**
 * 误概念目录：题库的骨架。
 *
 * 每条都必须满足三件事，否则不许进目录：
 * 1. 是**真实存在**的混淆（学生/成人访谈里能听到，或文献里有记载），不是编出来的错答案；
 * 2. 有一个明确的「正确认识」，能写进知识卡；
 * 3. 至少被两个不同题面探测到，否则诊断只能记「疑似」（见 diagnosis/scoring.ts）。
 *
 * ID 规则：M11–M5x 对应设计方案里的五大知识域，M6x/M7x/M8x 是题库扩充时新增的条目。
 */
import type { Misconception } from "./types";

export const MISCONCEPTIONS: Misconception[] = [
  // —— D1 历法之基 ——
  {
    id: "M11",
    label: "农历就是阴历（纯按月相）",
    correction: "农历是阴阳合历：月份按朔望（29 或 30 天），年份按回归年，用闰月把两者协调起来。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M12",
    label: "农历一年固定 12 个月、354 天",
    correction: "农历平年 354 或 355 天、12 个月；闰年 383 或 384 天、13 个月。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M13",
    label: "闰月按固定周期（如三年一闰）加",
    correction: "闰月由「无中气之月」决定，不是固定周期；19 年 7 闰只是长期近似。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M14",
    label: "农历跟着公历走：一年固定 365 天，春节日期由公历推出来",
    correction: "农历按朔定月、按回归年排岁，正月初一的公历日期在 1 月 21 日至 2 月 20 日之间浮动，不是由公历推出来的。",
    knowledgeCardId: "K-SPRING",
  },
  {
    id: "M15",
    label: "闰年要多加两个月",
    correction: "闰年只多一个闰月，共 13 个月。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M16",
    label: "闰月可以随意指定，没有规则",
    correction: "闰月的判定是确定性的：冬至所在月为十一月，两个十一月之间若有 13 个月，第一个无中气的月即为闰月。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M17",
    label: "农历其实是阳历，和公历一样按太阳排月",
    correction: "农历的月按朔望排，年按回归年排，是阴阳合历；公历才是纯阳历。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M18",
    label: "农历一年固定 360 天（12 个三十天）",
    correction: "农历月按朔望，29 或 30 天；平年 354/355 天，闰年 383/384 天。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M19",
    label: "节气间隔逐年变化、没有规律",
    correction: "节气的天文定义是确定的，间隔随地球公转速度在 14.7–15.7 天间变化，规律可计算。",
    knowledgeCardId: "K-TERM-GAP",
  },

  // —— D2 二十四节气 ——
  {
    id: "M21",
    label: "二十四节气按农历月份划分，每月两个",
    correction: "节气按太阳黄经每 15° 划分，是阳历成分，与农历月份没有固定对应关系。",
    knowledgeCardId: "K-TERM",
  },
  {
    id: "M22",
    label: "清明是农历节日",
    correction: "清明是节气（太阳黄经 15°），公历 4 月 4–6 日；它同时是法定节假日，但不是按农历定的。",
    knowledgeCardId: "K-QINGMING",
  },
  {
    id: "M23",
    label: "冬至就是一年中最冷的一天（常见理由是太阳离得远或黑夜最长）",
    correction: "冬至白昼最短、太阳高度最低，但地面热量收支有滞后，最冷通常在其后约一个月（三九）。",
    knowledgeCardId: "K-WINTER",
  },
  {
    id: "M24",
    label: "相邻节气间隔总是 15 天",
    correction: "定气之后间隔不等，约 14.7–15.7 天，因为地球公转速度随日地距离变化。",
    knowledgeCardId: "K-TERM-GAP",
  },
  {
    id: "M26",
    label: "节气只是农事经验，没有天文依据",
    correction: "节气先由圭表测影与太阳黄经确定天文刻度，农事只是应用；2016 年列入人类非物质文化遗产。",
    knowledgeCardId: "K-TERM",
  },
  {
    id: "M27",
    label: "节气随月相变化",
    correction: "节气只看太阳，月相只看日地月几何关系，两套周期互不隶属。",
    knowledgeCardId: "K-TERM",
  },
  {
    id: "M28",
    label: "清明固定是公历 4 月 5 日",
    correction: "清明落在公历 4 月 4–6 日之间，具体日期由太阳到达黄经 15° 的时刻决定。",
    knowledgeCardId: "K-QINGMING",
  },
  {
    id: "M29",
    label: "最冷的日子在冬至之前",
    correction: "冬至是太阳辐射最弱的转折点，最冷通常滞后到三九前后。",
    knowledgeCardId: "K-WINTER",
  },
  {
    id: "M30",
    label: "太阳最低的当天就该最冷（热量即时响应）",
    correction: "气温取决于地面热量的累积与散失，收支平衡滞后于太阳辐射的极值。",
    knowledgeCardId: "K-WINTER",
  },

  // —— D3 月相 ——
  {
    id: "M31",
    label: "十五的月亮一定最圆",
    correction: "望可能落在十五、十六或十七；统计上十六居多，具体要看朔望时刻落在哪一天。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M32",
    label: "中秋的月亮一定是全年最圆的",
    correction: "中秋固定八月十五，而望的时刻未必在当天，也不一定是全年最接近望的一天。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M33",
    label: "上弦月整夜可见",
    correction: "上弦月在黄昏时位于西南方，前半夜可见，午夜前后落下。",
    knowledgeCardId: "K-MOON-WHEN",
  },
  {
    id: "M34",
    label: "月相是地球影子造成的",
    correction: "月相是日地月相对位置变化造成的；地球影子落在月球上造成的是月食，不是月相。",
    knowledgeCardId: "K-MOON-SHAPE",
  },
  {
    id: "M35",
    label: "「既望」就是十五",
    correction: "望日为十五（或十六、十七），既望是望日之后一天，通常指十六。",
    knowledgeCardId: "K-JIWANG",
  },

  // —— D4 时辰 ——
  {
    id: "M41",
    label: "子时是 0 点到 2 点",
    correction: "子时是 23:00–01:00，跨日；命理里还有早子/晚子的换日口径。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M42",
    label: "三更是凌晨三点",
    correction: "三更是 23:00–01:00（子时）；五更才是 03:00–05:00。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M45",
    label: "一个时辰等于一小时",
    correction: "十二时辰把一天分成 12 段，一个时辰等于 2 小时。",
    knowledgeCardId: "K-SHICHEN",
  },

  // —— D5 观象 ——
  {
    id: "M51",
    label: "斗柄指季节是迷信说法",
    correction: "黄昏观测北斗斗柄指向：东春、南夏、西秋、北冬，是古人可重复验证的天象规律。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M52",
    label: "圭表只能测一天中的时刻",
    correction: "圭表测正午影长：影最长的一天为冬至、最短为夏至，这是节气的观测起源。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M55",
    label: "「一寸光阴」只是文学比喻",
    correction: "「光阴」本义是日晷/圭表上日影的移动，影长就是时间刻度。",
    knowledgeCardId: "K-GNOMON",
  },

  // —— 题库扩充时新增的干扰项（同样要求来自真实混淆） ——
  {
    id: "M62",
    label: "月亮离地球近所以最圆（把距离当成圆缺的原因）",
    correction: "望是日地月黄经差 180°，与地月距离无关；近地点只影响视直径大小。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M63",
    label: "望总是落在十七",
    correction: "望可以落在十五、十六或十七，取决于朔望时刻在一天中的位置。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M64",
    label: "冬至的满月最圆",
    correction: "满月的圆缺只与相位有关，与季节无关。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M65",
    label: "上弦月只在后半夜出现",
    correction: "上弦月黄昏升起、前半夜可见、午夜落下；后半夜可见的是下弦月。",
    knowledgeCardId: "K-MOON-WHEN",
  },
  {
    id: "M66",
    label: "上弦月只在正午可见",
    correction: "上弦月的可见时段是黄昏到前半夜，正午并不适合观测。",
    knowledgeCardId: "K-MOON-WHEN",
  },
  {
    id: "M67",
    label: "月球自己发光，亮度周期性变化",
    correction: "月球不发光，我们看到的是它被太阳照亮的部分。",
    knowledgeCardId: "K-MOON-SHAPE",
  },
  {
    id: "M68",
    label: "月相是云层遮挡造成的",
    correction: "月相是几何关系造成的，与天气无关；阴天只是看不到，不是月相改变。",
    knowledgeCardId: "K-MOON-SHAPE",
  },
  {
    id: "M69",
    label: "既望是初一",
    correction: "既望是望日次日（通常十六），初一是朔。",
    knowledgeCardId: "K-JIWANG",
  },
  {
    id: "M70",
    label: "既望是月末",
    correction: "月末称晦，既望在月中。",
    knowledgeCardId: "K-JIWANG",
  },
  {
    id: "M71",
    label: "子时是 01:00–03:00",
    correction: "子时是 23:00–01:00；01:00–03:00 是丑时。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M72",
    label: "子时是 22:00–24:00",
    correction: "子时从 23:00 开始，到次日 01:00 结束。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M73",
    label: "三更是 21:00–23:00",
    correction: "21:00–23:00 是二更，三更是 23:00–01:00。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M74",
    label: "三更是 01:00–03:00",
    correction: "01:00–03:00 是四更，三更是 23:00–01:00。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M75",
    label: "一个时辰等于半小时",
    correction: "一个时辰是 2 小时，一刻才是 15 分钟。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M76",
    label: "一个时辰等于 4 小时",
    correction: "一天 12 个时辰，一个时辰正好 2 小时。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M77",
    label: "北斗整体向东移动，所以叫斗柄东指",
    correction: "斗柄指向随季节旋转：东春、南夏、西秋、北冬，指的是柄的朝向，不是整星的平移。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M78",
    label: "春天北斗七星沉到地平线以下",
    correction: "春天黄昏斗柄指向东方，北斗整体仍在地平线以上，只是方位随季节变化。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M79",
    label: "圭表只能测节气，不能测时刻",
    correction: "圭表既能测正午影长定节气，也能通过日影方位与长度读出一天中的时刻。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M80",
    label: "圭表是用来测月亮位置的",
    correction: "圭表测的是太阳影子；测月需要望筒、浑仪等其它仪器。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M81",
    label: "「光阴」指月光强弱",
    correction: "「光阴」来自日影，与月光无关。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M82",
    label: "「光阴」指蜡烛燃烧的长度",
    correction: "古人用日晷/圭表的日影计时，「光阴」即日影的移动。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M83",
    label: "春分太阳直射北回归线",
    correction: "春分太阳直射赤道；夏至直射北回归线。",
    knowledgeCardId: "K-EQUINOX",
  },
  {
    id: "M84",
    label: "春分太阳直射南回归线",
    correction: "春分太阳直射赤道；冬至直射南回归线。",
    knowledgeCardId: "K-EQUINOX",
  },
  {
    id: "M85",
    label: "春分太阳直射北极点",
    correction: "春分太阳直射赤道，全球昼夜等长。",
    knowledgeCardId: "K-EQUINOX",
  },
];

const MISCONCEPTION_BY_ID = new Map(MISCONCEPTIONS.map((item) => [item.id, item]));

export function getMisconception(id: string): Misconception | undefined {
  return MISCONCEPTION_BY_ID.get(id);
}
