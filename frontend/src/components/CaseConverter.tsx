// 此组件已在 App.tsx 中通过 React.lazy 实现懒加载
import React, { useState, useCallback, useMemo } from 'react';
import { motion, MotionConfig } from 'framer-motion';
import { Link } from 'react-router-dom';
import DOMPurify from 'dompurify';
import { useNotification } from './Notification';
import {
  studioAccentBlobBlueClassName,
  studioAccentBlobSkyClassName,
  studioEyebrowClassName,
  studioEyebrowPillClassName,
} from './studioTheme';
import { cn } from '../utils/cn';
import {
  FaFont,
  FaCopy,
  FaCut,
  FaTrash,
  FaArrowLeft,
  FaMagic,
  FaTimes,
  FaSync,
  FaLightbulb,
  FaParagraph,
  FaHeading,
  FaBrain,
  FaKeyboard,
  FaEye,
  FaLanguage,
  FaStar,
  FaMobile,
  FaInfoCircle,
  FaFileCode,
  FaPlay
} from 'react-icons/fa';
import {
  FUNCTION_COLORS,
  FUNCTION_ICONS,
  getCaseConverterText,
} from './case-converter/caseConverterConfig';

interface CaseConverterProps {}

const CaseConverter: React.FC<CaseConverterProps> = React.memo(() => {
  const [inputText, setInputText] = useState('');
  const [outputText, setOutputText] = useState('');
  const [isEnglish, setIsEnglish] = useState(false);
  const [showOriginalOutput, setShowOriginalOutput] = useState(false);
  const [addOriginalToDict, setAddOriginalToDict] = useState(false);
  const [hoveredFunction, setHoveredFunction] = useState<string | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0, direction: 'bottom' });
  const [isMobile, setIsMobile] = useState(false);
  const { setNotification } = useNotification();

  // 功能图标映射
  const functionIcons = FUNCTION_ICONS;

  // 功能按钮分组（用于细微视觉区分，但整体保持 slate 调性）
  const functionColors = FUNCTION_COLORS;

  // 检测是否为移动设备
  React.useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);

    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // 全局点击事件监听器，点击外部关闭提示框
  React.useEffect(() => {
    const handleClickOutside = (event: Event) => {
      if (hoveredFunction && !(event.target as Element).closest('.tooltip-container')) {
        setHoveredFunction(null);
      }
    };

    const handleScroll = () => {
      if (hoveredFunction && isMobile) {
        setHoveredFunction(null);
      }
    };

    if (hoveredFunction) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
      if (isMobile) {
        document.addEventListener('scroll', handleScroll, { passive: true });
        // 防止背景滚动
        document.body.style.overflow = 'hidden';
      }
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      if (isMobile) {
        document.removeEventListener('scroll', handleScroll);
        document.body.style.overflow = '';
      }
    };
  }, [hoveredFunction, isMobile]);

  // 使用 useMemo 优化文案计算，避免每次渲染都重新创建对象
  const t = useMemo(() => getCaseConverterText(isEnglish), [isEnglish]);

    // 转换函数 - 使用 useCallback 优化性能
  const convertCase = useCallback((type: string) => {
    if (!inputText.trim()) {
      setNotification({
        message: isEnglish ? 'Please enter some text to convert' : '请输入要转换的文本',
        type: 'warning'
      });
      return;
    }

    // 输入验证和清理
    const sanitizedInput = DOMPurify.sanitize(inputText.trim());
    if (sanitizedInput.length > 10000) {
      setNotification({
        message: isEnglish ? 'Text is too long (max 10,000 characters)' : '文本过长（最多10,000字符）',
        type: 'warning'
      });
      return;
    }

    let result = '';
    // F5-20：失败提示不能当成转换结果写进输出框，单独用一条错误通道承接
    let conversionError = '';

    try {
      switch (type) {
      // 基础大小写转换
      case 'uppercase':
        result = inputText.toUpperCase();
        break;
      case 'lowercase':
        result = inputText.toLowerCase();
        break;
      case 'firstUpper':
        result = inputText.replace(/\b\w/g, (char) => char.toUpperCase());
        break;
      case 'firstLower':
        result = inputText.replace(/\b\w/g, (char) => char.toLowerCase());
        break;
      case 'sentenceCase':
        result = inputText.toLowerCase().replace(/(^|\.\s+|!\s+|\?\s+)\w/g, (match) => match.toUpperCase());
        break;
      case 'titleCase':
        const minorWords = ['a', 'an', 'the', 'and', 'but', 'or', 'for', 'nor', 'on', 'at', 'to', 'by', 'in', 'of', 'up', 'as', 'so', 'yet', 'off', 'if', 'per', 'via', 'out'];
        result = inputText.toLowerCase().replace(/\b\w+/g, (word, index, string) => {
          if (index === 0 || index + word.length === string.length) {
            return word.charAt(0).toUpperCase() + word.slice(1);
          }
          return minorWords.includes(word) ? word : word.charAt(0).toUpperCase() + word.slice(1);
        });
        break;

      // 智能转换
      case 'smartCase':
        result = inputText.split(' ').map(word => {
          // 检测是否为缩写词
          if (word.length <= 3 && /^[A-Z]+$/.test(word)) return word;
          // 检测是否为专有名词
          if (/^[A-Z][a-z]+$/.test(word)) return word;
          // 检测是否为全大写
          if (/^[A-Z]+$/.test(word)) return word;
          // 默认首字母大写
          return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        }).join(' ');
        break;
      case 'alternatingCase':
        result = inputText.split('').map((char, index) =>
          index % 2 === 0 ? char.toLowerCase() : char.toUpperCase()
        ).join('');
        break;
      case 'spongebobCase':
        result = inputText.split('').map((char, index) =>
          index % 2 === 0 ? char.toLowerCase() : char.toUpperCase()
        ).join('');
        break;
      case 'leetspeak':
        const leetMap: { [key: string]: string } = {
          'a': '4', 'e': '3', 'i': '1', 'o': '0', 's': '5', 't': '7', 'g': '9', 'l': '|'
        };
        result = inputText.toLowerCase().replace(/[aeiostgl]/g, char => leetMap[char] || char);
        break;

      // 分隔符转换
      case 'spaceToUnderscore':
        result = inputText.replace(/\s+/g, '_');
        break;
      case 'underscoreToCamel':
        result = inputText.replace(/[_\s]+(.)/g, (_, char) => char.toUpperCase()).replace(/^(.)/, (_, char) => char.toLowerCase());
        break;
      case 'camelToUnderscore':
        result = inputText.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '');
        break;
      case 'camelToSpace':
        result = inputText.replace(/([A-Z])/g, ' $1').replace(/^ /, '');
        break;
      case 'spaceToDash':
        result = inputText.replace(/\s+/g, '-');
        break;
      case 'underscoreToDash':
        result = inputText.replace(/_/g, '-');
        break;
      case 'dashToUnderscore':
        result = inputText.replace(/-/g, '_');
        break;
      case 'underscoreToSpace':
        result = inputText.replace(/_/g, ' ');
        break;
      case 'underscoreToDot':
        result = inputText.replace(/_/g, '.');
        break;
      case 'dotToUnderscore':
        result = inputText.replace(/\./g, '_');
        break;

      // 格式转换
      case 'spaceToNewline':
        result = inputText.replace(/\s+/g, '\n');
        break;
      case 'newlineToSpace':
        result = inputText.replace(/\n+/g, ' ');
        break;
      case 'singleLine':
        result = inputText.replace(/\n+/g, ' ').replace(/\s+/g, ' ');
        break;
      case 'properLineBreaks':
        result = inputText.replace(/\n{3,}/g, '\n\n').replace(/\s+$/gm, '');
        break;
      case 'newlineToComma':
        result = inputText.split('\n').filter(line => line.trim()).join(',');
        break;

      // 清理功能
      case 'removeSymbols':
        result = inputText.replace(/[^\w\s]/g, '');
        break;
      case 'removeSpaces':
        result = inputText.replace(/\s+/g, '');
        break;
      case 'removeNewlines':
        result = inputText.replace(/\n+/g, '');
        break;
      case 'removeDuplicates':
        const lines = inputText.split('\n');
        const uniqueLines = [...new Set(lines)];
        result = uniqueLines.join('\n');
        break;
      case 'trimWhitespace':
        result = inputText.split('\n').map(line => line.trim()).join('\n');
        break;

      // 编码转换
      // F5-20：失败提示要与「转换结果」区分开，并且是可读的说明而不是英文异常串
      case 'toBase64':
        try {
          result = btoa(unescape(encodeURIComponent(inputText)));
        } catch (e) {
          console.error('[大小写转换] Base64 编码失败:', e);
          conversionError = isEnglish
            ? 'Conversion failed: the text contains characters that cannot be Base64-encoded.'
            : '转换失败：文本中有无法进行 Base64 编码的字符，请检查内容后重试。';
        }
        break;
      case 'fromBase64':
        try {
          result = decodeURIComponent(escape(atob(inputText)));
        } catch (e) {
          console.error('[大小写转换] Base64 解码失败:', e);
          conversionError = isEnglish
            ? 'Conversion failed: this is not a valid Base64 text.'
            : '转换失败：这不是合法的 Base64 文本，请检查后重试。';
        }
        break;
      case 'toUrlEncode':
        result = encodeURIComponent(inputText);
        break;
      case 'fromUrlEncode':
        try {
          result = decodeURIComponent(inputText);
        } catch (e) {
          console.error('[大小写转换] URL 解码失败:', e);
          conversionError = isEnglish
            ? 'Conversion failed: this is not a valid URL-encoded text.'
            : '转换失败：这不是合法的 URL 编码文本，请检查后重试。';
        }
        break;

      // 特殊格式
      case 'toSlug':
        result = inputText.toLowerCase()
          .replace(/[^\w\s-]/g, '')
          .replace(/[\s_-]+/g, '-')
          .replace(/^-+|-+$/g, '');
        break;
      case 'toHashtag':
        result = inputText.split(/\s+/).map(word =>
          word.startsWith('#') ? word : `#${word}`
        ).join(' ');
        break;
      case 'toMention':
        result = inputText.split(/\s+/).map(word =>
          word.startsWith('@') ? word : `@${word}`
        ).join(' ');
        break;
      case 'toCodeBlock':
        result = `\`\`\`\n${inputText}\n\`\`\``;
        break;

      // 智能处理
      case 'autoFormat':
        result = autoFormatText(inputText);
        break;
      case 'normalizeText':
        result = normalizeText(inputText);
        break;
      case 'fixCommonErrors':
        result = fixCommonErrors(inputText);
        break;
      case 'enhanceReadability':
        result = enhanceReadability(inputText);
        break;

      default:
        result = sanitizedInput;
    }
    if (conversionError) {
      setNotification({ message: conversionError, type: 'error' });
      setOutputText('');
      return;
    }

    setOutputText(result);
  } catch (error) {
    console.error('Conversion error:', error);
    setNotification({
      message: isEnglish ? 'An error occurred during conversion' : '转换过程中发生错误',
      type: 'error'
    });
    setOutputText('');
  }
  }, [inputText, isEnglish, setNotification]);

  // 智能处理函数
  const autoFormatText = useCallback((text: string): string => {
    // 检测文本类型并应用相应的格式化
    const lines = text.split('\n');
    const isCode = lines.some(line => line.includes('function') || line.includes('const') || line.includes('var') || line.includes('if') || line.includes('for'));
    const isList = lines.some(line => /^\s*[-*+]\s/.test(line) || /^\s*\d+\.\s/.test(line));
    const isJson = text.trim().startsWith('{') || text.trim().startsWith('[');

    if (isJson) {
      try {
        return JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        return text;
      }
    }

    if (isCode) {
      return lines.map(line => line.trim()).join('\n');
    }

    if (isList) {
      return lines.map(line => {
        if (/^\s*[-*+]\s/.test(line)) {
          return line.replace(/^\s*[-*+]\s*/, '- ');
        }
        if (/^\s*\d+\.\s/.test(line)) {
          // 保留原序号与缩进，仅规范序号后的空格（旧实现误把匹配偏移量当序号，导致所有行都变成 1.）
          return line.replace(/^(\s*)(\d+)\.\s*/, (_match, indent, num) => `${indent}${num}. `);
        }
        return line;
      }).join('\n');
    }

    // 普通文本格式化
    return text
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\s+$/gm, '')
      .replace(/^\s+/gm, '');
  }, []);

  const normalizeText = useCallback((text: string): string => {
    // 标准化文本格式
    return text
      .replace(/\r\n/g, '\n') // 统一换行符
      .replace(/\r/g, '\n')
      .replace(/\t/g, '    ') // 制表符转空格
      .replace(/[^\S\r\n]+/g, ' ') // 多个空格合并
      .replace(/\n{3,}/g, '\n\n') // 多个换行合并
      .trim();
  }, []);

  const fixCommonErrors = useCallback((text: string): string => {
    // 修复常见错误
    return text
      .replace(/\s+([.,!?;:])/g, '$1') // 标点符号前的空格
      .replace(/([.,!?;:])\s*([A-Z])/g, '$1 $2') // 标点符号后的大写字母
      .replace(/\s+/g, ' ') // 多个空格合并
      .replace(/\n\s*\n\s*\n/g, '\n\n') // 多个空行合并
      .replace(/^\s+|\s+$/gm, '') // 行首行尾空格
      .trim();
  }, []);

  const enhanceReadability = useCallback((text: string): string => {
    // 提升可读性
    const sentences = text.split(/([.!?]+)\s+/);
    const enhanced = sentences.map((part, index) => {
      if (index % 2 === 0) {
        // 句子内容
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      } else {
        // 标点符号：补回被 split 吃掉的句间空格（后续 replace(/\s+/g,' ') 会合并多余空白）
        return part + ' ';
      }
    }).join('');

    return enhanced
      .replace(/\s+/g, ' ')
      .replace(/\n\s*\n/g, '\n\n')
      .trim();
  }, []);

      // 复制到剪贴板 - 添加错误处理和降级方案
  const copyToClipboard = useCallback(async (text: string): Promise<boolean> => {
    if (!text.trim()) {
      setNotification({
        message: isEnglish ? 'No text to copy' : '没有可复制的文本',
        type: 'warning'
      });
      return false;
    }

    // 验证文本长度
    if (text.length > 10000) {
      setNotification({
        message: isEnglish ? 'Text is too long to copy' : '文本过长，无法复制',
        type: 'warning'
      });
      return false;
    }

    try {
      // 优先使用现代 Clipboard API
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        setNotification({
          message: t.tips.copied,
          type: 'success'
        });
        return true;
      }

      // 降级方案：使用 document.execCommand
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      textArea.style.top = '-999999px';
      textArea.style.opacity = '0';
      textArea.setAttribute('readonly', '');
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();

      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);

      if (successful) {
        setNotification({
          message: t.tips.copied,
          type: 'success'
        });
        return true;
      } else {
        throw new Error('execCommand failed');
      }
    } catch (err) {
      console.error('Failed to copy text: ', err);
      setNotification({
        message: isEnglish ? 'Failed to copy text to clipboard' : '复制到剪贴板失败',
        type: 'error'
      });
      return false;
    }
  }, [t.tips.copied, isEnglish, setNotification]);

  // 清空文本
  const clearText = useCallback(() => {
    setInputText('');
    setOutputText('');
    setNotification({
      message: t.tips.cleared,
      type: 'info'
    });
  }, [t.tips.cleared, setNotification]);

  // 计算提示框位置
  const calculateTooltipPosition = useCallback((event: React.MouseEvent<HTMLButtonElement> | React.FocusEvent<HTMLButtonElement>, key: string) => {
    const button = event.currentTarget;
    const rect = button.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    // 提示框的预估尺寸
    const tooltipWidth = isMobile ? 280 : 320;
    const tooltipHeight = 200;

    let direction = 'bottom';
    let x = rect.left + rect.width / 2 - tooltipWidth / 2;
    let y = rect.bottom + 8;

    // 检查右边界
    if (x + tooltipWidth > viewportWidth - 20) {
      x = viewportWidth - tooltipWidth - 20;
    }

    // 检查左边界
    if (x < 20) {
      x = 20;
    }

    // 检查下边界，如果超出则显示在上方
    if (y + tooltipHeight > viewportHeight - 20) {
      direction = 'top';
      y = rect.top - tooltipHeight - 8;
    }

    // 检查上边界
    if (y < 20) {
      y = 20;
    }

    setTooltipPosition({ x, y, direction });
    setHoveredFunction(key);
  }, [isMobile]);

  // 处理鼠标离开
  const handleMouseLeave = useCallback(() => {
    setHoveredFunction(null);
  }, []);

  // 处理触摸事件（移动端）
  const handleTouchStart = useCallback((event: React.TouchEvent<HTMLButtonElement>, key: string) => {
    if (isMobile) {
      event.preventDefault();
      const button = event.currentTarget;
      const rect = button.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      // 提示框的预估尺寸
      const tooltipWidth = 280;
      const tooltipHeight = 200;

      let direction = 'bottom';
      let x = rect.left + rect.width / 2 - tooltipWidth / 2;
      let y = rect.bottom + 8;

      // 检查右边界
      if (x + tooltipWidth > viewportWidth - 20) {
        x = viewportWidth - tooltipWidth - 20;
      }

      // 检查左边界
      if (x < 20) {
        x = 20;
      }

      // 检查下边界，如果超出则显示在上方
      if (y + tooltipHeight > viewportHeight - 20) {
        direction = 'top';
        y = rect.top - tooltipHeight - 8;
      }

      // 检查上边界
      if (y < 20) {
        y = 20;
      }

      setTooltipPosition({ x, y, direction });
      setHoveredFunction(key);
    }
  }, [isMobile]);

  // 处理触摸结束事件（移动端）
  const handleTouchEnd = useCallback((event: React.TouchEvent<HTMLButtonElement>) => {
    if (isMobile) {
      // 延迟隐藏，给用户时间查看提示框
      setTimeout(() => {
        setHoveredFunction(null);
      }, 3000); // 3秒后自动隐藏
    }
  }, [isMobile]);

  // 处理长按事件（移动端）
  const handleLongPress = useCallback((event: React.TouchEvent<HTMLButtonElement>, key: string) => {
    if (isMobile) {
      event.preventDefault();
      // 长按时显示提示框，但不执行转换
      const button = event.currentTarget;
      const rect = button.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      // 提示框的预估尺寸
      const tooltipWidth = 280;
      const tooltipHeight = 200;

      let direction = 'bottom';
      let x = rect.left + rect.width / 2 - tooltipWidth / 2;
      let y = rect.bottom + 8;

      // 检查右边界
      if (x + tooltipWidth > viewportWidth - 20) {
        x = viewportWidth - tooltipWidth - 20;
      }

      // 检查左边界
      if (x < 20) {
        x = 20;
      }

      // 检查下边界，如果超出则显示在上方
      if (y + tooltipHeight > viewportHeight - 20) {
        direction = 'top';
        y = rect.top - tooltipHeight - 8;
      }

      // 检查上边界
      if (y < 20) {
        y = 20;
      }

      setTooltipPosition({ x, y, direction });
      setHoveredFunction(key);
    }
  }, [isMobile]);

  // 处理移动端点击事件
  const handleMobileClick = useCallback((event: React.MouseEvent<HTMLButtonElement>, key: string) => {
    if (isMobile) {
      event.preventDefault();
      event.stopPropagation();

      // 执行转换功能
      convertCase(key);

      // 如果提示框没有显示，则显示它
      if (hoveredFunction !== key) {
        const button = event.currentTarget;
        const rect = button.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        // 提示框的预估尺寸
        const tooltipWidth = 280;
        const tooltipHeight = 200;

        let direction = 'bottom';
        let x = rect.left + rect.width / 2 - tooltipWidth / 2;
        let y = rect.bottom + 8;

        // 检查右边界
        if (x + tooltipWidth > viewportWidth - 20) {
          x = viewportWidth - tooltipWidth - 20;
        }

        // 检查左边界
        if (x < 20) {
          x = 20;
        }

        // 检查下边界，如果超出则显示在上方
        if (y + tooltipHeight > viewportHeight - 20) {
          direction = 'top';
          y = rect.top - tooltipHeight - 8;
        }

        // 检查上边界
        if (y < 20) {
          y = 20;
        }

        setTooltipPosition({ x, y, direction });
        setHoveredFunction(key);
      }
    }
  }, [isMobile, hoveredFunction, convertCase]);

  // 键盘快捷键处理（仅保留与浏览器/文本框默认行为不冲突的组合）
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // Ctrl/Cmd + Enter: 转大写；Ctrl/Cmd + Shift + Enter: 转小写。
    // 原有的 Ctrl+A/F/R/S/N/K 会劫持“全选/查找/刷新/保存/新建/地址栏”等系统快捷键，已移除。
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      convertCase(e.shiftKey ? 'lowercase' : 'uppercase');
    }
  }, [convertCase]);

  return (
    <MotionConfig reducedMotion="user">
    <section className="mx-auto max-w-6xl px-4 py-10 sm:py-12">
      <motion.div
        className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/88 p-6 shadow-sm backdrop-blur-xl sm:p-10"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <div className={cn(studioAccentBlobBlueClassName, '-right-16 top-0')} aria-hidden />
        <div className={cn(studioAccentBlobSkyClassName, 'bottom-0 -left-10')} aria-hidden />

        <div className="relative space-y-8">
          {/* 标题区 */}
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className={studioEyebrowPillClassName}>
                <FaFont className="text-[10px]" /> CASE CONVERTER
              </div>
              <h1 className="mt-5 text-3xl font-semibold leading-tight text-slate-900 sm:text-4xl">
                {t.title}
              </h1>
              <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base">
                {t.subtitle}
              </p>
              <ul className="mt-4 grid grid-cols-1 gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-2">
                  <FaFont className="h-3 w-3 flex-shrink-0 text-slate-500" />
                  {isEnglish ? 'Convert text case formats easily' : '轻松转换文本大小写格式'}
                </li>
                <li className="flex items-center gap-2">
                  <FaSync className="h-3 w-3 flex-shrink-0 text-slate-500" />
                  {isEnglish ? 'Support multiple conversion types' : '支持多种转换类型'}
                </li>
                <li className="flex items-center gap-2">
                  <FaCopy className="h-3 w-3 flex-shrink-0 text-slate-500" />
                  {isEnglish ? 'Copy and paste functionality' : '复制粘贴功能'}
                </li>
                <li className="flex items-center gap-2">
                  <FaLanguage className="h-3 w-3 flex-shrink-0 text-slate-500" />
                  {isEnglish ? 'Bilingual interface support' : '双语界面支持'}
                </li>
              </ul>
            </div>
            <div className="flex flex-col items-start gap-3 sm:items-end">
              <Link
                to="/"
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2"
              >
                <FaArrowLeft className="text-xs" />
                <span>{t.backToHome}</span>
              </Link>
              <motion.button type="button"
                onClick={() => setIsEnglish(!isEnglish)}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2"
                whileTap={{ scale: 0.97 }}
              >
                <FaLanguage className="h-4 w-4" />
                {t.language}
              </motion.button>
            </div>
          </div>

          {/* 输入区块 */}
          <motion.div
            className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/82 p-5 shadow-sm backdrop-blur-xl sm:p-6"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.05 }}
          >
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
              <FaFont className="text-slate-500" />
              {isEnglish ? 'Input Text' : '输入文本'}
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className={studioEyebrowClassName}>
                  {t.inputPlaceholder}
                </label>
                <textarea
                  value={inputText}
                  onChange={(e) => {
                    // 限制输入长度，防止性能问题
                    const value = e.target.value;
                    if (value.length <= 10000) { // 限制10KB文本
                      setInputText(value);
                    } else {
                      setNotification({
                        message: isEnglish ? 'Text is too long (max 10,000 characters)' : '文本过长（最多10,000字符）',
                        type: 'warning'
                      });
                    }
                  }}
                  onKeyDown={handleKeyDown}
                  className="mt-2 w-full rounded-2xl border border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-300"
                  rows={8}
                  placeholder={t.inputPlaceholder}
                  maxLength={10000}
                  aria-label={t.inputPlaceholder}
                />
                {inputText.length > 9000 && (
                  <div className="mt-2 text-xs text-amber-600">
                    {isEnglish ? 'Text is getting long, consider breaking it into smaller chunks' : '文本较长，建议分段处理'}
                  </div>
                )}
              </div>

              {/* 操作按钮 */}
              <div className="flex flex-wrap gap-3">
                <motion.button type="button"
                  onClick={() => copyToClipboard(inputText)}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2"
                  whileTap={{ scale: 0.97 }}
                >
                  <FaCopy className="h-4 w-4" />
                  {t.copy}
                </motion.button>
                <motion.button type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(inputText);
                    if (ok) setInputText('');
                  }}
                  className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2"
                  whileTap={{ scale: 0.97 }}
                >
                  <FaCut className="h-4 w-4" />
                  {t.cut}
                </motion.button>
                <motion.button type="button"
                  onClick={clearText}
                  className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-500 transition hover:border-rose-200 hover:text-rose-600"
                  whileTap={{ scale: 0.97 }}
                >
                  <FaTrash className="h-4 w-4" />
                  {t.clear}
                </motion.button>
              </div>
            </div>
          </motion.div>

          {/* 输出区块 */}
          <motion.div
            className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/82 p-5 shadow-sm backdrop-blur-xl sm:p-6"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
                <FaCopy className="text-slate-500" />
                {t.outputLabel}
              </div>
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <label className="flex items-center gap-2 text-slate-600">
                  <input
                    type="checkbox"
                    checked={showOriginalOutput}
                    onChange={(e) => setShowOriginalOutput(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-400"
                  />
                  <span>{t.originalOutput}</span>
                </label>
                <label className="flex items-center gap-2 text-slate-600">
                  <input
                    type="checkbox"
                    checked={addOriginalToDict}
                    onChange={(e) => setAddOriginalToDict(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-400"
                  />
                  <span>{t.addToDict}</span>
                </label>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              <textarea
                value={outputText}
                readOnly
                className="w-full rounded-2xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-sm text-slate-700 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-slate-300"
                rows={8}
                placeholder={isEnglish ? 'Conversion result will appear here...' : '转换结果将显示在这里...'}
                aria-label={isEnglish ? 'Conversion result' : '转换结果'}
                aria-describedby="output-description"
                data-testid="output-textarea"
              />
              <div id="output-description" className="sr-only">
                {isEnglish ? 'This is the converted text result' : '这是转换后的文本结果'}
              </div>

              {/* 操作按钮 */}
              <div className="flex flex-wrap gap-3">
                <motion.button type="button"
                  onClick={() => copyToClipboard(outputText)}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2"
                  whileTap={{ scale: 0.97 }}
                >
                  <FaCopy className="h-4 w-4" />
                  {t.copy}
                </motion.button>
                <motion.button type="button"
                  onClick={() => setOutputText('')}
                  className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-500 transition hover:border-rose-200 hover:text-rose-600"
                  whileTap={{ scale: 0.97 }}
                >
                  <FaTrash className="h-4 w-4" />
                  {t.clear}
                </motion.button>
              </div>
            </div>
          </motion.div>

          {/* 转换功能区域 */}
          <motion.div
            className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/82 p-5 shadow-sm backdrop-blur-xl sm:p-6"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.15 }}
          >
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
              <FaSync className="text-slate-500" />
              {isEnglish ? 'Conversion Functions' : '转换功能'}
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {Object.entries(t.functions).map(([key, label], index) => {
                const IconComponent = functionIcons[key as keyof typeof functionIcons];
                return (
                  <div key={key} className="relative">
                    <motion.button type="button"
                      onClick={(e) => {
                        if (isMobile) {
                          handleMobileClick(e, key);
                        } else {
                          convertCase(key);
                        }
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-3 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-white hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2"
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25, delay: index * 0.015 }}
                      onMouseEnter={(e) => !isMobile && calculateTooltipPosition(e, key)}
                      onMouseLeave={handleMouseLeave}
                      onTouchStart={(e) => handleTouchStart(e, key)}
                      onTouchEnd={handleTouchEnd}
                      onTouchMove={(e) => {
                        // 防止触摸移动时触发其他事件
                        e.preventDefault();
                      }}
                      onFocus={(e) => !isMobile && calculateTooltipPosition(e, key)}
                      onBlur={handleMouseLeave}
                      aria-label={`${label} - ${t.functionDetails[key as keyof typeof t.functionDetails]?.description || ''}`}
                      data-testid={`convert-${key}`}
                    >
                      {IconComponent && <IconComponent className="h-4 w-4 flex-shrink-0 text-slate-500" />}
                      <span className="truncate">{label}</span>
                    </motion.button>
                  </div>
                );
              })}
            </div>

            {/* 移动端背景遮罩 */}
            {hoveredFunction && isMobile && (
              <motion.div
                className="fixed inset-0 z-40 bg-slate-900/50"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                onClick={handleMouseLeave}
                onTouchStart={handleMouseLeave}
              />
            )}

            {/* 全局悬停提示框 */}
            {hoveredFunction && (
              <motion.div
                className={`tooltip-container fixed z-50 rounded-2xl border border-slate-700 bg-slate-900 p-4 text-white shadow-2xl  ${
                  isMobile ? 'w-70 max-w-[calc(100vw-40px)]' : 'w-80'
                }`}
                style={{
                  left: tooltipPosition.x,
                  top: tooltipPosition.y,
                  maxHeight: isMobile ? '60vh' : '300px',
                  overflowY: 'auto',
                  ...(isMobile && {
                    left: '20px',
                    right: '20px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: 'auto',
                    zIndex: 9999
                  })
                }}
                initial={{ opacity: 0, y: tooltipPosition.direction === 'top' ? 10 : -10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: tooltipPosition.direction === 'top' ? 10 : -10, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                onMouseEnter={() => !isMobile && setHoveredFunction(hoveredFunction)}
                onMouseLeave={() => !isMobile && handleMouseLeave()}
                onTouchMove={(e) => e.stopPropagation()}
              >
                {/* 箭头 - 仅在桌面端显示 */}
                {!isMobile && (
                  <div
                    className={`absolute h-0 w-0 border-l-4 border-r-4 border-transparent ${
                      tooltipPosition.direction === 'top'
                        ? '-bottom-2 border-t-4 border-t-slate-900'
                        : '-top-2 border-b-4 border-b-slate-900'
                    }`}
                    style={{
                      left: '50%',
                      transform: 'translateX(-50%)'
                    }}
                  ></div>
                )}

                {/* 关闭按钮（移动端） */}
                {isMobile && (
                  <button
                    onClick={handleMouseLeave}
                    className="inline-flex items-center justify-center absolute right-2 top-2 text-slate-400 transition-colors hover:text-white"
                    aria-label={isEnglish ? 'Close tooltip' : '关闭提示'}
                  >
                    <FaTimes className="h-4 w-4" />
                  </button>
                )}

                <div className="space-y-3 pr-2">
                  {/* 功能描述 */}
                  <div>
                    <h4 className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-300">
                      <FaInfoCircle className="h-3.5 w-3.5" />
                      {isEnglish ? 'Description' : '功能描述'}
                    </h4>
                    <div className="max-h-24 overflow-y-auto text-sm text-slate-200">
                      <p>
                        {DOMPurify.sanitize(t.functionDetails[hoveredFunction as keyof typeof t.functionDetails]?.description || '')}
                      </p>
                    </div>
                  </div>

                  {/* 代码示例 */}
                  <div>
                    <h4 className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-emerald-300">
                      <FaFileCode className="h-3.5 w-3.5" />
                      {isEnglish ? 'Code' : '代码'}
                    </h4>
                    <div className="max-h-32 overflow-y-auto rounded-2xl bg-slate-800 p-2 font-mono text-xs text-emerald-200">
                      <pre className="whitespace-pre-wrap break-words">
                        {DOMPurify.sanitize(t.functionDetails[hoveredFunction as keyof typeof t.functionDetails]?.code || '')}
                      </pre>
                    </div>
                  </div>

                  {/* 示例 */}
                  <div>
                    <h4 className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-300">
                      <FaPlay className="h-3.5 w-3.5" />
                      {isEnglish ? 'Example' : '示例'}
                    </h4>
                    <div className="max-h-32 overflow-y-auto rounded-2xl bg-slate-800 p-2 font-mono text-xs text-amber-200">
                      <pre className="whitespace-pre-wrap break-words">
                        {DOMPurify.sanitize(t.functionDetails[hoveredFunction as keyof typeof t.functionDetails]?.example || '')}
                      </pre>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </motion.div>

          {/* 提示信息 */}
          <motion.div
            className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/82 p-5 shadow-sm backdrop-blur-xl sm:p-6"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.2 }}
          >
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
              <FaLightbulb className="text-slate-500" />
              {isEnglish ? 'Tips' : '提示'}
            </div>
            <ul className="mt-4 space-y-2 text-sm leading-7 text-slate-600">
              <li className="flex items-start gap-2">
                <FaFont className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {t.tips.firstLetterTip}
              </li>
              <li className="flex items-start gap-2">
                <FaParagraph className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {t.tips.sentenceTip}
              </li>
              <li className="flex items-start gap-2">
                <FaHeading className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {t.tips.titleTip}
              </li>
              <li className="flex items-start gap-2">
                <FaBrain className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {t.tips.smartCaseTip}
              </li>
              <li className="flex items-start gap-2">
                <FaMagic className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {t.tips.autoFormatTip}
              </li>
              <li className="flex items-start gap-2">
                <FaKeyboard className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {isEnglish ? 'Keyboard shortcuts: Ctrl+Enter (UPPERCASE), Ctrl+Shift+Enter (lowercase)' : '键盘快捷键：Ctrl+Enter （全大写）、Ctrl+Shift+Enter （全小写）'}
              </li>
              <li className="flex items-start gap-2">
                <FaStar className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {isEnglish ? 'New features: Smart case detection, Auto formatting, Text normalization, Error fixing' : '新功能：智能大小写检测、自动格式化、文本标准化、错误修复'}
              </li>
              <li className="flex items-start gap-2">
                <FaEye className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {isEnglish ? 'Enhanced tooltip: Auto-adaptive positioning, scrollable content, mobile-friendly design' : '增强提示框：自动适配定位、可滚动内容、移动端友好设计'}
              </li>
              <li className="flex items-start gap-2">
                <FaMobile className="mt-1 h-3 w-3 flex-shrink-0 text-slate-500" />
                {isEnglish ? 'Mobile support: Touch-friendly interface, responsive design, background overlay' : '移动端支持：触摸友好界面、响应式设计、背景遮罩'}
              </li>
            </ul>
          </motion.div>
        </div>
      </motion.div>
    </section>
    </MotionConfig>
  );
});

export { CaseConverter };
