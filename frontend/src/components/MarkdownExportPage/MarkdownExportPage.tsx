import React, { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  FaCopy,
  FaEye,
  FaFileAlt,
  FaFilePdf,
  FaFileWord,
  FaTrash,
  FaUpload,
} from 'react-icons/fa';
import MarkdownRenderer from '../markdown/MarkdownRenderer';
import { exportToPdf as exportPdfUtil } from './pdfExport';
import {
  studioAccentBlobBlueClassName,
  studioAccentBlobSkyClassName,
  studioEyebrowPillClassName,
  studioHeroCardClassName,
  studioPageClassName,
  studioPageFont,
  studioPillClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
  studioTextareaClassName,
  studioDangerButtonClassName,
} from '../studioTheme';
import { StudioErrorNote, StudioLoadingState, StudioSuccessNote } from '../studioFeedback';
import { cn } from '../../utils/cn';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import FeatureConsentGate from '../policy/FeatureConsentGate';

// 批量面板只在切到「批量转换」时才下载；本页本身已经是懒加载，这里再懒一层是为了
// 单文档模式下完全不加载服务端转换相关的代码。
const DocBatchPanel = React.lazy(() => import('../docTool/DocBatchPanel'));

const MODE_CHOICES: Array<{ value: 'single' | 'batch'; label: string }> = [
  { value: 'single', label: '单文档' },
  { value: 'batch', label: '批量转换' },
];

const DEFAULT_MARKDOWN = `# 示例文档

## 介绍
这里可以编写 Markdown 内容，并实时预览最终效果。

## 支持能力
- GitHub Flavored Markdown
- KaTeX 数学公式
- 代码高亮
- Mermaid 图表

## 代码示例
\`\`\`typescript
function greet(name: string) {
  return \`Hello, \${name}\`;
}
\`\`\`

## 数学公式
行内公式：$E = mc^2$

块级公式：
$$
\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}
$$

## 表格
| 列 1 | 列 2 |
| --- | --- |
| 数据 A | 数据 B |

> 这是一段引用文本。`;

type RunFormatting = {
  bold?: boolean;
  italics?: boolean;
  font?: string;
  size?: number;
  color?: string;
  underline?: {
    color?: string;
    // docx 的 `UnderlineType` 是**值对象**（`export declare const UnderlineType: {...}`），
    // 不是类型，所以写 `import('docx').UnderlineType` 会报 TS2694。这里只声明我们用得到的
    // 字面量子集，与 docx 的 `(typeof UnderlineType)[keyof typeof UnderlineType]` 天然兼容，
    // 同时不产生静态 import（docx 在导出时才动态载入）。
    type?: 'single' | 'double' | 'thick' | 'dotted' | 'dash' | 'wave' | 'none';
  };
};

