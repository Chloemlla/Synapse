import {
  FaArrowDown,
  FaArrowUp,
  FaArrowsAltH,
  FaArrowsAltV,
  FaAt,
  FaBrain,
  FaBroom,
  FaCode,
  FaCog,
  FaDotCircle,
  FaEraser,
  FaExchangeAlt,
  FaEye,
  FaFilter,
  FaGlobe,
  FaHashtag,
  FaHeading,
  FaKeyboard,
  FaLink,
  FaLock,
  FaMagic,
  FaMinus,
  FaNetworkWired,
  FaParagraph,
  FaRandom,
  FaSmile,
  FaSort,
  FaSortAlphaDown,
  FaSortAlphaUp,
  FaTrashAlt,
  FaUnlock,
  FaWrench,
} from 'react-icons/fa';

// 功能图标映射
export const FUNCTION_ICONS = {
  // 基础大小写转换
  uppercase: FaArrowUp,
  lowercase: FaArrowDown,
  firstUpper: FaSortAlphaUp,
  firstLower: FaSortAlphaDown,
  sentenceCase: FaParagraph,
  titleCase: FaHeading,

  // 智能转换
  smartCase: FaBrain,
  alternatingCase: FaRandom,
  spongebobCase: FaSmile,
  leetspeak: FaKeyboard,

  // 分隔符转换
  spaceToUnderscore: FaExchangeAlt,
  underscoreToCamel: FaArrowsAltH,
  camelToUnderscore: FaArrowsAltH,
  camelToSpace: FaArrowsAltH,
  spaceToDash: FaMinus,
  underscoreToDash: FaExchangeAlt,
  dashToUnderscore: FaExchangeAlt,
  underscoreToSpace: FaArrowsAltH,
  underscoreToDot: FaDotCircle,
  dotToUnderscore: FaDotCircle,

  // 格式转换
  spaceToNewline: FaArrowsAltV,
  newlineToSpace: FaArrowsAltH,
  singleLine: FaArrowsAltH,
  properLineBreaks: FaArrowsAltV,
  newlineToComma: FaArrowsAltH,

  // 清理功能
  removeSymbols: FaBroom,
  removeSpaces: FaEraser,
  removeNewlines: FaFilter,
  removeDuplicates: FaSort,
  trimWhitespace: FaTrashAlt,

  // 编码转换
  toBase64: FaLock,
  fromBase64: FaUnlock,
  toUrlEncode: FaGlobe,
  fromUrlEncode: FaNetworkWired,

  // 特殊格式
  toSlug: FaLink,
  toHashtag: FaHashtag,
  toMention: FaAt,
  toCodeBlock: FaCode,

  // 智能处理
  autoFormat: FaMagic,
  normalizeText: FaCog,
  fixCommonErrors: FaWrench,
  enhanceReadability: FaEye,
};

// 功能按钮分组（用于细微视觉区分，但整体保持 slate 调性）
export const FUNCTION_COLORS = {
  // 统一使用 slate 风格，保留 key 以维持原有 API
  uppercase: '',
  lowercase: '',
  firstUpper: '',
  firstLower: '',
  sentenceCase: '',
  titleCase: '',
  smartCase: '',
  alternatingCase: '',
  spongebobCase: '',
  leetspeak: '',
  spaceToUnderscore: '',
  underscoreToCamel: '',
  camelToUnderscore: '',
  camelToSpace: '',
  spaceToDash: '',
  underscoreToDash: '',
  dashToUnderscore: '',
  underscoreToSpace: '',
  underscoreToDot: '',
  dotToUnderscore: '',
  spaceToNewline: '',
  newlineToSpace: '',
  singleLine: '',
  properLineBreaks: '',
  newlineToComma: '',
  removeSymbols: '',
  removeSpaces: '',
  removeNewlines: '',
  removeDuplicates: '',
  trimWhitespace: '',
  toBase64: '',
  fromBase64: '',
  toUrlEncode: '',
  fromUrlEncode: '',
  toSlug: '',
  toHashtag: '',
  toMention: '',
  toCodeBlock: '',
  autoFormat: '',
  normalizeText: '',
  fixCommonErrors: '',
  enhanceReadability: '',
};

