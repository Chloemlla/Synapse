import { describe, expect, it } from "@jest/globals";
import { GeoGebraDomainError } from "../geogebra/errors";
import { validateGeoGebraCommands, validateGeoGebraProjectCode } from "../geogebra/scriptValidation";

describe("GeoGebra public script validation", () => {
  it("accepts bounded GeoGebra commands and trims surrounding whitespace", () => {
    expect(validateGeoGebraCommands([" A = (0, 0) ", "line = Segment(A, B)"])).toEqual([
      "A = (0, 0)",
      "line = Segment(A, B)",
    ]);
  });

  it("accepts derivative primes and prime point labels", () => {
    expect(validateGeoGebraCommands(["f(x) = x^2", "k = f'(1.5)", "A' = (1, 2)"])).toEqual([
      "f(x) = x^2",
      "k = f'(1.5)",
      "A' = (1, 2)",
    ]);
    expect(validateGeoGebraCommands(['Text("ok (1)")'])).toEqual(['Text("ok (1)")']);
  });

  it("rejects malformed commands and script-like input with GeoGebraDomainError", () => {
    expect(() => validateGeoGebraCommands(["A = (0, 0"])).toThrow(GeoGebraDomainError);
    expect(() => validateGeoGebraCommands(["A = (0, 0"])).toThrow("无法处理");
    expect(() => validateGeoGebraCommands(['Text("unclosed)'])).toThrow(GeoGebraDomainError);
    expect(() => validateGeoGebraCommands(["<script>alert(1)</script>"])).toThrow("无法处理");
    expect(() => validateGeoGebraCommands(["eval(1)"])).toThrow("无法处理");
    try {
      validateGeoGebraCommands(["A = (0, 0"]);
      throw new Error("expected validation error");
    } catch (error) {
      expect(error).toBeInstanceOf(GeoGebraDomainError);
      expect(error).toMatchObject({ status: 400, code: "GEOGEBRA_SCRIPT_INVALID" });
    }
  });

  it("rejects empty, oversized commands and invalid project code with 400 domain error", () => {
    expect(() => validateGeoGebraCommands([])).toThrow("格式无效");
    expect(() => validateGeoGebraCommands(Array.from({ length: 5_001 }, () => "A = (0, 0)"))).toThrow("格式无效");
    try {
      validateGeoGebraProjectCode(123);
      throw new Error("expected validation error");
    } catch (error) {
      expect(error).toBeInstanceOf(GeoGebraDomainError);
      expect(error).toMatchObject({ status: 400, code: "GEOGEBRA_SCRIPT_INVALID" });
      expect((error as Error).message).toContain("脚本内容无效");
    }
  });
});