function replaceMathWithPlaceholders(markdown: string): string {
  // G12-09：先保护代码块/行内代码，避免其中的 $ 被误当成公式占位。
  const protectedSpans: string[] = [];
  const codeBlockRe = /(`{3,}[\s\S]*?`{3,}|`[^`\n]*`)/g;
  const withoutCode = markdown.replace(codeBlockRe, (match) => {
    protectedSpans.push(match);
    return `\u0000CODE${protectedSpans.length - 1}\u0000`;
  });

  const withMath = withoutCode
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, formula: string) => `[BLOCK_MATH]${formula.trim()}[/BLOCK_MATH]`)
    // 行内公式：对齐 remark-math 的 nonStandard 规则——
    // 前一个字符不能是数字/字母/$，$ 后不能紧跟空白，避免误吞货币（$5 涨到 $10）与 shell 变量（$PATH $HOME）。
    .replace(
      /(^|[^\d\w$])\$([^$\n\s][^$\n]*?)\$([^\d\w$]|$)/g,
      (_match, before: string, formula: string, after: string) =>
        `${before}[INLINE_MATH]${formula.trim()}[/INLINE_MATH]${after}`,
    );

  return withMath.replace(/\u0000CODE(\d+)\u0000/g, (_, idx: string) => protectedSpans[Number(idx)] ?? '');
}

// G12-08：等待 Markdown 渲染链路中的异步渲染（Mermaid）完成，
// 避免 DOCX 抽取到「正在渲染图表...」占位。
async function waitForAsyncContent(root: HTMLElement | null, timeoutMs = 5000): Promise<void> {
  if (!root) return;
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (!root.textContent || !root.textContent.includes('正在渲染图表')) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const MarkdownExportPage: React.FC = () => {
  const confirm = useConfirm();
  const reducedMotion = useReducedMotion();
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [isExporting, setIsExporting] = useState(false);
  const [markdownContent, setMarkdownContent] = useState(DEFAULT_MARKDOWN);
  const [docxSourceMarkdown, setDocxSourceMarkdown] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const docxPreviewRef = useRef<HTMLDivElement>(null);

  const exportToDocx = async () => {
    setIsExporting(true);
    setError(null);
    setNotice(null);

    try {
      // docx 只在真的导出 Word 时才需要：包里只有这一处用得到它，
      // 静态 import 会把整份生成器塞进本页 chunk 的首屏依赖。
      const { Document, HeadingLevel, Packer, Paragraph, TextRun, Table, TableRow, TableCell } =
        await import('docx');
      const processedMarkdown = replaceMathWithPlaceholders(markdownContent);
      setDocxSourceMarkdown(processedMarkdown);

      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );

      // G12-08：等待 Mermaid 等异步渲染完成，避免抽取到「正在渲染图表...」占位
      await waitForAsyncContent(docxPreviewRef.current);

      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = docxPreviewRef.current?.querySelector('.markdown-renderer')?.innerHTML || '';
      tempDiv.querySelectorAll('button, [aria-hidden="true"]').forEach((node) => node.remove());
      tempDiv.querySelectorAll('[data-markdown-code]').forEach((node) => {
        const pre = document.createElement('pre');
        pre.textContent = node.getAttribute('data-markdown-code') || '';
        node.replaceWith(pre);
      });

      // TextRun / Paragraph / Table 是从模块里解构出来的**值**，不能直接当类型用（TS2749），
      // 用 InstanceType<typeof X> 取实例类型。
      const processNode = (
        node: Node,
        formatting: RunFormatting = {},
      ): InstanceType<typeof TextRun>[] => {
        if (node.nodeType === Node.TEXT_NODE) {
          let textContent = node.textContent || '';

          textContent = textContent.replace(
            /\[INLINE_MATH\]([\s\S]*?)\[\/INLINE_MATH\]/g,
            (_, formula: string) => `[行内公式: $${formula}$]`
          );
          textContent = textContent.replace(
            /\[BLOCK_MATH\]([\s\S]*?)\[\/BLOCK_MATH\]/g,
            (_, formula: string) => `[块级公式: $$${formula}$$]`
          );

          return textContent.trim() ? [new TextRun({ text: textContent, ...formatting })] : [];
        }

        if (node.nodeType !== Node.ELEMENT_NODE) {
          return [];
        }

        const element = node as Element;
        const tagName = element.tagName.toLowerCase();

        switch (tagName) {
          case 'strong':
          case 'b':
            return Array.from(element.childNodes).flatMap((child) =>
              processNode(child, { ...formatting, bold: true })
            );
          case 'em':
          case 'i':
            return Array.from(element.childNodes).flatMap((child) =>
              processNode(child, { ...formatting, italics: true })
            );
          case 'code':
            return Array.from(element.childNodes).flatMap((child) =>
              processNode(child, { ...formatting, font: 'Courier New', size: 20 })
            );
          case 'a': {
            const href = element.getAttribute('href');
            const runs = Array.from(element.childNodes).flatMap((child) =>
              processNode(child, {
                ...formatting,
                color: '0066CC',
                underline: { type: 'single', color: '0066CC' },
              })
            );

            if (href) {
              runs.push(new TextRun({ text: ` (${href})`, color: '666666' }));
            }

            return runs;
          }
          default:
            return Array.from(element.childNodes).flatMap((child) => processNode(child, formatting));
        }
      };

      const paragraphs: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];
      const blockChildren = (container: Node): Node[] => Array.from(container.childNodes).flatMap((child) => {
        if (child instanceof HTMLElement && ['DIV', 'SECTION'].includes(child.tagName)) return blockChildren(child);
        return [child];
      });

      for (const child of blockChildren(tempDiv)) {
        if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
          paragraphs.push(new Paragraph({ children: [new TextRun(child.textContent.trim())] }));
          continue;
        }

        if (child.nodeType !== Node.ELEMENT_NODE) {
          continue;
        }

        const element = child as Element;
        const tagName = element.tagName.toLowerCase();

        switch (tagName) {
          case 'h1':
            paragraphs.push(new Paragraph({ children: processNode(element), heading: HeadingLevel.HEADING_1 }));
            break;
          case 'h2':
            paragraphs.push(new Paragraph({ children: processNode(element), heading: HeadingLevel.HEADING_2 }));
            break;
          case 'h3':
            paragraphs.push(new Paragraph({ children: processNode(element), heading: HeadingLevel.HEADING_3 }));
            break;
          case 'h4':
            paragraphs.push(new Paragraph({ children: processNode(element), heading: HeadingLevel.HEADING_4 }));
            break;
          case 'h5':
            paragraphs.push(new Paragraph({ children: processNode(element), heading: HeadingLevel.HEADING_5 }));
            break;
          case 'h6':
            paragraphs.push(new Paragraph({ children: processNode(element), heading: HeadingLevel.HEADING_6 }));
            break;
          case 'p':
          case 'blockquote': {
            const runs = processNode(element);
            if (runs.length > 0) {
              paragraphs.push(
                new Paragraph({
                  children: runs,
                  indent: tagName === 'blockquote' ? { left: 720 } : undefined,
                })
              );
            }
            break;
          }
          case 'pre':
            paragraphs.push(
              new Paragraph({
                children: [
                  new TextRun({
                    text: element.textContent || '',
                    font: 'Courier New',
                    color: '333333',
                  }),
                ],
              })
            );
            break;
          case 'ul':
          case 'ol': {
            let index = 1;
            for (const item of Array.from(element.children)) {
              if (item.tagName.toLowerCase() !== 'li') {
                continue;
              }

              const prefix = tagName === 'ul' ? '• ' : `${index}. `;
              paragraphs.push(
                new Paragraph({
                  children: [new TextRun(prefix), ...processNode(item)],
                  indent: { left: 360 },
                })
              );
              index += 1;
            }
            break;
          }
          case 'table': {
            const rows = Array.from(element.querySelectorAll('tr')).map((row) => new TableRow({
              children: Array.from(row.children).map((cell) => new TableCell({
                children: [new Paragraph({ children: processNode(cell, { bold: cell.tagName === 'TH' }) })],
              })),
            }));
            if (rows.length) paragraphs.push(new Table({ rows }));
            break;
          }
          default: {
            const runs = processNode(element);
            if (runs.length > 0) {
              paragraphs.push(new Paragraph({ children: runs }));
            }
          }
        }
      }

      const doc = new Document({
        sections: [
          {
            properties: {},
            children: paragraphs.length > 0 ? paragraphs : [new Paragraph({ text: markdownContent })],
          },
        ],
      });

      const blob = await Packer.toBlob(doc);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `markdown-export-${Date.now()}.docx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('导出 DOCX 失败:', error);
      setError('导出 DOCX 失败，请检查内容格式后重试。');
    } finally {
      setDocxSourceMarkdown('');
      setIsExporting(false);
    }
  };

  const exportToPdf = async () => {
    setIsExporting(true);
    setError(null);
    setNotice(null);

    try {
      if (!previewRef.current) {
        return;
      }
      await exportPdfUtil(previewRef.current);
      setNotice('PDF 已生成，请在浏览器下载列表里查看。');
    } catch (error) {
      console.error('导出 PDF 失败:', error);
      setError('导出 PDF 失败，请检查内容格式后重试。');
    } finally {
      setIsExporting(false);
    }
  };

  const clearContent = async () => {
    const ok = await confirm({
      title: '确认执行该操作？',
      description: '确定要清空当前 Markdown 内容吗？',
      tone: 'danger',
      confirmLabel: '清空',
    });
    if (ok) {
      setMarkdownContent('');
    }
  };

  const copyToClipboard = async () => {
    setError(null);
    setNotice(null);
    try {
      await navigator.clipboard.writeText(markdownContent);
      setNotice('内容已复制到剪贴板。');
    } catch (error) {
      console.error('复制失败:', error);
      setError('复制失败，请手动选中内容复制。');
    }
  };

  return (
    <section className={cn(studioPageClassName, 'max-w-6xl min-w-0')}>
      <motion.div
        className={cn('mb-5 sm:mb-8', studioHeroCardClassName)}
        initial={reducedMotion ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <div className={cn(studioAccentBlobBlueClassName, '-right-16 top-0')} aria-hidden />
        <div className={cn(studioAccentBlobSkyClassName, '-left-10 bottom-0')} aria-hidden />

        <div className="relative">
          <div className={studioEyebrowPillClassName}>
            <FaFileAlt className="text-[10px]" /> Markdown Export
          </div>
          <h1 className="mt-5 text-3xl font-semibold leading-tight text-slate-900 sm:text-4xl">
            Markdown 导出工具
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base">
            {mode === 'single'
              ? '使用统一的 Markdown 渲染链路进行预览、导出和复制，支持 GFM、KaTeX 与 Mermaid。'
              : '上传多个 Markdown 文件，由服务端统一转换成 Word，可批量处理、保留子目录结构，并只重试失败项。'}
          </p>

          <div
            className="mt-6 inline-flex flex-wrap items-center gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1"
            role="group"
            aria-label="导出模式"
          >
            {MODE_CHOICES.map((choice) => (
              <button
                key={choice.value}
                type="button"
                aria-pressed={mode === choice.value}
                onClick={() => setMode(choice.value)}
                className={cn(studioPillClassName(mode === choice.value), 'min-h-11')}
              >
                {choice.label}
              </button>
            ))}
          </div>

          {/* 单文档模式整块保持挂载：切回单文档时草稿还在，不必重新输入。 */}
          <div className={mode === 'single' ? undefined : 'hidden'}>
          <div className="mt-7 flex flex-wrap gap-3">
            <motion.button
              type="button"
              onClick={exportToDocx}
              disabled={isExporting || !markdownContent.trim()}
              className={studioPrimaryButtonClassName}
              whileHover={reducedMotion ? undefined : { scale: 1.01 }}
              whileTap={reducedMotion ? undefined : { scale: 0.99 }}
            >
              <FaFileWord className="text-[13px]" />
              {isExporting ? '导出中…' : '导出 DOCX'}
            </motion.button>

            <motion.button
              type="button"
              onClick={exportToPdf}
              disabled={isExporting || !markdownContent.trim()}
              className={studioSecondaryButtonClassName}
              whileHover={reducedMotion ? undefined : { scale: 1.01 }}
              whileTap={reducedMotion ? undefined : { scale: 0.99 }}
            >
              <FaFilePdf className="text-[13px]" />
              {isExporting ? '导出中…' : '导出 PDF'}
            </motion.button>

            <motion.button
              type="button"
              onClick={copyToClipboard}
              disabled={!markdownContent.trim()}
              className={studioSecondaryButtonClassName}
              whileHover={reducedMotion ? undefined : { scale: 1.01 }}
              whileTap={reducedMotion ? undefined : { scale: 0.99 }}
            >
              <FaCopy className="text-[13px]" />
              复制内容
            </motion.button>

            <motion.button
              type="button"
              onClick={clearContent}
              className={studioDangerButtonClassName}
              whileHover={reducedMotion ? undefined : { scale: 1.01 }}
              whileTap={reducedMotion ? undefined : { scale: 0.99 }}
            >
              <FaTrash className="text-[13px]" />
              清空
            </motion.button>
          </div>

          {error ? <StudioErrorNote className="mt-4">{error}</StudioErrorNote> : null}
          {notice ? <StudioSuccessNote className="mt-4">{notice}</StudioSuccessNote> : null}

          <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/80 shadow-sm backdrop-blur-xl">
              <div className="flex items-center justify-between border-b border-slate-100 bg-white/80 px-5 py-3">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
                  <FaFileAlt className="text-slate-500" />
                  Editor
                </div>
              </div>
              <div className="p-4">
                {/* F5-16：眉标 Editor 与控件无关联，长文编辑时无从确认这是哪个输入区 */}
                <label htmlFor="md-export-editor" className="mb-2 block text-sm font-semibold text-slate-700">
                  Markdown 原文
                </label>
                <textarea
                  id="md-export-editor"
                  aria-label="Markdown 原文"
                  value={markdownContent}
                  onChange={(event) => setMarkdownContent(event.target.value)}
                  className={cn(studioTextareaClassName, 'h-64 font-mono text-sm sm:h-96')}
                  placeholder="在这里输入 Markdown 内容..."
                />
              </div>
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/80 shadow-sm backdrop-blur-xl">
              <div className="flex items-center justify-between border-b border-slate-100 bg-white/80 px-5 py-3">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
                  <FaEye className="text-slate-500" />
                  Preview
                </div>
              </div>
              <div className="p-4">
                <div
                  ref={previewRef}
                  className="h-64 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:h-96"
                  style={{ fontFamily: studioPageFont }}
                >
                  <MarkdownRenderer content={markdownContent} />
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>
      </motion.div>

      <motion.div
        className={cn(studioHeroCardClassName, 'mt-5 sm:mt-6 overflow-hidden', mode === 'single' ? '' : 'hidden')}
        initial={reducedMotion ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, delay: 0.15 }}
      >
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
          <FaUpload className="text-slate-500" />
          使用说明
        </div>
        <div className="mt-4 grid grid-cols-1 gap-6 text-sm leading-7 text-slate-600 md:grid-cols-2">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">支持的 Markdown 能力</h4>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>标题、列表、引用、表格</li>
              <li>代码块高亮与复制</li>
              <li>KaTeX 数学公式</li>
              <li>Mermaid 图表</li>
              <li>链接与基础排版元素</li>
            </ul>
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-900">导出说明</h4>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>DOCX 导出基于统一渲染后的 DOM 提取内容</li>
              <li>PDF 导出直接使用当前预览区内容</li>
              <li>复杂数学公式会以文本占位形式保留在 DOCX 中</li>
              <li>导出前建议先确认右侧预览是否符合预期</li>
            </ul>
          </div>
        </div>
      </motion.div>

      {mode === 'batch' ? (
        <React.Suspense
          fallback={<StudioLoadingState text="正在加载批量转换面板..." minHeightClassName="min-h-[240px]" />}
        >
          <div className="mt-6">
            {/* 批量模式会上传文件到服务端：与 /doc-convert 用同一道同意闸门。
                没有它，面板收到 403 POLICY_CONSENT_REQUIRED 后只会提示「已打开同意清单」而什么都不会发生。 */}
            <FeatureConsentGate feature="doc-tool">
              <DocBatchPanel />
            </FeatureConsentGate>
          </div>
        </React.Suspense>
      ) : null}

      <div className="hidden" aria-hidden="true">
        <div ref={docxPreviewRef}>
          {docxSourceMarkdown ? <MarkdownRenderer content={docxSourceMarkdown} /> : null}
        </div>
      </div>
    </section>
  );
};

export default MarkdownExportPage;
