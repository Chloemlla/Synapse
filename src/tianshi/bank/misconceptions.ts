/**
 * 误概念目录：题库的骨架。
 *
 * 每条都必须满足三件事，否则不许进目录：
 * 1. 是**真实存在**的混淆（学生/成人访谈里能听到，或文献里有记载），不是编出来的错答案；
 * 2. 有一个明确的「正确认识」，能写进知识卡；
 * 3. 至少被一个题面探测到（零探测的条目会被 `auditQuestionBank()` 直接判失败）。
 *
 * 关于「确认」：报告只在**两个不同题面**都命中同一条误概念时才判「确认」，
 * 只命中一次记「疑似」。因此题库里被重复探测的核心条目诊断力更强，
 * 单题面条目只可能停在「疑似」——这是刻意的保守口径，不是缺陷。
 *
 * ID 规则：M1x 历法、M2x 节气、M3x 月相、M4x 时辰、M5x 观象，M6x 以上为跨域或扩充条目。
 */
import type { Misconception } from "./types";

export const MISCONCEPTIONS: Misconception[] = [
  // —— D1 历法之基 ——
  {
    id: "M11",
    label: "农历就是阴历（纯按月相排）",
    correction: "农历是阴阳合历：月按朔望，年按回归年，用闰月协调两者。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M12",
    label: "农历一年固定 12 个月",
    correction: "平年 12 个月（354/355 天），闰年 13 个月（383/384 天）。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M13",
    label: "闰月按固定周期加（三年一闰 / 十九年七闰必然）",
    correction: "闰月由「无中气之月」逐年判定；十九年七闰只是长期近似。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M14",
    label: "农历年长固定，跟公历走",
    correction: "农历年长不固定，春节公历日期在 1 月 21 日至 2 月 20 日间浮动。",
    knowledgeCardId: "K-SPRING",
  },
  {
    id: "M15",
    label: "闰年要多加两个月",
    correction: "农历闰年只加一个闰月，共 13 个月。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M16",
    label: "闰月可以随意指定，没有规则",
    correction: "闰月判定是确定性的：两个十一月之间有 13 个月时，第一个无中气的月即为闰月。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M17",
    label: "农历其实是阳历，按太阳排月",
    correction: "农历的月份按朔望排，是阴阳合历；公历才是纯阳历。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M18",
    label: "农历一年固定 360 天（12 个三十天）",
    correction: "农历月 29 或 30 天，平年 354/355 天，闰年 383/384 天。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M87",
    label: "农历每个月都是 30 天",
    correction: "农历月按朔望取整，只能是 29 天（小月）或 30 天（大月）。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M88",
    label: "闰月按当年月序编号（闰二月之后就是闰三月）",
    correction: "闰月沿用上一个月的名字，一年最多一个闰月。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M89",
    label: "闰月取下一个月的名字",
    correction: "闰月沿用被重复的那个月名，例如二月之后的无中气月叫闰二月。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M90",
    label: "农历月固定 28 天",
    correction: "农历月按朔望是 29 或 30 天，不是 28 天。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M91",
    label: "农历月长等于中气间隔（约 30.4 天）",
    correction: "中气间隔约 30.4 天，朔望月平均 29.53 天，两者是不同周期。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M92",
    label: "春节固定在立春那一天",
    correction: "春节是正月初一，由朔与闰月决定；立春是节气，两者通常接近但不相同。",
    knowledgeCardId: "K-SPRING",
  },
  {
    id: "M93",
    label: "初一是按「月亮看上去最暗的那一晚」定的",
    correction: "初一是「含朔时刻的北京日期」，朔可能发生在白天，初一傍晚或可见极细月牙。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M94",
    label: "每 19 年一定多出 7 个月",
    correction: "十九年七闰是长期近似，具体闰哪一年仍按无中气规则逐年判定。",
    knowledgeCardId: "K-LEAP",
  },
  {
    id: "M95",
    label: "春节可能落到公历 3 月或更晚",
    correction: "春节公历日期范围是 1 月 21 日至 2 月 20 日。",
    knowledgeCardId: "K-SPRING",
  },

  // —— D2 二十四节气 ——
  {
    id: "M19",
    label: "节气年年乱变，没有规律",
    correction: "节气由太阳黄经确定，规律可计算；间隔在 14.7–15.7 天之间变化。",
    knowledgeCardId: "K-TERM-GAP",
  },
  {
    id: "M21",
    label: "二十四节气按农历月份划分，每月两个",
    correction: "节气按太阳黄经每 15° 划分，是阳历成分，与农历月份无固定对应。",
    knowledgeCardId: "K-TERM",
  },
  {
    id: "M22",
    label: "清明是农历节日",
    correction: "清明是节气（太阳黄经 15°），公历 4 月 4–6 日，不是按农历定的。",
    knowledgeCardId: "K-QINGMING",
  },
  {
    id: "M23",
    label: "冬至是一年中最冷的一天",
    correction: "冬至太阳最低、白昼最短，但热量收支滞后，最冷通常在其后约一个月。",
    knowledgeCardId: "K-WINTER",
  },
  {
    id: "M24",
    label: "相邻节气间隔总是 15 天",
    correction: "定气后间隔约 14.7–15.7 天，随地球公转速度变化。",
    knowledgeCardId: "K-TERM-GAP",
  },
  {
    id: "M26",
    label: "节气只是农事经验，没有天文依据",
    correction: "节气先由圭表测影与太阳黄经确定天文刻度，农事只是应用。",
    knowledgeCardId: "K-TERM",
  },
  {
    id: "M27",
    label: "节气随月相变化",
    correction: "节气只看太阳黄经，与月相无关。",
    knowledgeCardId: "K-TERM",
  },
  {
    id: "M28",
    label: "清明固定是公历 4 月 5 日",
    correction: "清明落在公历 4 月 4–6 日之间，由太阳到达黄经 15° 的时刻决定。",
    knowledgeCardId: "K-QINGMING",
  },
  {
    id: "M29",
    label: "一年中最冷的时候在冬至之前",
    correction: "最冷通常出现在冬至之后约一个月（三九）。",
    knowledgeCardId: "K-WINTER",
  },
  {
    id: "M30",
    label: "气温对太阳辐射即时响应",
    correction: "地面热量有惯性，气温极值滞后于太阳辐射极值约一个月。",
    knowledgeCardId: "K-WINTER",
  },
  {
    id: "M83",
    label: "把二分二至的太阳直射点安错位置",
    correction: "春分秋分直射赤道，夏至直射北回归线，冬至直射南回归线。",
    knowledgeCardId: "K-EQUINOX",
  },
  {
    id: "M85",
    label: "分至日太阳直射北极点",
    correction: "太阳直射点在南北回归线之间，二分日直射赤道，不会到极点。",
    knowledgeCardId: "K-EQUINOX",
  },
  {
    id: "M97",
    label: "节气按月相确定",
    correction: "节气按太阳黄经确定，与月相无关。",
    knowledgeCardId: "K-TERM",
  },
  {
    id: "M98",
    label: "夏至太阳直射赤道",
    correction: "夏至直射北回归线；直射赤道的是春分与秋分。",
    knowledgeCardId: "K-EQUINOX",
  },
  {
    id: "M99",
    label: "夏至太阳直射南回归线",
    correction: "夏至直射北回归线，冬至才直射南回归线。",
    knowledgeCardId: "K-EQUINOX",
  },
  {
    id: "M100",
    label: "节气每年严格落在公历同一天",
    correction: "节气日期在前后一两天内摆动，例如清明在 4 月 4–6 日之间。",
    knowledgeCardId: "K-TERM",
  },

  // —— D3 月相与潮汐 ——
  {
    id: "M31",
    label: "十五的月亮一定最圆",
    correction: "望可能落在十五、十六或十七，统计上十六居多。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M32",
    label: "中秋的月亮一定是全年最圆的",
    correction: "中秋固定八月十五，望的时刻未必在当天。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M33",
    label: "上弦月整夜可见",
    correction: "上弦月黄昏在西南方，前半夜可见，午夜前后落下。",
    knowledgeCardId: "K-MOON-WHEN",
  },
  {
    id: "M34",
    label: "月相是地球影子造成的",
    correction: "月相由日地月相对位置决定；地球影子造成的是月食。",
    knowledgeCardId: "K-MOON-SHAPE",
  },
  {
    id: "M35",
    label: "「既望」就是十五",
    correction: "既望是望日次日，通常十六。",
    knowledgeCardId: "K-JIWANG",
  },
  {
    id: "M62",
    label: "月亮离地球越近就越圆",
    correction: "圆缺只看相位；地月距离只影响视直径大小。",
    knowledgeCardId: "K-MOON-FULL",
  },
  {
    id: "M63",
    label: "望总是落在十七",
    correction: "望落在十五、十六或十七，取决于朔发生在一天中的哪一刻。",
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
    label: "上弦月只在后半夜可见",
    correction: "上弦月黄昏升起、前半夜可见；后半夜可见的是下弦月。",
    knowledgeCardId: "K-MOON-WHEN",
  },
  {
    id: "M66",
    label: "上弦月只在正午可见",
    correction: "上弦月的可见时段是黄昏到前半夜。",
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
    correction: "月相是几何关系造成的，与天气无关。",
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
    id: "M101",
    label: "一个朔望月固定 30 天",
    correction: "朔望月平均 29.53 天，农历月取整为 29 或 30 天。",
    knowledgeCardId: "K-LUNAR",
  },
  {
    id: "M102",
    label: "农历初一整夜完全看不到月亮",
    correction: "朔可能发生在白天，初一的傍晚西方低空可见极细月牙。",
    knowledgeCardId: "K-MOON-SHAPE",
  },
  {
    id: "M110",
    label: "下弦月黄昏升起、前半夜可见",
    correction: "下弦月午夜升起、黎明在东南方；黄昏升起的是上弦月。",
    knowledgeCardId: "K-MOON-WHEN",
  },

  // —— D4 时辰与纪年 ——
  {
    id: "M41",
    label: "子时是 00:00–02:00",
    correction: "子时是 23:00–次日 01:00。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M42",
    label: "三更是凌晨三点",
    correction: "三更是 23:00–01:00；03:00 属于五更时段。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M45",
    label: "一个时辰等于一小时",
    correction: "一个时辰等于 2 小时。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M71",
    label: "子时是 01:00–03:00",
    correction: "01:00–03:00 是丑时，子时是 23:00–01:00。",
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
    correction: "01:00–03:00 是四更。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M75",
    label: "一个时辰等于半小时",
    correction: "一个时辰等于 2 小时，一刻才是 15 分钟。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M76",
    label: "一个时辰等于 4 小时",
    correction: "一天 12 个时辰，一个时辰正好 2 小时。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M103",
    label: "一刻钟是 30 分钟",
    correction: "一刻约 15 分钟；30 分钟是两刻。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M104",
    label: "子时从 24:00（午夜零点）开始",
    correction: "子时从 23:00 开始。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M105",
    label: "一更与二更的时段搞反（以为 19–21 是二更）",
    correction: "一更 19–21，二更 21–23。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M106",
    label: "五更是 01:00–03:00",
    correction: "五更是 03:00–05:00；01:00–03:00 是四更。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M111",
    label: "一刻钟是一分钟",
    correction: "一刻约 15 分钟。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M112",
    label: "午时是 10:00–12:00",
    correction: "午时是 11:00–13:00，以正午为中心。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M113",
    label: "午时是 12:00–14:00",
    correction: "午时是 11:00–13:00；12–14 只有后一半属于午时。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M114",
    label: "一夜只分三更",
    correction: "一夜分五更。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M115",
    label: "一夜分六更",
    correction: "一夜分五更，每更约两小时。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M116",
    label: "一夜按十二时辰分更",
    correction: "更鼓只有五更，覆盖 19:00–05:00。",
    knowledgeCardId: "K-WATCH",
  },
  {
    id: "M117",
    label: "一个时辰分四刻",
    correction: "一个时辰分八刻，每刻 15 分钟。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M118",
    label: "一个时辰分十刻",
    correction: "一个时辰分八刻。十刻是把百刻制混淆进来。",
    knowledgeCardId: "K-SHICHEN",
  },
  {
    id: "M119",
    label: "一个时辰分六刻",
    correction: "一个时辰分八刻。",
    knowledgeCardId: "K-SHICHEN",
  },

  // —— D5 观象与生活 ——
  {
    id: "M51",
    label: "斗柄指季节是迷信说法",
    correction: "斗柄朝向随季节变化是可直接观测的天象规律。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M52",
    label: "圭表只能测一天中的时刻",
    correction: "圭表也能测正午影长定节气。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M55",
    label: "「一寸光阴」只是文学比喻",
    correction: "「光阴」本义是日影的移动，有实物计量依据。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M77",
    label: "北斗整体向东平移，所以叫「斗柄东指」",
    correction: "斗柄绕北天极旋转，指的是柄的朝向，不是整星平移。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M78",
    label: "春天北斗七星沉到地平线以下",
    correction: "春天黄昏斗柄指向东方，北斗仍在地平线以上。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M79",
    label: "圭表只能测节气，不能测时刻",
    correction: "圭表既能定节气，也能通过影长与方位读出时刻。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M80",
    label: "圭表是用来测月亮位置的",
    correction: "圭表测的是太阳的影子。",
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
    id: "M107",
    label: "斗柄北指对应春季",
    correction: "斗柄北指对应冬季；东春、南夏、西秋、北冬。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M108",
    label: "夏至正午影子最长",
    correction: "冬至影最长、夏至影最短。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M109",
    label: "日晷影子一天之内不变",
    correction: "影子正午最短、早晚最长，方向也随时间转动。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M124",
    label: "北斗绕太阳旋转",
    correction: "北斗绕北天极（北极星附近）旋转。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M125",
    label: "北斗绕月亮旋转",
    correction: "北斗绕北天极旋转，与月亮无关。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M126",
    label: "北斗绕地球中心的方向旋转",
    correction: "周日视运动是天球绕北天极的转动，不是绕地心。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M134",
    label: "斗柄北指对应夏季",
    correction: "斗柄北指对应冬季，南指才对应夏季。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M135",
    label: "斗柄北指对应秋季",
    correction: "斗柄西指对应秋季，北指对应冬季。",
    knowledgeCardId: "K-DIPPER",
  },
  {
    id: "M136",
    label: "日晷影子只有方向变、长度不变",
    correction: "长度也随太阳高度变化，正午最短。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M137",
    label: "日晷影子只有长度变、方向不变",
    correction: "方向也随时间由西向东转动。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M141",
    label: "节气最早由雨量观测确定",
    correction: "最早由圭表测正午影长确定，雨量属农事应用。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M142",
    label: "节气最早由风向观测确定",
    correction: "最早由日影观测确定，风向不在节气定义里。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M143",
    label: "节气最早由露水观测确定",
    correction: "露水是物候现象，节气的天文定义来自太阳黄经。",
    knowledgeCardId: "K-GNOMON",
  },
  {
    id: "M144",
    label: "秋分正午影子最长",
    correction: "冬至影最长，秋分影长居中。",
    knowledgeCardId: "K-GNOMON",
  },
];

const MISCONCEPTION_BY_ID = new Map(MISCONCEPTIONS.map((item) => [item.id, item]));

export function getMisconception(id: string): Misconception | undefined {
  return MISCONCEPTION_BY_ID.get(id);
}
