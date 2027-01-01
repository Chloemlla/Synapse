import { GeoGebraDomainError } from "./errors";

export const MAX_GEO_GEBRA_CODE_LENGTH = 50_000;
export const MAX_GEO_GEBRA_COMMANDS = 5_000;

const BRACKET_PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const DANGEROUS_PATTERNS = [/javascript\s*:/i, /<\s*script/i, /\beval\s*\(/i];

function bracketsMatch(value: string): boolean {
  const stack: string[] = [];
  // GeoGebra 用单引号表示导数（如 f'(1.5)）与撇号点名（如 A'），
  // 仅把双引号视为字符串定界符，避免把合法数学脚本误判为不闭合。
  let inString = false;
  let escaped = false;
  for (const character of value) {
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character in BRACKET_PAIRS) stack.push(character);
    else if (Object.values(BRACKET_PAIRS).includes(character)) {
      const open = stack.pop();
      if (!open || BRACKET_PAIRS[open] !== character) return false;
    }
  }
  return stack.length === 0 && !inString;
}

export function validateGeoGebraCommands(input: unknown): string[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_GEO_GEBRA_COMMANDS) {
    throw new GeoGebraDomainError("分享脚本格式无效。", 400, "GEOGEBRA_SCRIPT_INVALID");
  }
  const commands = input.map((command) => {
    if (typeof command !== "string") {
      throw new GeoGebraDomainError("分享脚本格式无效。", 400, "GEOGEBRA_SCRIPT_INVALID");
    }
    const normalized = command.trim();
    if (!normalized || normalized.length > MAX_GEO_GEBRA_CODE_LENGTH) {
      throw new GeoGebraDomainError("分享脚本格式无效。", 400, "GEOGEBRA_SCRIPT_INVALID");
    }
    if (DANGEROUS_PATTERNS.some((pattern) => pattern.test(normalized)) || !bracketsMatch(normalized)) {
      throw new GeoGebraDomainError("分享脚本包含无法处理的内容。", 400, "GEOGEBRA_SCRIPT_INVALID");
    }
    return normalized;
  });
  if (commands.reduce((total, command) => total + command.length + 1, 0) > MAX_GEO_GEBRA_CODE_LENGTH) {
    throw new GeoGebraDomainError("分享脚本超过长度限制。", 400, "GEOGEBRA_SCRIPT_INVALID");
  }
  return commands;
}

export function validateGeoGebraProjectCode(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_GEO_GEBRA_CODE_LENGTH) {
    throw new GeoGebraDomainError("脚本内容无效或超过长度限制。", 400, "GEOGEBRA_SCRIPT_INVALID");
  }
  return value;
}
