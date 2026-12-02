import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { getReadingScrollContainer } from './policy/readingScrollContainer';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarDays, Clock, Copy, FileText, Image as ImageIcon, Menu, Share2, X } from 'lucide-react';
import { markdownArticleApi, type MarkdownArticle, type MarkdownArticleSummary } from '../api/markdownArticles';
import MarkdownRenderer, { getMarkdownHeadingId } from './MarkdownRenderer';
import { studioEyebrowClassName, studioGhostButtonClassName, studioPrimaryButtonClassName } from './studioTheme';
import {
  StudioEmptyState,
  StudioErrorNote,
  StudioErrorState,
  StudioLoadingState,
} from './studioFeedback';
import { cn } from '../utils/cn';

function formatDate(value?: string | null): string {
  if (!value) return '未发布';
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function extractHeadings(markdown: string) {
  return markdown
    .split(/\r?\n/)
    .map((line) => {
      const match = /^(#{1,6})\s+(.+)$/.exec(line.trim());
      if (!match) return null;
      const text = match[2].replace(/[#*_`~]/g, '').trim();
      return {
        level: match[1].length,
        text,
        anchor: getMarkdownHeadingId(text),
      };
    })
    .filter((item): item is { level: number; text: string; anchor: string } => Boolean(item?.text));
}

const MarkdownArticlePage: React.FC = () => {
  const { slug = '' } = useParams();
  const [article, setArticle] = useState<MarkdownArticle | null>(null);
  const [articles, setArticles] = useState<MarkdownArticleSummary[]>([]);
  const [error, setError] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [readingProgress, setReadingProgress] = useState(0);
  const [activeHeading, setActiveHeading] = useState('');
  const [isHeaderHidden, setIsHeaderHidden] = useState(false);
  const [isTocOpen, setIsTocOpen] = useState(false);
  // 目录面板的滚动容器：跟随正文高亮把当前条目滚进可视区，见下方 effect。
  const tocNavRef = useRef<HTMLElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const [selectionPopover, setSelectionPopover] = useState<{
    text: string;
    top: number;
    left: number;
  } | null>(null);
  const headings = useMemo(() => extractHeadings(article?.content || '').slice(0, 18), [article?.content]);
  const relatedArticles = useMemo(
    () => articles.filter((item) => item.slug !== article?.slug).slice(0, 6),
    [article?.slug, articles],
  );
  const wordCount = useMemo(() => article?.content.trim().length || 0, [article?.content]);
  const readingMinutes = useMemo(
    () => Math.max(1, Math.ceil(wordCount / 500)),
    [wordCount],
  );

  useEffect(() => {
    let alive = true;

    const load = async () => {
      setIsLoading(true);
      setError('');
      try {
        if (slug) {
          const [articleResult, listResult] = await Promise.all([
            markdownArticleApi.getPublished(slug),
            markdownArticleApi.listPublished(),
          ]);
          if (alive) {
            setArticle(articleResult.article);
            setArticles(listResult.articles || []);
          }
        } else {
          const result = await markdownArticleApi.listPublished();
          if (alive) setArticles(result.articles || []);
        }
      } catch (err: any) {
        if (alive) setError(err?.response?.data?.message || '文章不存在或尚未发布');
      } finally {
        if (alive) setIsLoading(false);
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, [slug, reloadNonce]);

  useEffect(() => {
    if (!slug || !article) return undefined;

    const pane = getReadingScrollContainer();
    const scrollTarget = pane ?? window;
    let frame = 0;
    let lastScrollY = pane ? pane.scrollTop : window.scrollY;
    const updateReadingState = () => {
      frame = 0;
      const scrollTop = pane ? pane.scrollTop : window.scrollY || document.documentElement.scrollTop;
      const maxScroll = Math.max(1, pane ? pane.scrollHeight - pane.clientHeight : document.documentElement.scrollHeight - window.innerHeight);
      setReadingProgress(Math.min(100, Math.max(0, (scrollTop / maxScroll) * 100)));
      setIsHeaderHidden(scrollTop > 120 && scrollTop > lastScrollY + 6);
      lastScrollY = scrollTop;

      let current = headings[0]?.anchor || '';
      for (const heading of headings) {
        const element = document.getElementById(heading.anchor);
        if (element && element.getBoundingClientRect().top <= (pane?.getBoundingClientRect().top ?? 0) + 128) {
          current = heading.anchor;
        }
      }
      setActiveHeading(current);
    };

    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(updateReadingState);
    };

    updateReadingState();
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      scrollTarget.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [article, headings, slug]);

  // 正文往下滚时，目录里的当前条目可能已经滑出面板可视区；把它滚回来，
  // 目录才算"跟着页面滚动"。只在条目真的出界时才动，避免每次高亮切换都抖一下。
  useEffect(() => {
    const nav = tocNavRef.current;
    if (!nav || !activeHeading) return;
    const link = Array.from(nav.querySelectorAll<HTMLElement>('[data-toc-anchor]'))
      .find((item) => item.dataset.tocAnchor === activeHeading);
    if (!link) return;
    const navRect = nav.getBoundingClientRect();
    const linkRect = link.getBoundingClientRect();
    const overflowTop = linkRect.top - (navRect.top + 8);
    const overflowBottom = linkRect.bottom - (navRect.bottom - 8);
    const delta = overflowTop < 0 ? overflowTop : overflowBottom > 0 ? overflowBottom : 0;
    if (delta === 0) return;
    const top = Math.max(0, nav.scrollTop + delta);
    // jsdom 等环境没有 scrollTo：退回直接赋值，行为一致（只是没有平滑）。
    if (typeof nav.scrollTo === 'function') {
      nav.scrollTo({ top, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    } else {
      nav.scrollTop = top;
    }
  }, [activeHeading, prefersReducedMotion]);

  // F5-39：复制结果必须有可见反馈，否则用户不知道是否成功、会反复点击
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const copyArticleLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopyState('copied');
    } catch {
      try {
        const input = document.createElement('input');
        input.value = window.location.href;
        document.body.appendChild(input);
        input.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(input);
        setCopyState(ok ? 'copied' : 'failed');
      } catch {
        setCopyState('failed');
      }
    }
    window.setTimeout(() => setCopyState('idle'), 2000);
  };

  const copySelectedText = async () => {
    if (!selectionPopover?.text) return;
    await navigator.clipboard.writeText(selectionPopover.text);
    setSelectionPopover(null);
  };

  const shareSelectedText = () => {
    if (!selectionPopover?.text) return;
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(selectionPopover.text)}&url=${encodeURIComponent(window.location.href)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    setSelectionPopover(null);
  };

  const downloadSelectedTextImage = () => {
    if (!selectionPopover?.text) return;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    const text = selectionPopover.text.slice(0, 260);
    canvas.width = 1200;
    canvas.height = 630;
    context.fillStyle = '#f8fafc';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#0f172a';
    context.font = '38px system-ui, -apple-system, Segoe UI, sans-serif';
    const lines = text.match(/.{1,24}/g) || [text];
    lines.slice(0, 8).forEach((line, index) => context.fillText(line, 86, 130 + index * 58));
    context.font = '24px system-ui, -apple-system, Segoe UI, sans-serif';
    context.fillStyle = '#64748b';
    context.fillText(article?.title || 'Markdown Article', 86, 560);
    const link = document.createElement('a');
    link.download = 'selection-card.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
    setSelectionPopover(null);
  };

  const handleSelection = () => {
    const selection = window.getSelection();
    const text = selection?.toString().trim() || '';
    if (!selection || text.length < 2 || selection.rangeCount === 0) {
      setSelectionPopover(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    setSelectionPopover({
      text,
      top: Math.max(12, rect.top + window.scrollY - 48),
      left: Math.min(window.innerWidth - 180, Math.max(12, rect.left + rect.width / 2 - 90)),
    });
  };

  const scrollToHeading = (event: React.MouseEvent<HTMLAnchorElement>, anchor: string) => {
    event.preventDefault();
    const element = document.getElementById(anchor);
    if (!element) return;
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.history.replaceState(null, '', `#${anchor}`);
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <StudioLoadingState text="正在加载文章..." minHeightClassName="min-h-[320px]" />
      </div>
    );
  }

  if (!slug) {
    return (
      <section className="mx-auto max-w-5xl px-4 py-10 sm:py-14">
        <header className="mb-8">
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/80 px-3 py-1 text-xs font-semibold text-slate-500">
            <FileText className="h-3.5 w-3.5" />
            Published Articles
          </div>
          <h1 className="mt-5 text-3xl font-semibold leading-tight text-slate-950 sm:text-5xl">文章</h1>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600">这里展示已发布的 Markdown 文章。</p>
        </header>
        {error ? (
          <StudioErrorState className="mb-4" message={error} onRetry={() => setReloadNonce((value) => value + 1)} />
        ) : articles.length === 0 ? (
          <StudioEmptyState message="还没有已发布的文章。可以先在管理端写一篇并发布，或稍后再来看看。" />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {articles.map((item) => (
              <Link
                key={item.id}
                to={`/articles/${item.slug}`}
                className="rounded-2xl border border-slate-200 bg-white/90 p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md"
              >
                <div className="text-xs font-semibold text-slate-500">{formatDate(item.publishedAt)}</div>
                <h2 className="mt-3 line-clamp-2 text-xl font-semibold text-slate-950">{item.title}</h2>
                {item.excerpt && <p className="mt-3 line-clamp-3 text-sm leading-6 text-slate-600">{item.excerpt}</p>}
              </Link>
            ))}
          </div>
        )}
      </section>
    );
  }

  if (error || !article) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <div className="rounded-2xl border border-rose-200 bg-white/80 p-8 text-center shadow-sm backdrop-blur-xl">
          <FileText className="mx-auto h-10 w-10 text-rose-500" aria-hidden />
          <h1 className="mt-4 text-2xl font-semibold text-slate-900">文章不可访问</h1>
          <StudioErrorNote className="mt-4 text-left">{error || '文章不存在或尚未发布'}</StudioErrorNote>
          <Link to="/articles" className={cn(studioPrimaryButtonClassName, 'mt-6 px-4 py-2')}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
            查看文章列表
          </Link>
        </div>
      </div>
    );
  }

  return (
    <article className="mx-auto max-w-7xl px-4 py-6 sm:py-10" onMouseUp={handleSelection}>
      <div className="fixed left-0 top-0 z-[80] h-0.5 w-full bg-transparent">
        <div
          className="h-full bg-slate-900/70 transition-[width] duration-150"
          style={{ width: `${readingProgress}%` }}
        />
      </div>
      <div
        className={`sticky top-0 z-[70] -mx-4 mb-6 border-b border-slate-200/80 bg-white/80 px-4 backdrop-blur-xl transition-transform duration-200 ${
          isHeaderHidden ? '-translate-y-full' : 'translate-y-0'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3">
          <Link to="/articles" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-900">
            <ArrowLeft className="h-4 w-4" />
            返回文章列表
          </Link>
          <div className="flex items-center gap-2">
            {headings.length > 0 && (
              <button
                type="button"
                onClick={() => setIsTocOpen(true)}
                className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-sm font-semibold text-slate-600 hover:text-slate-900 lg:hidden"
              >
                <Menu className="h-4 w-4" />
                目录
              </button>
            )}
            <button
              type="button"
              onClick={() => void copyArticleLink()}
              aria-live="polite"
              className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
            >
              <Copy className="h-4 w-4" />
              {copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制失败，请手动复制地址栏链接' : '复制链接'}
            </button>
          </div>
        </div>
      </div>
      <header className="mb-8 border-b border-slate-200 pb-8">
        <div className="flex flex-wrap gap-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/80 px-3 py-1 text-xs font-semibold text-slate-500">
            <CalendarDays className="h-3.5 w-3.5" />
            {formatDate(article.publishedAt)}
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/80 px-3 py-1 text-xs font-semibold text-slate-500">
            <Clock className="h-3.5 w-3.5" />
            {readingMinutes} 分钟阅读
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/80 px-3 py-1 text-xs font-semibold text-slate-500">
            {wordCount} 字
          </div>
          {article.updatedAt && (
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/80 px-3 py-1 text-xs font-semibold text-slate-500">
              更新 {formatDate(article.updatedAt)}
            </div>
          )}
        </div>
        <h1 className="mt-5 text-3xl font-semibold leading-tight text-slate-950 sm:text-5xl">{article.title}</h1>
        {article.excerpt && <p className="mt-4 text-base leading-8 text-slate-600">{article.excerpt}</p>}
      </header>
      <div className="grid justify-center gap-6 lg:grid-cols-[210px_minmax(0,720px)_240px]">
        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white/70 p-4 shadow-sm">
              <div className={cn(studioEyebrowClassName, "text-xs text-slate-400")}>延伸阅读</div>
              <div className="mt-3 space-y-2">
                {relatedArticles.length === 0 ? (
                  <div className="text-sm leading-6 text-slate-500">暂无相关文章。</div>
                ) : (
                  relatedArticles.map((item) => (
                    <Link key={item.id} to={`/articles/${item.slug}`} className="block rounded-2xl px-2 py-2 text-sm leading-5 text-slate-500 hover:bg-slate-50 hover:text-slate-900">
                      {item.title}
                    </Link>
                  ))
                )}
              </div>
            </div>
          </div>
        </aside>
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white/92 p-5 shadow-sm sm:p-8">
          <MarkdownRenderer content={article.content} />
        </section>
        {headings.length > 0 && (
          <aside className="hidden lg:block">
            {/* 长目录必须自己滚：面板限高 + nav 内部滚动，否则底部的条目永远落在视口外。
                sticky 的 top 跟页内头是否收起联动（收起时上移，多让出一截阅读高度）。 */}
            <div
              className={cn(
                'sticky flex max-h-[calc(100dvh-10rem)] flex-col rounded-2xl border border-slate-200 bg-white/86 p-4 shadow-sm',
                'transition-[top] duration-200 motion-reduce:transition-none',
                isHeaderHidden ? 'top-4' : 'top-24',
              )}
            >
              <div className={cn(studioEyebrowClassName, "shrink-0 text-xs text-slate-400")}>目录</div>
              <nav ref={tocNavRef} aria-label="文章目录" className="hover-scrollbar mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
                {headings.map((heading, index) => (
                  <a
                    key={`${heading.anchor}-${index}`}
                    href={`#${heading.anchor}`}
                    data-toc-anchor={heading.anchor}
                    aria-current={activeHeading === heading.anchor ? 'location' : undefined}
                    onClick={(event) => scrollToHeading(event, heading.anchor)}
                    className="group flex items-start gap-3 py-0.5 pr-2 transition"
                  >
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 h-4 w-0.5 shrink-0 rounded-full transition ${
                        activeHeading === heading.anchor
                          ? 'bg-slate-900'
                          : 'bg-transparent group-hover:bg-slate-300'
                      }`}
                    />
                    <span
                      className={`text-sm leading-5 transition ${
                        activeHeading === heading.anchor
                          ? 'text-slate-950'
                          : 'text-slate-600 group-hover:text-slate-950'
                      } ${
                        heading.level === 3 ? 'pl-3' : ''
                      } ${
                        heading.level >= 4 ? 'pl-5 text-xs leading-5' : ''
                      }`}
                    >
                      {heading.text}
                    </span>
                  </a>
                ))}
              </nav>
            </div>
          </aside>
        )}
      </div>
      {headings.length > 0 && (
        <button
          type="button"
          className="fixed bottom-5 right-5 z-[75] flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white shadow-2xl lg:hidden"
          onClick={() => setIsTocOpen(true)}
          aria-label="打开目录"
        >
          <Menu className="h-5 w-5" />
        </button>
      )}
      {isTocOpen && (
        <div className="fixed inset-0 z-[9991] bg-slate-950/40 backdrop-blur-sm lg:hidden" onClick={() => setIsTocOpen(false)}>
          <div
            className="absolute bottom-0 left-0 right-0 max-h-[72vh] overflow-y-auto rounded-t-2xl bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-900">目录</div>
              <button type="button" onClick={() => setIsTocOpen(false)} className="rounded-full p-2 text-slate-500" aria-label="关闭目录">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="space-y-2">
              {headings.map((heading, index) => (
                <a
                  key={`mobile-${heading.anchor}-${index}`}
                  href={`#${heading.anchor}`}
                  onClick={(event) => {
                    scrollToHeading(event, heading.anchor);
                    setIsTocOpen(false);
                  }}
                  className={`block rounded-2xl px-3 py-2 text-sm ${
                    activeHeading === heading.anchor ? 'bg-slate-900 text-white' : 'text-slate-600'
                  } ${heading.level >= 3 ? 'ml-3' : ''}`}
                >
                  {heading.text}
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
      {selectionPopover && (
        <div
          className="absolute z-[90] flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/90 p-1 shadow-sm backdrop-blur-xl"
          style={{ top: selectionPopover.top, left: selectionPopover.left }}
        >
          <button type="button" className={cn(studioGhostButtonClassName, 'px-3 py-1.5')} onClick={() => void copySelectedText()}>
            <Copy className="mr-1 inline h-3.5 w-3.5" aria-hidden />
            复制
          </button>
          <button type="button" className={cn(studioGhostButtonClassName, 'px-3 py-1.5')} onClick={shareSelectedText}>
            <Share2 className="mr-1 inline h-3.5 w-3.5" aria-hidden />
            分享
          </button>
          <button type="button" className={cn(studioGhostButtonClassName, 'px-3 py-1.5')} onClick={downloadSelectedTextImage}>
            <ImageIcon className="mr-1 inline h-3.5 w-3.5" aria-hidden />
            图片
          </button>
        </div>
      )}
    </article>
  );
};

export default MarkdownArticlePage;
