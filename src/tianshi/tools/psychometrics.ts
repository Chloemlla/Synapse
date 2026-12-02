/**
 * 心理测量学指标：把「这批题好不好」变成可算的数字。
 *
 * 论文里要交的不是「题目出得不错」，而是难度 P、区分度 D、信度 KR-20 三个数。
 * 这些指标必须由**真实作答矩阵**算出来（行 = 被试，列 = 题目，1/0），
 * 因此这里只提供纯函数，数据由实验阶段导出。
 *
 * 口径（写进论文时必须一致）：
 * - 未作答按**错**计（`null → 0`），这是量表分析里最保守的处理；
 * - 难度 P = 该题正确人数 / 总人数（0.3–0.8 为有区分力的区间）；
 * - 区分度 D = 高分组（前 27%）正确率 − 低分组（后 27%）正确率（≥0.2 可用）；
 * - 信度 KR-20：只适用于 0/1 计分，等价于内部一致性。
 */

export interface ItemStatistic {
  itemId: string;
  /** 难度 P（正确率）。 */
  difficulty: number;
  /** 区分度 D；样本不足 10 人时不计算，返回 null。 */
  discrimination: number | null;
}

export interface PsychometricReport {
  sampleSize: number;
  itemCount: number;
  items: ItemStatistic[];
  kr20: number | null;
  /** 难度落在 0.3–0.8 的题目占比。 */
  acceptableDifficultyRatio: number;
  /** 区分度 ≥ 0.2 的题目占比（仅统计已计算 D 的题）。 */
  acceptableDiscriminationRatio: number;
  meanScore: number;
  scoreStdDev: number;
}

function toBinary(value: number | null | undefined): number {
  return value === 1 ? 1 : 0;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

/** 样本方差（无偏，分母 n-1）。 */
function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  return values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
}

function round(value: number, digits = 3): number {
  return Number(value.toFixed(digits));
}

/**
 * 计算整份量表的指标。
 * `matrix[i][j]`：第 i 位被试在第 j 题上的得分（1 对 / 0 错 / null 未作答）。
 */
export function computePsychometrics(
  itemIds: string[],
  matrix: Array<Array<number | null>>,
): PsychometricReport {
  const rows = matrix.map((row) => row.map(toBinary));
  const columnCount = rows.length ? Math.max(...rows.map((row) => row.length)) : 0;

  const items: ItemStatistic[] = Array.from({ length: columnCount }, (_, column) => {
    const correct = rows.filter((row) => row[column] === 1).length;
    return {
      itemId: itemIds[column] || `item-${column}`,
      difficulty: rows.length ? round(correct / rows.length) : 0,
      discrimination: null,
    };
  });

  const totals = rows.map((row) => row.reduce((sum, value) => sum + value, 0));

  // 区分度：按总分降序取前后 27%。
  if (rows.length >= 10 && columnCount > 0) {
    const groupSize = Math.max(1, Math.round(rows.length * 0.27));
    const ordered = rows
      .map((row, index) => ({ row, total: totals[index] }))
      .sort((left, right) => right.total - left.total);
    const high = ordered.slice(0, groupSize).map((entry) => entry.row);
    const low = ordered.slice(-groupSize).map((entry) => entry.row);

    items.forEach((item, column) => {
      const highRate = high.filter((row) => row[column] === 1).length / high.length;
      const lowRate = low.filter((row) => row[column] === 1).length / low.length;
      item.discrimination = round(highRate - lowRate);
    });
  }

  // KR-20 = (k/(k-1)) · (1 − Σp_i q_i / σ²)
  let kr20: number | null = null;
  const totalVariance = variance(totals);
  if (columnCount >= 2 && totalVariance > 0) {
    const pq = items.reduce((sum, item) => sum + item.difficulty * (1 - item.difficulty), 0);
    kr20 = round((columnCount / (columnCount - 1)) * (1 - pq / totalVariance));
  }

  const acceptableDifficulty = items.filter(
    (item) => item.difficulty >= 0.3 && item.difficulty <= 0.8,
  ).length;
  const rated = items.filter((item) => item.discrimination !== null);
  const acceptableDiscrimination = rated.filter((item) => (item.discrimination as number) >= 0.2).length;

  return {
    sampleSize: rows.length,
    itemCount: columnCount,
    items,
    kr20,
    acceptableDifficultyRatio: items.length ? round(acceptableDifficulty / items.length) : 0,
    acceptableDiscriminationRatio: rated.length ? round(acceptableDiscrimination / rated.length) : 0,
    meanScore: round(mean(totals), 2),
    scoreStdDev: round(Math.sqrt(variance(totals)), 2),
  };
}
