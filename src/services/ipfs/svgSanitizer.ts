import logger from "../../utils/logger";
import { createUrlSafeRandomId } from "../../utils/randomId";
import { sanitizeSvgContent, validateSvgContent } from "../../utils/svgSecurity";

/**
 * 优化SVG文件内容
 * @param content SVG文件内容
 * @returns 优化后的SVG内容
 */
export async function optimizeSVGContent(content: string): Promise<string> {
  try {
    content = performAdditionalSanitization(content);
    content = await safeRemoveEventHandlers(content);
    content = await safeRemoveDangerousProtocols(content);
    content = await safeRemoveDangerousTags(content);
    content = await safeRemoveExternalReferences(content);
    content = await sanitizeSVGWithDOMPurify(content);
    logger.info("[IPFS] SVG????????");
    return content;
  } catch (error) {
    logger.warn("[IPFS] SVG???????????????:", error instanceof Error ? error.message : String(error));
    return content;
  }
}

// SVG DOMPurify + JSDOM sanitization wrapper
export async function sanitizeSVGWithDOMPurify(content: string): Promise<string> {
  const sanitized = sanitizeSvgContent(content);
  return sanitized || content;
}

/**
 * 安全移除事件处理器
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export async function safeRemoveEventHandlers(content: string): Promise<string> {
  try {
    const sanitized = sanitizeSvgContent(content);
    return sanitized || content;
  } catch {
    return content;
  }
}

/**
 * 安全移除危险协议
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export async function safeRemoveDangerousProtocols(content: string): Promise<string> {
  try {
    const sanitized = sanitizeSvgContent(content);
    return sanitized || content;
  } catch {
    return content;
  }
}

/**
 * 安全移除危险标签
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export async function safeRemoveDangerousTags(content: string): Promise<string> {
  try {
    const sanitized = sanitizeSvgContent(content);
    return sanitized || content;
  } catch {
    return content;
  }
}

/**
 * 安全移除外部引用
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export async function safeRemoveExternalReferences(content: string): Promise<string> {
  try {
    const sanitized = sanitizeSvgContent(content);
    return sanitized || content;
  } catch {
    return content;
  }
}

export function performAdditionalSanitization(content: string): string {
  // 使用循环确保所有内容都被清理
  content = safeRemoveCDATA(content);
  content = safeRemoveDataAttributes(content);
  content = safeRemoveExternalUrls(content);
  content = safeRemoveEncodedContent(content);
  content = safeRemoveComments(content);

  return content;
}

/**
 * 安全移除CDATA部分
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export function safeRemoveCDATA(content: string): string {
  let previousContent = "";
  while (previousContent !== content) {
    previousContent = content;
    content = content.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  }
  return content;
}

/**
 * 安全移除data属性
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export function safeRemoveDataAttributes(content: string): string {
  let previousContent = "";
  while (previousContent !== content) {
    previousContent = content;
    content = content.replace(/\s*data-[^=]*\s*=\s*["'][^"']*["']/gi, "");
  }
  return content;
}

/**
 * 安全移除外部URL
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export function safeRemoveExternalUrls(content: string): string {
  let previousContent = "";
  while (previousContent !== content) {
    previousContent = content;
    content = content.replace(/url\s*\(\s*["']?https?:\/\//gi, "url(");
    content = content.replace(/href\s*=\s*["']?https?:\/\//gi, "href=");
    content = content.replace(/src\s*=\s*["']?https?:\/\//gi, "src=");
  }
  return content;
}

/**
 * 安全移除编码内容
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export function safeRemoveEncodedContent(content: string): string {
  let previousContent = "";
  while (previousContent !== content) {
    previousContent = content;
    // 移除所有可能的编码绕过
    content = content.replace(/&#x?[0-9a-f]+;/gi, "");
    content = content.replace(/\\x[0-9a-f]{2}/gi, "");
    content = content.replace(/\\u[0-9a-f]{4}/gi, "");
    content = content.replace(/\\u\{[0-9a-f]+\}/gi, "");
    content = content.replace(/&[a-z]+;/gi, "");
  }
  return content;
}

/**
 * 安全移除注释
 * @param content SVG文件内容
 * @returns 清理后的SVG内容
 */
export function safeRemoveComments(content: string): string {
  let previousContent = "";
  while (previousContent !== content) {
    previousContent = content;
    content = content.replace(/\/\*[\s\S]*?\*\//g, "");
    content = content.replace(/\/\/.*$/gm, "");
  }
  return content;
}

/**
 * 验证SVG文件内容
 * @param fileBuffer 文件缓冲区
 */
export async function validateSVGContent(fileBuffer: Buffer): Promise<void> {
  try {
    const content = fileBuffer.toString("utf-8");
    const validation = validateSvgContent(content);
    if (!validation.valid) {
      throw new Error(validation.reason);
    }
    logger.info("[IPFS] SVG内容验证通过");
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error("[IPFS] SVG内容验证失败:", errorMessage);
    throw new Error(`SVG内容验证失败: ${errorMessage}`);
  }
}

export function normalizeFilename(filename: string, mimetype: string): string {
  // 移除文件扩展名
  const nameWithoutExt = filename.replace(/\.[^/.]+$/, "");
  const ext = filename.match(/\.[^/.]+$/)?.[0] || "";

  // 如果是SVG文件，特殊处理中文名称
  if (mimetype.toLowerCase() === "image/svg+xml" || ext.toLowerCase() === ".svg") {
    // 检测是否包含中文字符
    const hasChinese = /[\u4e00-\u9fff]/.test(nameWithoutExt);

    if (hasChinese) {
      // 生成一个基于时间戳和随机数的英文名称
      const timestamp = Date.now();
      const randomId = createUrlSafeRandomId(8);
      return `svg_${timestamp}_${randomId}.svg`;
    }
  }

  // 对于其他文件，清理特殊字符但保留原始名称
  let cleanedName = nameWithoutExt;

  // 如果名称为空或只包含特殊字符，生成一个默认名称
  if (!cleanedName || cleanedName.trim() === "") {
    const timestamp = Date.now();
    const randomId = createUrlSafeRandomId(8);
    cleanedName = `file_${timestamp}_${randomId}`;
  } else {
    // 清理特殊字符但保留中文
    cleanedName = cleanedName
      .replace(/[^\w\u4e00-\u9fff\-_]/g, "_") // 只保留字母、数字、中文、连字符和下划线
      .replace(/_+/g, "_") // 将多个连续下划线替换为单个
      .replace(/^_|_$/g, ""); // 移除开头和结尾的下划线
  }

  return `${cleanedName}${ext}`;
}
