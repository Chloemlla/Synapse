import React, { useEffect, useMemo, useState } from 'react';
import { FaBookOpen, FaSearch } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { getBackendErrorMessage } from '../../utils/backendError';
import { tianshiApi, type TianshiCardSummary } from '../../api/tianshi';
import { StudioErrorNote, StudioLoadingState } from '../studioFeedback';
import { studioFieldClassName } from '../studioTheme';
import { tianshiPaperClassName, tianshiSerifFont, tianshiSunkClassName } from './theme';

export interface KnowledgeLibraryProps {
  /** 当前正在看的卡片（用于高亮）。 */
  activeCardId?: string | null;
  /** 打开卡片：由页面统一渲染知识卡面板（正文、动画、追问都在那里）。 */
  onOpenCard: (cardId: string) => void;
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

  const filtered = useMemo(() => {
    if (!cards) return [];
    const keyword = query.trim();
    if (!keyword) return cards;
    return cards.filter(
      (card) =>
        card.title.includes(keyword) ||
        card.summary.includes(keyword) ||
        card.id.toLowerCase().includes(keyword.toLowerCase()),
    );
  }, [cards, query]);

  if (error) return <StudioErrorNote>{error}</StudioErrorNote>;
  if (!cards) return <StudioLoadingState text="正在整理知识卡…" minHeightClassName="min-h-[180px]" />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[13px] text-slate-600">
          <FaBookOpen className="h-3.5 w-3.5 shrink-0" />
          <span>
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
            className={cn(studioFieldClassName, 'py-2 pl-8')}
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className={cn(tianshiSunkClassName, 'px-4 py-8 text-center text-sm text-slate-500')}>
          没有匹配的知识卡。换一个关键词，或清空搜索看全部。
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2">
          {filtered.map((card) => {
            const active = activeCardId === card.id;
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
                <span className="text-[11px] font-semibold tracking-[0.16em] text-slate-500">{card.id}</span>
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
