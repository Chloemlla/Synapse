import { describe, expect, it } from "vitest";
import {
  analyzeGeoGebraUsage,
  applyAllGeoGebraLineFixes,
  applyGeoGebraLineFix,
} from "../components/geogebra/diagnostics";
import { STARTER_SNIPPETS } from "../components/geogebra/starterSnippets";

describe("GeoGebra usage diagnostics & auto-fix", () => {
  it("所有内置示例均无 error 级用法错误", () => {
    for (const snippet of STARTER_SNIPPETS) {
      const diags = analyzeGeoGebraUsage(snippet.code, snippet.mode);
      const errors = diags.filter((item) => item.severity === "error");
      expect(errors, `示例「${snippet.title}」不应存在 error`).toEqual([]);
    }
  });

  it("识别并修复全角中文标点（不改动双引号字符串内的中文标点）", () => {
    const source = 'A ＝ （1， 2）\nT = Text("你好，世界", A)';
    const diags = analyzeGeoGebraUsage(source, "geometry");
    const target = diags.find((item) => item.rule === "fullwidth-punctuation");
    expect(target?.lineNumber).toBe(1);
    expect(target?.afterLine).toBe("A = (1, 2)");
    expect(applyGeoGebraLineFix(source, 1, target!.afterLine!)).toBe('A = (1, 2)\nT = Text("你好，世界", A)');
  });

  it("识别并修复 let/const/var 与行尾分号", () => {
    const diags = analyzeGeoGebraUsage("const r = 3;", "geometry");
    const target = diags.find((item) => item.rule === "script-syntax-habit");
    expect(target?.afterLine).toBe("r = 3");
  });

  it("识别并修复 ** 乘方与 Text 单引号", () => {
    const source = "f(x) = x**2\nT = Text('抛物线', (0, 0))";
    const result = applyAllGeoGebraLineFixes(source, "graphing");
    expect(result.code).toBe('f(x) = x^2\nT = Text("抛物线", (0, 0))');
    expect(result.appliedCount).toBe(2);
  });

  it("识别指令大小写与拼写错误并一键修正", () => {
    const source = "O = (0, 0)\nc = cirlce(O, 2)";
    const diags = analyzeGeoGebraUsage(source, "geometry");
    const typo = diags.find((item) => item.rule === "command-casing-typo");
    expect(typo?.afterLine).toBe("c = Circle(O, 2)");
  });

  it("同一行存在全角括号与指令小写时可多轮一次全部改正", () => {
    const source = "O = (0, 0)\nc = circle（O， 2）";
    const result = applyAllGeoGebraLineFixes(source, "geometry");
    expect(result.code).toBe("O = (0, 0)\nc = Circle(O, 2)");
    expect(result.appliedCount).toBeGreaterThanOrEqual(2);
  });

  it("补齐未闭合括号或引号", () => {
    const diags = analyzeGeoGebraUsage('A = (1, 2\nT = Text("标题', "geometry");
    expect(diags.find((item) => item.lineNumber === 1 && item.rule === "unclosed-delimiter")?.afterLine).toBe("A = (1, 2)");
    expect(diags.find((item) => item.lineNumber === 2 && item.rule === "unclosed-delimiter")?.afterLine).toBe('T = Text("标题")');
  });

  it("检测画布模式不匹配（graphing 下的 Tangent 与非 3D 下的 Sphere/三元坐标）", () => {
    const graphingDiags = analyzeGeoGebraUsage("f(x) = x^2\nA = (1, 1)\nt = Tangent(A, f)", "graphing");
    expect(graphingDiags.some((item) => item.rule === "mode-mismatch" && item.recommendedMode === "classic")).toBe(true);

    const sphereDiags = analyzeGeoGebraUsage("O = (0, 0, 0)\ns = Sphere(O, 2)", "geometry");
    expect(sphereDiags.some((item) => item.rule === "mode-mismatch" && item.recommendedMode === "3d")).toBe(true);
  });

  it("检测 Rotate 缺少 ° 符号与未定义变量近似拼写推荐", () => {
    const rotDiags = analyzeGeoGebraUsage("A = (0, 0)\nB = Rotate(A, 45, (1, 0))", "geometry");
    expect(rotDiags.find((item) => item.rule === "rotate-missing-degree")?.afterLine).toBe("B = Rotate(A, 45°, (1, 0))");

    const typoDiags = analyzeGeoGebraUsage("Center = (0, 0)\nc = Circle(Centr, 2)", "geometry");
    expect(typoDiags.find((item) => item.rule === "undefined-symbol-typo")?.afterLine).toBe("c = Circle(Center, 2)");
  });

  it("保留常用指令参数不足提示与运行时失败行归因", () => {
    const arityDiags = analyzeGeoGebraUsage("s = Segment(A)", "geometry");
    expect(arityDiags.some((item) => item.rule === "arity-too-few")).toBe(true);

    const rtDiags = analyzeGeoGebraUsage("A = (0, 0)", "geometry", {
      lineNumber: 1,
      command: "A = (0, 0)",
      message: "模拟运行失败",
    });
    expect(rtDiags.some((item) => item.rule === "runtime-failure" && item.lineNumber === 1)).toBe(true);
  });
});
