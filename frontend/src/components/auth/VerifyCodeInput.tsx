import React, { useRef, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';

interface VerifyCodeInputProps {
  length?: number;
  onComplete: (code: string) => void;
  loading?: boolean;
  error?: string;
  inputClassName?: string; // 新增
}

// 焦点环 = sky-600（与 studioTheme 的 sky 轻装饰同族），不再用别人家的 indigo 十六进制。
const FOCUS_RING = '#0284c7';

const BOX_STYLE =
  'w-10 h-12 sm:w-14 sm:h-16 mx-0.5 sm:mx-1 rounded-2xl border-2 border-slate-400 bg-white text-slate-700 text-lg sm:text-3xl text-center font-mono font-bold focus:outline-none focus:ring-2 focus:ring-slate-400 focus:border-slate-500 placeholder-slate-200 transition-all duration-150 flex-1 min-w-0 shadow-none';

export const VerifyCodeInput: React.FC<VerifyCodeInputProps> = ({
  length = 8,
  onComplete,
  loading,
  error,
  inputClassName = '', // 新增
}) => {
  const [values, setValues] = useState<string[]>(Array(length).fill(''));
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const reducedMotion = useReducedMotion();
  // 焦点高亮：颜色与阴影保留，缩放只在未开减弱动效时给。
  const focusRing = { boxShadow: `0 0 0 3px ${FOCUS_RING}`, borderColor: FOCUS_RING };

  // 自动提交
  useEffect(() => {
    if (values.every((v) => v.length === 1)) {
      onComplete(values.join(''));
    }
    // eslint-disable-next-line
  }, [values]);

  // 粘贴事件优化：支持任意输入框粘贴，自动分配
  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>, idx: number) => {
    const paste = e.clipboardData.getData('text').replace(/\s/g, '').slice(0, length);
    if (/^[a-zA-Z0-9]{1,8}$/.test(paste)) {
      const chars = paste.split('');
      setValues(prev => {
        const arr = [...prev];
        for (let i = 0; i < chars.length && idx + i < length; i++) {
          arr[idx + i] = chars[i];
        }
        return arr;
      });
    }
    e.preventDefault();
  };

  // 输入事件
  const handleChange = (idx: number, val: string) => {
    if (!val) {
      setValues((prev) => {
        const arr = [...prev];
        arr[idx] = '';
        return arr;
      });
      return;
    }
    const v = val.replace(/[^a-zA-Z0-9]/g, '').slice(0, 1);
    setValues((prev) => {
      const arr = [...prev];
      arr[idx] = v;
      return arr;
    });
    // 跳到下一个
    if (v && idx < length - 1) {
      inputsRef.current[idx + 1]?.focus();
    }
  };

  // 退格事件
  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (values[idx]) {
        setValues((prev) => {
          const arr = [...prev];
          arr[idx] = '';
          return arr;
        });
      } else if (idx > 0) {
        inputsRef.current[idx - 1]?.focus();
        setValues((prev) => {
          const arr = [...prev];
          arr[idx - 1] = '';
          return arr;
        });
      }
    }
  };

  return (
    <div className="flex flex-col items-center">
      <div className="flex justify-center mb-4 w-full max-w-md gap-1 sm:gap-2">
        {Array.from({ length }).map((_, idx) => (
          <motion.input
            key={idx}
            ref={el => { inputsRef.current[idx] = el; }}
            type="text"
            inputMode="text"
            autoComplete="one-time-code"
            maxLength={1}
            className={BOX_STYLE + (error ? ' border-rose-400' : '') + ' ' + inputClassName}
            value={values[idx]}
            onChange={(e) => handleChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            onPaste={(e) => handlePaste(e, idx)}
            disabled={loading}
            style={{ transition: 'box-shadow 0.2s, border-color 0.2s' }}
            initial={reducedMotion ? false : { scale: 0.92, opacity: 0 }}
            animate={{ scale: reducedMotion || !values[idx] ? 1 : 1.08, opacity: 1, boxShadow: inputsRef.current[idx] === document.activeElement ? `0 0 0 2px ${FOCUS_RING}` : undefined, borderColor: inputsRef.current[idx] === document.activeElement ? FOCUS_RING : undefined }}
            whileFocus={reducedMotion ? focusRing : { ...focusRing, scale: 1.13 }}
            exit={{ scale: 0.92, opacity: 0 }}
            transition={{ duration: 0.18, delay: idx * 0.03 }}
          />
        ))}
      </div>
      <AnimatePresence>
        {error && (
          <motion.div
            role="alert"
            className="text-rose-600 text-xs text-center mb-1"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.2 }}
          >
            {error}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default VerifyCodeInput; 