import React, { useEffect, useMemo, useState } from 'react';
import { FaBookOpen, FaSearch, FaTimes } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { getBackendErrorMessage } from '../../utils/backendError';
import { tianshiApi, type TianshiCardSummary } from '../../api/tianshi';
import { StudioErrorNote, StudioLoadingState } from '../studioFeedback';
import { studioFieldClassName, studioSecondaryButtonClassName } from '../studioTheme';
import {
  tianshiChipActiveClassName,
  tianshiChipClassName,
  tianshiChipIdleClassName,
  tianshiPaperClassName,
  tianshiSerifFont,
  tianshiSunkClassName,
} from './theme';

export interface KnowledgeLibraryProps {
  /** 当前正在看的卡片（用于高亮）。 */
  activeCardId?: string | null;
  /** 打开卡片：由页面统一渲染知识卡面板（正文、动画、追问都在那里）。 */
  onOpenCard: (cardId: string) => void;
}

type AnimationFilter = 'all' | 'moon' | 'solar-ring' | 'gnomon' | 'dipper' | 'none';

const FILTER_OPTIONS: Array<{ id: AnimationFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'moon', label: '月相' },
  { id: 'solar-ring', label: '节气' },
  { id: 'gnomon', label: '圭表' },
  { id: 'dipper', label: '北斗' },
  { id: 'none', label: '基础' },
];

const ANIMATION_BADGE: Record<Exclude<AnimationFilter, 'all'>, { label: string; className: string }> = {
  moon: { label: '月相动画', className: 'border-sky-200 bg-sky-50 text-sky-700' },
  'solar-ring': { label: '节气环动画', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  gnomon: { label: '圭表动画', className: 'border-amber-200 bg-amber-50 text-amber-800' },
  dipper: { label: '北斗动画', className: 'border-rose-200 bg-rose-50 text-rose-700' },
  none: { label: '图文精讲', className: 'border-slate-200 bg-slate-50 text-slate-600' },
};

function cardFilterKey(card: TianshiCardSummary): Exclude<AnimationFilter, 'all'> {
  return card.animation ?? 'none';
}

/**
 * 知识库：十六张知识卡的目录。
 *
 * 只取标题与摘要——正文、动画参数与 AI 追问上下文都由补救接口在打开时现算，
 * 这样知识库本身不会变成第二份会过期的文案。
 */
export function KnowledgeLibrary({ activeCardId, onOpenCard }: KnowledgeLibraryProps) {
  const [cards, setCards] = useState<TianshiCardSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [animFilter, setAnimFilter] = useState<AnimationFilter>('all');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const items = await tianshiApi.getCards();
        if (!cancelled) setCards(items);
      } catch (err) {
        if (!cancelled) setError(getBackendErrorMessage(err, '知识库暂时读取不到，稍后再试'));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const categoryCounts = useMemo(() => {
    const counts: Record<AnimationFilter, number> = {
      all: cards?.length ?? 0,
      moon: 0,
      'solar-ring': 0,
      gnomon: 0,
      dipper: 0,
      none: 0,
    };
    if (!cards) return counts;
    for (const card of cards) {
      counts[cardFilterKey(card)] += 1;
    }
    return counts;
  }, [cards]);

  const visibleFilterOptions = useMemo(
    () => FILTER_OPTIONS.filter((option) => option.id === 'all' || categoryCounts[option.id] > 0),
    [categoryCounts],
  );

  const filtered = useMemo(() => {
    if (!cards) return [];
    const keyword = query.trim().toLowerCase();
    return cards.filter((card) => {
      if (animFilter !== 'all' && cardFilterKey(card) !== animFilter) return false;
      if (!keyword) return true;
      return (
        card.title.toLowerCase().includes(keyword) ||
        card.summary.toLowerCase().includes(keyword) ||
        card.id.toLowerCase().includes(keyword)
      );
    });
  }, [animFilter, cards, query]);

  if (error) return <StudioErrorNote>{error}</StudioErrorNote>;
  if (!cards) return <StudioLoadingState text="正在整理知识卡…" minHeightClassName="min-h-[180px]" />;

  const hasFilters = Boolean(query.trim()) || animFilter !== 'all';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-[13px] text-slate-600">
          <FaBookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="tabular-nums">
            共 {cards.length} 张知识卡 · 每张都对应一组真实误解
          </span>
        </div>
        <label className="relative flex min-w-0 flex-1 items-center sm:max-w-xs">
          <FaSearch className="pointer-events-none absolute left-3 h-3 w-3 text-slate-400" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜关键词，如「闰月」「潮汐」"
            aria-label="搜索知识卡"
            className={cn(studioFieldClassName, 'py-2 pl-8', query && 'pr-9')}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空搜索"
              className="absolute right-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <FaTimes className="h-3 w-3" aria-hidden />
            </button>
          )}
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按动画类型筛选">
          {visibleFilterOptions.map((option) => {
            const selected = animFilter === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setAnimFilter(option.id)}
                className={cn(
                  tianshiChipClassName,
                  'min-h-8 px-3 py-1.5 text-xs',
                  selected ? tianshiChipActiveClassName : tianshiChipIdleClassName,
                )}
              >
                <span>{option.label}</span>
                <span className={cn('tabular-nums', selected ? 'text-slate-300' : 'text-slate-400')}>
                  {categoryCounts[option.id]}
                </span>
              </button>
            );
          })}
        </div>
        <span className="shrink-0 text-xs text-slate-500 tabular-nums">
          显示 {filtered.length} / {cards.length} 张
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className={cn(tianshiSunkClassName, 'flex flex-col items-center gap-3 px-4 py-8 text-center text-sm text-slate-500')}>
          <p>没有匹配的知识卡。换一个关键词，或重置筛选查看全部。</p>
          {hasFilters && (
            <button
              type="button"
              className={studioSecondaryButtonClassName}
              onClick={() => {
                setQuery('');
                setAnimFilter('all');
              }}
            >
              重置筛选
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2">
          {filtered.map((card) => {
            const active = activeCardId === card.id;
            const badge = ANIMATION_BADGE[cardFilterKey(card)];
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onOpenCard(card.id)}
                aria-pressed={active}
                className={cn(
                  tianshiPaperClassName,
                  'group flex min-h-[7.5rem] flex-col items-start gap-2.5 p-4 text-left transition hover:border-slate-400 sm:p-5',
                  active && 'border-slate-900 ring-1 ring-slate-900',
                )}
              >
                <div className="flex w-full flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold tracking-[0.16em] text-slate-500">{card.id}</span>
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                        badge.className,
                      )}
                    >
                      {badge.label}
                    </span>
                  </span>
                  {active && (
                    <span className="inline-flex shrink-0 items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                      正在查看
                    </span>
                  )}
                </div>
                <span
                  className="break-words text-lg font-semibold leading-7 text-slate-900"
                  style={{ fontFamily: tianshiSerifFont }}
                >
                  {card.title}
                </span>
                <span className="break-words text-[13px] leading-6 text-slate-600">{card.summary}</span>
                <span className="mt-auto flex w-full items-center justify-between gap-2 pt-1.5 text-[11px] text-slate-400">
                  <span className="min-w-0 truncate">{card.sources[0] || '出处见知识卡'}</span>
                  <span className="shrink-0 text-slate-500 transition group-hover:text-slate-900">展开 →</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default KnowledgeLibrary;
