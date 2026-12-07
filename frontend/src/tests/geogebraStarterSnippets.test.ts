import { describe, expect, it } from "vitest";
import { CANVAS_MODES, DEFAULT_CODE, STARTER_SNIPPETS } from "../components/geogebra/starterSnippets";
import { prepareGeoGebraScript, type GeoGebraMode } from "../components/geogebra/script";

/**
 * 内置示例必须「点开就能跑」。这份用例钉住的是 2026-12-08 实际踩到的坑：
 *
 * 「函数与切线」原本在函数图形模式里写 `tangent = Tangent(A, f)`，而 GeoGebra 的图形
 * 计算器（deployggb appName:"graphing"）没有 Tangent 命令 —— evalCommand 返回 false，
 * 画布上只是少一条线，没有任何报错浮到界面上。同样的四行在 classic / geometry 下全部成功，
 * 说明是模式而不是语法问题。
 *
 * 所以这里不检查「语法看起来对不对」，而是把已知的模式限制写成断言：函数图形里的命令
 * 必须是图形计算器支持的。新增示例或改示例时，先在对应模式里实测一遍再往这里加。
 */
const MODES: GeoGebraMode[] = CANVAS_MODES.map((mode) => mode.id);

/** 图形计算器（appName:"graphing"）不提供的命令；实测返回 false。 */
const GRAPHING_UNSUPPORTED = ["Tangent"];

describe("GeoGebra 内置示例", () => {
  it("每份示例都能通过脚本预检，且模式是真实存在的画布类型", () => {
    expect(STARTER_SNIPPETS.length).toBeGreaterThan(0);
    for (const snippet of STARTER_SNIPPETS) {
      expect(MODES).toContain(snippet.mode);
      const prepared = prepareGeoGebraScript(snippet.code);
      expect(prepared.errors).toEqual([]);
      expect(prepared.commands.length).toBeGreaterThan(0);
    }
  });

  it("函数图形模式下的示例不使用图形计算器不支持的命令", () => {
    for (const snippet of STARTER_SNIPPETS.filter((item) => item.mode === "graphing")) {
      for (const command of GRAPHING_UNSUPPORTED) {
        expect(snippet.code).not.toMatch(new RegExp(`\\b${command}\\s*\\(`));
      }
    }
  });

  it("「函数与切线」用斜率表达式画出切线", () => {
    const snippet = STARTER_SNIPPETS.find((item) => item.title === "函数与切线");
    expect(snippet?.mode).toBe("graphing");
    expect(snippet?.code).toContain("tangent = Line(A, A + (1, f'(1.5)))");
  });

  it("默认脚本是第一个示例", () => {
    expect(DEFAULT_CODE).toBe(STARTER_SNIPPETS[0].code);
  });
});
