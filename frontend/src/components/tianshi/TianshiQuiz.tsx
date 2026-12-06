import React, { useCallback, useEffect, useMemo } from 'react';
import { motion } from 'framer-motion';
import { FaChevronLeft, FaChevronRight, FaCompass, FaFlagCheckered, FaKeyboard } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import type { PublicTianshiItem, TianshiMode } from '../../api/tianshi';
import { InfoBadge, studioPrimaryButtonClassName, studioSecondaryButtonClassName } from '../studioTheme';
import { TianshiRule, tianshiSunkClassName, tianshiSerifFont } from './theme';

export interface TianshiQuizProps {
  items: PublicTianshiItem[];
  index: number;
  answers: Record<string, string>;
  busy: boolean;
  mode: TianshiMode | 'retest';
  resumeHint: boolean;
  retestTargets?: number;
  retestRepeats?: number;
  onSelect: (itemId: string, optionId: string) => void;
  onGoTo: (index: number) => void;
  onSubmit: () => void;
}

const DOMAIN_LABEL: Record<string, string> = {
  D1: '历法之基',
  D2: '二十四节气',
  D3: '月相与潮汐',
  D4: '时辰与纪年',
  D5: '观象与生活',
};

const DOMAIN_TONE: Record<string, 'slate' | 'sky' | 'emerald' | 'amber' | 'rose'> = {
  D1: 'sky',
  D2: 'emerald',
  D3: 'slate',
  D4: 'amber',
  D5: 'rose',
};

const DIFFICULTY_LABEL = ['', '识记', '理解', '辨析'];

/**
 * 答题视图：题面、选项、答题卡与键盘快捷键。
 *
 * 快捷键只在焦点不落在输入控件时生效——知识库里可能开着输入框，不能把数字键抢走。
 * 不作答也可以跳题，交卷时只提交已作答的题（判分端本来也只认会话里抽到的题）。
 */
