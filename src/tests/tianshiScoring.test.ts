/**
 * 诊断层：题库自检 + 误概念判定纪律。
 */
import { auditQuestionBank, diagnose } from "../tianshi/diagnosis/scoring";
import { publicItemFor } from "../tianshi/diagnosis/adaptive";
import { TIANSHI_ITEMS } from "../tianshi/bank/items";

describe("天时题库", () => {
  it("题库自检无告警", () => {
    expect(auditQuestionBank()).toEqual([]);
  });

  it("下发题面不含答案、误概念与解析", () => {
    for (const source of TIANSHI_ITEMS) {
      const item = publicItemFor(source, "test-seed");
      expect(Object.keys(item).sort()).toEqual(["difficulty", "domain", "id", "options", "stem"]);
      for (const option of item.options) {
        expect(Object.keys(option).sort()).toEqual(["id", "text"]);
      }
      expect(JSON.stringify(item)).not.toContain("misconception");
      expect(JSON.stringify(item)).not.toContain("explain");
    }
  });
});

describe("天时诊断", () => {
  it("未作答不算错，也不产生误概念命中", () => {
    const report = diagnose([]);
    expect(report.answered).toBe(0);
    expect(report.correct).toBe(0);
    expect(report.misconceptions).toEqual([]);
    expect(report.accuracy).toBe(0);
  });

  it("同一误概念被两个题面命中才判「确认」", () => {
    // D1-M11-01 选 C、D1-M14-01 选 C 都指向 M12（农历固定 12 个月 / 354 天）
    const report = diagnose([
      { itemId: "D1-M11-01", optionId: "C" },
      { itemId: "D1-M14-01", optionId: "C" },
    ]);
    const finding = report.misconceptions.find((item) => item.id === "M12");
    expect(finding).toBeDefined();
    expect(finding?.status).toBe("confirmed");
    expect(finding?.itemIds).toEqual(["D1-M11-01", "D1-M14-01"]);
  });

  it("只命中一次记为「疑似」，并给出补救卡优先级", () => {
    const report = diagnose([{ itemId: "D3-M34-01", optionId: "A" }]);
    const finding = report.misconceptions.find((item) => item.id === "M34");
    expect(finding?.status).toBe("suspected");
    expect(report.remedyCardIds[0]).toBe("K-MOON-SHAPE");
  });

  it("全对时正确率为 1 且没有误概念", () => {
    const answers = TIANSHI_ITEMS.map((item) => ({ itemId: item.id, optionId: item.answerOptionId }));
    const report = diagnose(answers);
    expect(report.correct).toBe(TIANSHI_ITEMS.length);
    expect(report.accuracy).toBe(1);
    expect(report.misconceptions).toEqual([]);
  });

  it("忽略越界与未知 itemId", () => {
    const report = diagnose([
      { itemId: "not-exist", optionId: "A" },
      { itemId: "D1-M11-01", optionId: "not-an-option" },
    ]);
    expect(report.answered).toBe(0);
    expect(report.misconceptions).toEqual([]);
  });
});