export function getCaseConverterText(isEnglish: boolean) {
  return {
    title: isEnglish ? 'Case Converter' : '字母大小写转换',
    subtitle: isEnglish ? 'Convert text case formats easily' : '轻松转换文本大小写格式',
    inputPlaceholder: isEnglish ? 'Paste your text here...' : '请把你需要转换的内容粘贴在这里',
    outputLabel: isEnglish ? 'Result:' : '新文本框显示结果：',
    originalOutput: isEnglish ? 'No' : '否',
    addToDict: isEnglish ? 'Add original to dictionary:' : '添加原样输出词库：',
    copy: isEnglish ? 'Copy' : '复制',
    cut: isEnglish ? 'Cut' : '剪切',
    clear: isEnglish ? 'Clear' : '清空',
    backToHome: isEnglish ? 'Back to Home' : '返回首页',
    language: isEnglish ? '中文' : 'English',

    // 转换功能
    functions: {
      // 基础大小写转换
      uppercase: isEnglish ? 'UPPERCASE' : '全大写',
      lowercase: isEnglish ? 'lowercase' : '全小写',
      firstUpper: isEnglish ? 'First Letter Upper' : '首字母大写',
      firstLower: isEnglish ? 'first letter lower' : '首字母小写',
      sentenceCase: isEnglish ? 'Sentence case' : '句子首字母大写',
      titleCase: isEnglish ? 'Title Case' : '标题大小写',

      // 智能转换
      smartCase: isEnglish ? 'Smart Case' : '智能大小写',
      alternatingCase: isEnglish ? 'aLtErNaTiNg' : '交替大小写',
      spongebobCase: isEnglish ? 'SpOnGeBoB' : '海绵宝宝体',
      leetspeak: isEnglish ? 'L33t5p34k' : '黑客体',

      // 分隔符转换
      spaceToUnderscore: isEnglish ? 'Space → Underscore' : '空格→下划线',
      underscoreToCamel: isEnglish ? 'Underscore & Space → Camel' : '下划线&空格→驼峰',
      camelToUnderscore: isEnglish ? 'Camel → Underscore' : '驼峰→下划线',
      camelToSpace: isEnglish ? 'Camel → Space' : '驼峰→空格',
      spaceToDash: isEnglish ? 'Space → Dash' : '空格→中横线',
      underscoreToDash: isEnglish ? 'Underscore → Dash' : '下划线→中横线',
      dashToUnderscore: isEnglish ? 'Dash → Underscore' : '中横线→下划线',
      underscoreToSpace: isEnglish ? 'Underscore → Space' : '下划线→空格',
      underscoreToDot: isEnglish ? 'Underscore → Dot' : '下划线→小数点',
      dotToUnderscore: isEnglish ? 'Dot → Underscore' : '小数点→下划线',

      // 格式转换
      spaceToNewline: isEnglish ? 'Space → Newline' : '空格→换行',
      newlineToSpace: isEnglish ? 'Newline → Space' : '换行→空格',
      singleLine: isEnglish ? 'Single Line' : '单行化',
      properLineBreaks: isEnglish ? 'Proper Line Breaks' : '规范换行',
      newlineToComma: isEnglish ? 'Newline → Comma' : '换行→逗号',

      // 清理功能
      removeSymbols: isEnglish ? 'Remove Symbols' : '清除符号',
      removeSpaces: isEnglish ? 'Remove Spaces' : '清除空格',
      removeNewlines: isEnglish ? 'Remove Newlines' : '清除换行',
      removeDuplicates: isEnglish ? 'Remove Duplicates' : '清除重复',
      trimWhitespace: isEnglish ? 'Trim Whitespace' : '修剪空白',

      // 编码转换
      toBase64: isEnglish ? 'To Base64' : '转Base64',
      fromBase64: isEnglish ? 'From Base64' : '从Base64',
      toUrlEncode: isEnglish ? 'URL Encode' : 'URL编码',
      fromUrlEncode: isEnglish ? 'URL Decode' : 'URL解码',

      // 特殊格式
      toSlug: isEnglish ? 'To Slug' : '转Slug',
      toHashtag: isEnglish ? 'To Hashtag' : '转话题标签',
      toMention: isEnglish ? 'To Mention' : '转提及格式',
      toCodeBlock: isEnglish ? 'To Code Block' : '转代码块',

      // 智能处理
      autoFormat: isEnglish ? 'Auto Format' : '自动格式化',
      normalizeText: isEnglish ? 'Normalize Text' : '文本标准化',
      fixCommonErrors: isEnglish ? 'Fix Common Errors' : '修复常见错误',
      enhanceReadability: isEnglish ? 'Enhance Readability' : '提升可读性',
    },

    // 提示信息
    tips: {
      firstLetterTip: isEnglish ? 'First letter uppercase only works when there is a space before the English word' : '首字母转大写仅在英文单词前有空格的情况下才有效',
      sentenceTip: isEnglish ? 'Sentence case only works for the first word after symbols ".!?:"' : '每句首字母大写仅在符号".!?:"后的第一个单词有效',
      titleTip: isEnglish ? 'Title case currently has limited uppercase abbreviation dictionary, feedback is welcome' : '标题大小写目前的全大写缩写词库还比较少，大家可以反馈提交',
      smartCaseTip: isEnglish ? 'Smart case automatically detects and applies appropriate case based on context' : '智能大小写会根据上下文自动检测并应用合适的大小写',
      autoFormatTip: isEnglish ? 'Auto format intelligently formats text based on content type and structure' : '自动格式化会根据内容类型和结构智能格式化文本',
      copied: isEnglish ? 'Copied to clipboard!' : '已复制到剪贴板！',
      cleared: isEnglish ? 'Text cleared!' : '文本已清空！',
    },

    // 功能说明和代码示例
    functionDetails: {
      uppercase: {
        description: isEnglish ? 'Convert all characters to uppercase' : '将所有字符转换为大写',
        code: 'text.toUpperCase()',
        example: isEnglish ? 'hello → HELLO' : 'hello → HELLO',
      },
      lowercase: {
        description: isEnglish ? 'Convert all characters to lowercase' : '将所有字符转换为小写',
        code: 'text.toLowerCase()',
        example: isEnglish ? 'HELLO → hello' : 'HELLO → hello',
      },
      firstUpper: {
        description: isEnglish ? 'Capitalize first letter of each word' : '每个单词首字母大写',
        code: 'text.replace(/\\b\\w/g, char => char.toUpperCase())',
        example: isEnglish ? 'hello world → Hello World' : 'hello world → Hello World',
      },
      firstLower: {
        description: isEnglish ? 'Lowercase first letter of each word' : '每个单词首字母小写',
        code: 'text.replace(/\\b\\w/g, char => char.toLowerCase())',
        example: isEnglish ? 'Hello World → hello world' : 'Hello World → hello world',
      },
      sentenceCase: {
        description: isEnglish ? 'Capitalize first letter after sentence endings' : '句子结尾后首字母大写',
        code: 'text.toLowerCase().replace(/(^|\\.\\s+|!\\s+|\\?\\s+)\\w/g, match => match.toUpperCase())',
        example: isEnglish ? 'hello. world! → Hello. World!' : 'hello. world! → Hello. World!',
      },
      titleCase: {
        description: isEnglish ? 'Title case with minor words in lowercase' : '标题大小写，小词保持小写',
        code: 'Complex logic with minor words dictionary',
        example: isEnglish ? 'the quick brown fox → The Quick Brown Fox' : 'the quick brown fox → The Quick Brown Fox',
      },
      smartCase: {
        description: isEnglish ? 'Smart case detection based on context' : '基于上下文的智能大小写检测',
        code: 'Detect abbreviations, proper nouns, and apply appropriate case',
        example: isEnglish ? 'USA hello → USA Hello' : 'USA hello → USA Hello',
      },
      alternatingCase: {
        description: isEnglish ? 'Alternate between upper and lowercase' : '交替大小写',
        code: 'text.split("").map((char, i) => i % 2 === 0 ? char.toLowerCase() : char.toUpperCase()).join("")',
        example: isEnglish ? 'hello → hElLo' : 'hello → hElLo',
      },
      spongebobCase: {
        description: isEnglish ? 'Spongebob meme case (alternating)' : '海绵宝宝体（交替大小写）',
        code: 'Same as alternating case',
        example: isEnglish ? 'hello → hElLo' : 'hello → hElLo',
      },
      leetspeak: {
        description: isEnglish ? 'Convert to leetspeak (1337)' : '转换为黑客体（1337）',
        code: 'Replace letters with numbers: a→4, e→3, i→1, o→0, s→5',
        example: isEnglish ? 'hello → h3ll0' : 'hello → h3ll0',
      },
      spaceToUnderscore: {
        description: isEnglish ? 'Replace spaces with underscores' : '空格替换为下划线',
        code: 'text.replace(/\\s+/g, "_")',
        example: isEnglish ? 'hello world → hello_world' : 'hello world → hello_world',
      },
      underscoreToCamel: {
        description: isEnglish ? 'Convert underscore to camelCase' : '下划线转换为驼峰命名',
        code: 'text.replace(/[_\\s]+(.)/g, (_, char) => char.toUpperCase())',
        example: isEnglish ? 'hello_world → helloWorld' : 'hello_world → helloWorld',
      },
      camelToUnderscore: {
        description: isEnglish ? 'Convert camelCase to underscore' : '驼峰命名转换为下划线',
        code: 'text.replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "")',
        example: isEnglish ? 'helloWorld → hello_world' : 'helloWorld → hello_world',
      },
      camelToSpace: {
        description: isEnglish ? 'Convert camelCase to space separated' : '驼峰命名转换为空格分隔',
        code: 'text.replace(/([A-Z])/g, " $1").replace(/^ /, "")',
        example: isEnglish ? 'helloWorld → hello World' : 'helloWorld → hello World',
      },
      spaceToDash: {
        description: isEnglish ? 'Replace spaces with dashes' : '空格替换为中横线',
        code: 'text.replace(/\\s+/g, "-")',
        example: isEnglish ? 'hello world → hello-world' : 'hello world → hello-world',
      },
      underscoreToDash: {
        description: isEnglish ? 'Replace underscores with dashes' : '下划线替换为中横线',
        code: 'text.replace(/_/g, "-")',
        example: isEnglish ? 'hello_world → hello-world' : 'hello_world → hello-world',
      },
      dashToUnderscore: {
        description: isEnglish ? 'Replace dashes with underscores' : '中横线替换为下划线',
        code: 'text.replace(/-/g, "_")',
        example: isEnglish ? 'hello-world → hello_world' : 'hello-world → hello_world',
      },
      underscoreToSpace: {
        description: isEnglish ? 'Replace underscores with spaces' : '下划线替换为空格',
        code: 'text.replace(/_/g, " ")',
        example: isEnglish ? 'hello_world → hello world' : 'hello_world → hello world',
      },
      underscoreToDot: {
        description: isEnglish ? 'Replace underscores with dots' : '下划线替换为小数点',
        code: 'text.replace(/_/g, ".")',
        example: isEnglish ? 'hello_world → hello.world' : 'hello_world → hello.world',
      },
      dotToUnderscore: {
        description: isEnglish ? 'Replace dots with underscores' : '小数点替换为下划线',
        code: 'text.replace(/\\./g, "_")',
        example: isEnglish ? 'hello.world → hello_world' : 'hello.world → hello_world',
      },
      spaceToNewline: {
        description: isEnglish ? 'Replace spaces with newlines' : '空格替换为换行',
        code: 'text.replace(/\\s+/g, "\\n")',
        example: isEnglish ? 'hello world → hello\\nworld' : 'hello world → hello\\nworld',
      },
      newlineToSpace: {
        description: isEnglish ? 'Replace newlines with spaces' : '换行替换为空格',
        code: 'text.replace(/\\n+/g, " ")',
        example: isEnglish ? 'hello\\nworld → hello world' : 'hello\\nworld → hello world',
      },
      singleLine: {
        description: isEnglish ? 'Convert to single line' : '转换为单行',
        code: 'text.replace(/\\n+/g, " ").replace(/\\s+/g, " ")',
        example: isEnglish ? 'hello\\nworld → hello world' : 'hello\\nworld → hello world',
      },
      properLineBreaks: {
        description: isEnglish ? 'Normalize line breaks' : '规范化换行',
        code: 'text.replace(/\\n{3,}/g, "\\n\\n").replace(/\\s+$/gm, "")',
        example: isEnglish ? 'Multiple\\n\\n\\nbreaks → Multiple\\n\\nbreaks' : 'Multiple\\n\\n\\nbreaks → Multiple\\n\\nbreaks',
      },
      newlineToComma: {
        description: isEnglish ? 'Convert newlines to comma-separated values' : '将换行转换为逗号分隔值',
        code: 'text.split("\\\\n").filter(line => line.trim()).join(",")',
        example: isEnglish
          ? 'chatgpt-4o-latest\ngpt-4o\ngpt-4o-2024-05-13 → chatgpt-4o-latest,gpt-4o,gpt-4o-2024-05-13'
          : 'chatgpt-4o-latest\ngpt-4o\ngpt-4o-2024-05-13 → chatgpt-4o-latest,gpt-4o,gpt-4o-2024-05-13',
      },
      removeSymbols: {
        description: isEnglish ? 'Remove all symbols except letters, numbers, and spaces' : '移除除字母、数字、空格外的所有符号',
        code: 'text.replace(/[^\\w\\s]/g, "")',
        example: isEnglish ? 'hello@world! → hello world' : 'hello@world! → hello world',
      },
      removeSpaces: {
        description: isEnglish ? 'Remove all spaces' : '移除所有空格',
        code: 'text.replace(/\\s+/g, "")',
        example: isEnglish ? 'hello world → helloworld' : 'hello world → helloworld',
      },
      removeNewlines: {
        description: isEnglish ? 'Remove all newlines' : '移除所有换行',
        code: 'text.replace(/\\n+/g, "")',
        example: isEnglish ? 'hello\\nworld → helloworld' : 'hello\\nworld → helloworld',
      },
      removeDuplicates: {
        description: isEnglish ? 'Remove duplicate lines' : '移除重复行',
        code: '[...new Set(text.split("\\n"))].join("\\n")',
        example: isEnglish ? 'hello\\nworld\\nhello → hello\\nworld' : 'hello\\nworld\\nhello → hello\\nworld',
      },
      trimWhitespace: {
        description: isEnglish ? 'Trim whitespace from each line' : '修剪每行的空白',
        code: 'text.split("\\n").map(line => line.trim()).join("\\n")',
        example: isEnglish ? '  hello  \\n  world  → hello\\nworld' : '  hello  \\n  world  → hello\\nworld',
      },
      toBase64: {
        description: isEnglish ? 'Encode text to Base64' : '将文本编码为Base64',
        code: 'btoa(unescape(encodeURIComponent(text)))',
        example: isEnglish ? 'hello → aGVsbG8=' : 'hello → aGVsbG8=',
      },
      fromBase64: {
        description: isEnglish ? 'Decode text from Base64' : '从Base64解码文本',
        code: 'decodeURIComponent(escape(atob(text)))',
        example: isEnglish ? 'aGVsbG8= → hello' : 'aGVsbG8= → hello',
      },
      toUrlEncode: {
        description: isEnglish ? 'URL encode text' : 'URL编码文本',
        code: 'encodeURIComponent(text)',
        example: isEnglish ? 'hello world → hello%20world' : 'hello world → hello%20world',
      },
      fromUrlEncode: {
        description: isEnglish ? 'URL decode text' : 'URL解码文本',
        code: 'decodeURIComponent(text)',
        example: isEnglish ? 'hello%20world → hello world' : 'hello%20world → hello world',
      },
      toSlug: {
        description: isEnglish ? 'Convert to URL-friendly slug' : '转换为URL友好的slug',
        code: 'text.toLowerCase().replace(/[^\\w\\s-]/g, "").replace(/[\\s_-]+/g, "-")',
        example: isEnglish ? 'Hello World! → hello-world' : 'Hello World! → hello-world',
      },
      toHashtag: {
        description: isEnglish ? 'Convert words to hashtags' : '将单词转换为话题标签',
        code: 'text.split(/\\s+/).map(word => word.startsWith("#") ? word : `#${word}`).join(" ")',
        example: isEnglish ? 'hello world → #hello #world' : 'hello world → #hello #world',
      },
      toMention: {
        description: isEnglish ? 'Convert words to mentions' : '将单词转换为提及格式',
        code: 'text.split(/\\s+/).map(word => word.startsWith("@") ? word : `@${word}`).join(" ")',
        example: isEnglish ? 'hello world → @hello @world' : 'hello world → @hello @world',
      },
      toCodeBlock: {
        description: isEnglish ? 'Wrap text in code block' : '将文本包装在代码块中',
        code: '`\\`\\`\\`\\n${text}\\n\\`\\`\\``',
        example: isEnglish ? 'hello → ```\\nhello\\n```' : 'hello → ```\\nhello\\n```',
      },
      autoFormat: {
        description: isEnglish ? 'Intelligently format text based on content type' : '根据内容类型智能格式化文本',
        code: 'Detect JSON, code, lists and apply appropriate formatting',
        example: isEnglish ? 'JSON: {"a":1} → {\\n  "a": 1\\n}' : 'JSON: {"a":1} → {\\n  "a": 1\\n}',
      },
      normalizeText: {
        description: isEnglish ? 'Normalize text format (line endings, spaces)' : '标准化文本格式（换行符、空格）',
        code: 'Unify line endings, normalize spaces, trim whitespace',
        example: isEnglish ? 'Mixed\\r\\nline\\rendings → Unified\\nline\\nendings' : 'Mixed\\r\\nline\\rendings → Unified\\nline\\nendings',
      },
      fixCommonErrors: {
        description: isEnglish ? 'Fix common text formatting errors' : '修复常见文本格式错误',
        code: 'Fix punctuation spacing, multiple spaces, empty lines',
        example: isEnglish ? 'hello ,world ! → hello, world!' : 'hello ,world ! → hello, world!',
      },
      enhanceReadability: {
        description: isEnglish ? 'Enhance text readability' : '提升文本可读性',
        code: 'Capitalize sentences, normalize spacing, improve structure',
        example: isEnglish ? 'hello world. → Hello world.' : 'hello world. → Hello world.',
      },
    },
  };
}