export function TianshiQuiz({
  items,
  index,
  answers,
  busy,
  mode,
  resumeHint,
  retestTargets = 0,
  retestRepeats = 0,
  onSelect,
  onGoTo,
  onSubmit,
}: TianshiQuizProps) {
  const currentItem = items[index];
  const answeredCount = Object.keys(answers).length;
  const progress = items.length ? Math.round((answeredCount / items.length) * 100) : 0;
  const currentAnswer = currentItem ? answers[currentItem.id] : undefined;
  const isLast = index === items.length - 1;

  const goNext = useCallback(() => {
    if (index < items.length - 1) onGoTo(index + 1);
    else onSubmit();
  }, [index, items.length, onGoTo, onSubmit]);

  const goPrevious = useCallback(() => {
    if (index > 0) onGoTo(index - 1);
  }, [index, onGoTo]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (busy || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrevious();
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (currentAnswer) goNext();
        return;
      }
      if (event.key === 'Enter') {
        if (currentAnswer) {
          event.preventDefault();
          goNext();
        }
        return;
      }
      const digit = Number(event.key);
      if (Number.isInteger(digit) && digit >= 1 && digit <= (currentItem?.options.length || 0)) {
        event.preventDefault();
        const option = currentItem?.options[digit - 1];
        if (option) onSelect(currentItem.id, option.id);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, currentAnswer, currentItem, goNext, goPrevious, onSelect]);

  const batch = useMemo(() => {
    const batchIndex = Math.floor(index / 10);
    return { label: `第 ${batchIndex + 1} / ${Math.max(1, Math.ceil(items.length / 10))} 批`, batchIndex };
  }, [index, items.length]);

  if (!currentItem) return null;

  return (
    <div className="space-y-5">
      {resumeHint && (
        <div className="rounded-2xl border-l-2 border-sky-300 bg-sky-50/70 px-4 py-2.5 text-xs leading-5 text-sky-700">
          已恢复到上次作答的位置。
        </div>
      )}
      {mode === 'retest' && (
        <div className="rounded-2xl border-l-2 border-amber-300 bg-amber-50/70 px-4 py-2.5 text-xs leading-5 text-amber-800">
          变式复测：针对上一份卷子命中的 {retestTargets} 条误解重新出题。
          {retestRepeats > 0 && `其中 ${retestRepeats} 道因暂无变式题而沿用原题，已在报告里标注。`}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <InfoBadge tone={DOMAIN_TONE[currentItem.domain] || 'slate'}>
            {DOMAIN_LABEL[currentItem.domain] || currentItem.domain}
          </InfoBadge>
          <span className="text-[11px] font-medium text-slate-500">{DIFFICULTY_LABEL[currentItem.difficulty]}</span>
          <span className="text-[11px] text-slate-400">{batch.label}</span>
        </div>
        <span className="text-[11px] font-medium text-slate-500">
          已答 {answeredCount} / {items.length}
        </span>
      </div>

      <div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-slate-200/80">
          <motion.div
            className="h-full rounded-full bg-rose-700"
            initial={false}
            animate={{ width: `${progress}%` }}
            transition={{ duration: 0.3 }}
          />
        </div>
        <div className="mt-1.5 flex justify-between text-[10px] text-slate-400">
          <span>
            第 {index + 1} 题 · 共 {items.length} 题
          </span>
          <span>交卷后统一诊断，作答时不会立刻判对错</span>
        </div>
      </div>

      <TianshiRule />

      <h3
        className="break-words text-lg font-semibold leading-8 text-slate-900 sm:text-xl"
        style={{ fontFamily: tianshiSerifFont }}
      >
        {currentItem.stem}
      </h3>

      <div className="space-y-2.5" role="group" aria-label="选项">
        {currentItem.options.map((option, optionIndex) => {
          const selected = currentAnswer === option.id;
          return (
            <motion.button
              key={option.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(currentItem.id, option.id)}
              whileTap={{ scale: 0.995 }}
              className={cn(
                'flex w-full items-start gap-3 rounded-2xl border px-4 py-3 text-left text-sm transition',
                selected
                  ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                  : 'border-slate-200 bg-white/85 text-slate-700 hover:border-slate-400 hover:bg-white',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-2xl border text-[11px] font-semibold',
                  selected ? 'border-white/50 text-white' : 'border-slate-300 text-slate-500',
                )}
                style={{ fontFamily: tianshiSerifFont }}
              >
                {option.id}
              </span>
              <span className="min-w-0 break-words leading-6">{option.text}</span>
              <kbd
                className={cn(
                  'mt-0.5 ml-auto hidden shrink-0 rounded-2xl border px-1.5 py-0.5 text-[10px] font-semibold sm:block',
                  selected ? 'border-white/30 text-slate-300' : 'border-slate-200 text-slate-400',
                )}
              >
                {optionIndex + 1}
              </kbd>
            </motion.button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          className={studioSecondaryButtonClassName}
          onClick={goPrevious}
          disabled={index === 0 || busy}
        >
          <FaChevronLeft className="h-3 w-3" />
          上一题
        </button>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={studioSecondaryButtonClassName}
            onClick={onSubmit}
            disabled={busy || answeredCount === 0}
          >
            <FaFlagCheckered className="h-3 w-3" />
            提前交卷
          </button>
          {isLast ? (
            <button
              type="button"
              className={studioPrimaryButtonClassName}
              onClick={onSubmit}
              disabled={busy || !currentAnswer}
            >
              {busy ? '正在诊断…' : '提交诊断'}
              <FaCompass className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              className={studioPrimaryButtonClassName}
              onClick={goNext}
              disabled={busy || !currentAnswer}
            >
              下一题
              <FaChevronRight className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className={cn(tianshiSunkClassName, 'p-4')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-semibold tracking-[0.2em] text-slate-400">答题卡</p>
          {/* 触屏设备上没有键盘可按键，这条提示只在有物理键盘的宽屏出现。 */}
          <span className="hidden items-center gap-1.5 text-[10px] text-slate-400 sm:inline-flex">
            <FaKeyboard className="h-2.5 w-2.5" />
            数字键选项 · ← → 翻页 · Enter 下一题
          </span>
        </div>
        <div className="mt-3 grid grid-cols-8 gap-1.5 sm:grid-cols-10 lg:grid-cols-12">
          {items.map((item, itemIndex) => {
            const answered = Boolean(answers[item.id]);
            const isCurrent = itemIndex === index;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onGoTo(itemIndex)}
                aria-label={`第 ${itemIndex + 1} 题${answered ? '，已作答' : '，未作答'}`}
                aria-current={isCurrent ? 'step' : undefined}
                className={cn(
                  'flex h-7 items-center justify-center rounded-2xl border text-[11px] font-semibold transition',
                  isCurrent
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : answered
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:border-emerald-400'
                      : 'border-slate-200 bg-white text-slate-400 hover:border-slate-400 hover:text-slate-600',
                )}
              >
                {itemIndex + 1}
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[10px] leading-4 text-slate-400">
          可以任意跳题；未作答的题不判错，也不会被算进报告的正确率。
        </p>
      </div>
    </div>
  );
}

export default TianshiQuiz;
