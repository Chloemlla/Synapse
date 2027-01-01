import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { getReadingScrollContainer } from '../policy/readingScrollContainer';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  Clock,
  Copy,
  FileText,
  Image as ImageIcon,
  ListTree,
  Menu,
  Share2,
  X,
} from 'lucide-react';
import { markdownArticleApi, type MarkdownArticle, type MarkdownArticleSummary } from '../../api/markdownArticles';
import MarkdownRenderer, { getMarkdownHeadingId } from './MarkdownRenderer';
import { studioEyebrowPillClassName, studioGhostButtonClassName, studioPrimaryButtonClassName } from '../studioTheme';
import {
  StudioEmptyState,
  StudioErrorNote,
  StudioErrorState,
  StudioLoadingState,
} from '../studioFeedback';
import { cn } from '../../utils/cn';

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

/** 滚动内容区或窗口。jsdom 与部分旧环境没有 scrollTo(options)，退回直接赋值。 */
function scrollContainerTo(container: HTMLElement | null, top: number, behavior: ScrollBehavior): void {
  const target: HTMLElement | Window = container ?? window;
  if (typeof target.scrollTo === 'function') {
    target.scrollTo({ top, behavior });
    return;
  }
  if (container) container.scrollTop = top;
  else window.scrollTo(0, top);
}

/** 目录条目按标题层级缩进：h2 顶格，h3 缩一级，h4 及以下两级的浅色小字。 */
function tocIndentClass(level: number): string {
  if (level >= 4) return 'pl-4 text-xs';
  if (level === 3) return 'pl-2';
  return '';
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
  const [showCompactTitle, setShowCompactTitle] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [isTocOpen, setIsTocOpen] = useState(false);
  // 目录面板的滚动容器：跟随正文高亮把当前条目滚进可视区，见下方 effect。
  const tocNavRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const mobileTocRef = useRef<HTMLDivElement | null>(null);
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
  const activeHeadingIndex = headings.findIndex((heading) => heading.anchor === activeHeading);
  const activeHeadingProgress = headings.length > 1 && activeHeadingIndex >= 0
    ? Math.round(((activeHeadingIndex + 1) / headings.length) * 100)
    : 0;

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
      setShowBackToTop(scrollTop > 600);
      lastScrollY = scrollTop;

      // 大标题滚出可视区后，工具栏补上文章名，长文里始终知道自己在读哪一篇。
      const paneTop = pane?.getBoundingClientRect().top ?? 0;
      setShowCompactTitle(Boolean(titleRef.current && titleRef.current.getBoundingClientRect().bottom < paneTop + 56));

      let current = headings[0]?.anchor || '';
      for (const heading of headings) {
        const element = document.getElementById(heading.anchor);
        if (element && element.getBoundingClientRect().top <= (pane?.getBoundingClientRect().top ?? 0) + 112) {
          current = heading.anchor;
        }
      }
      setActiveHeading(current);
      // 选区浮层用 fixed 坐标，滚动后位置就不再对应当前选区：滚一下直接收起。
      // （同一状态值不会触发重渲染，滚动帧的成本可以忽略。）
      setSelectionPopover((popover) => (popover ? null : popover));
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

  // 带 #锚点 打开/刷新时落到对应章节（等正文渲染完再滚一次，否则量不到位置）。
  useEffect(() => {
    if (!article || headings.length === 0) return undefined;
    const hash = decodeURIComponent(window.location.hash.replace(/^#/, ''));
    if (!hash) return undefined;
    const timer = window.setTimeout(() => scrollToAnchor(hash, false, false), 120);
    return () => window.clearTimeout(timer);
    // scrollToAnchor 每次渲染重建，放进依赖会让这个 effect 每帧重跑；只以文章与标题集合作键。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article, headings]);

  // 移动端目录：Escape 关闭 + 打开期间锁住页面滚动（背景跟着滑动的观感很差）。
  useEffect(() => {
    if (!isTocOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsTocOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isTocOpen]);

  // 打开移动端目录时，把当前章节滚进可视区（长目录里用户一进来就能看到自己读到哪）。
  useEffect(() => {
    if (!isTocOpen) return;
    const panel = mobileTocRef.current;
    const active = panel?.querySelector<HTMLElement>('[data-toc-active="true"]');
    if (!active || !panel) return;
    // jsdom 没有 scrollIntoView：测试环境跳过，浏览器里把面板滚到当前条目附近。
    if (typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
  }, [isTocOpen]);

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
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(selectionPopover?.text || '')}&url=${encodeURIComponent(window.location.href)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    setSelectionPopover(null);
  };

  const downloadSelectedTextImage = () => {
    if (!selectionPopover) return;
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
    // 用 fixed 坐标而不是「absolute + window.scrollY」：桌面布局里滚动的是内容 pane，
    // window.scrollY 恒为 0，旧写法会让浮层与选区错开 pane 的滚动距离。
    setSelectionPopover({
      text,
      top: Math.max(12, rect.top - 52),
      left: Math.min(window.innerWidth - 200, Math.max(12, rect.left + rect.width / 2 - 96)),
    });
  };

  /** 滚到某个标题：扣掉吸顶工具栏的高度，否则标题会被压到栏下面（含 pane 与 window 两种容器）。 */
  const scrollToAnchor = (anchor: string, smooth = true, updateHash = true) => {
    const element = document.getElementById(anchor);
    if (!element) return;
    const pane = getReadingScrollContainer();
    const offset = isHeaderHidden ? 24 : 88;
    const behavior: ScrollBehavior = smooth && !prefersReducedMotion ? 'smooth' : 'auto';
    if (pane) {
      const delta = element.getBoundingClientRect().top - pane.getBoundingClientRect().top - offset;
      scrollContainerTo(pane, Math.max(0, pane.scrollTop + delta), behavior);
    } else {
      const delta = element.getBoundingClientRect().top - offset;
      scrollContainerTo(null, Math.max(0, window.scrollY + delta), behavior);
    }
    if (updateHash) window.history.replaceState(null, '', `#${anchor}`);
  };

  const scrollToTop = () => {
    const behavior: ScrollBehavior = prefersReducedMotion ? 'auto' : 'smooth';
    scrollContainerTo(getReadingScrollContainer(), 0, behavior);
  };

  const scrollToHeading = (event: React.MouseEvent<HTMLAnchorElement>, anchor: string) => {
    event.preventDefault();
    scrollToAnchor(anchor);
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
      <section className="mx-auto max-w-6xl px-4 py-10 sm:py-14">
        <header className="mb-10 max-w-3xl">
          <div className={studioEyebrowPillClassName}>
            <FileText className="h-3.5 w-3.5" aria-hidden />
            Published Articles
          </div>
          <h1 className="mt-5 text-3xl font-semibold leading-tight text-slate-950 sm:text-5xl">文章</h1>
          <p className="mt-4 text-base leading-8 text-slate-600">
            这里展示已发布的 Markdown 文章。点开任意一篇即可阅读，也可以复制链接分享给同学。
          </p>
          {articles.length > 0 && (
            <p className="mt-4 text-xs font-semibold text-slate-400">共 {articles.length} 篇</p>
          )}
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
                className="group flex flex-col rounded-2xl border border-slate-200 bg-white/90 p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5" aria-hidden />
                    {formatDate(item.publishedAt)}
                  </span>
                  <ArrowUpRight
                    className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:text-slate-700"
                    aria-hidden
                  />
                </div>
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
        <div className="rounded-2xl border border-slate-200 bg-white/80 p-8 text-center shadow-sm backdrop-blur-xl">
          <FileText className="mx-auto h-10 w-10 text-slate-400" aria-hidden />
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

  const copyLabel = copyState === 'copied' ? '已复制' : copyState === 'failed' ? '复制失败' : '复制链接';

  return (
    <article className="relative mx-auto max-w-[88rem] px-4 py-4 sm:py-6" onMouseUp={handleSelection}>
      <a
        href="#article-body"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[95] focus:rounded-2xl focus:bg-slate-900 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        跳到正文
      </a>

      {/* 吸顶工具栏：返回、长文里的文章名、目录/复制/回顶；阅读进度贴在栏底。 */}
      <div
        className={`sticky top-0 z-[70] -mx-4 mb-6 border-b border-slate-200/70 bg-white/85 backdrop-blur-xl transition-transform duration-200 motion-reduce:transition-none ${
          isHeaderHidden ? '-translate-y-full' : 'translate-y-0'
        }`}
      >
        <div className="mx-auto flex h-14 max-w-[88rem] items-center gap-2 px-4">
          <Link
            to="/articles"
            className="inline-flex shrink-0 items-center gap-2 rounded-2xl px-2 py-2 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
            aria-label="返回文章列表"
            title="返回文章列表"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">返回列表</span>
          </Link>

          <span
            aria-hidden={!showCompactTitle}
            className={cn(
              'min-w-0 flex-1 truncate text-sm font-semibold text-slate-700 transition-opacity duration-200 motion-reduce:transition-none',
              showCompactTitle ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            {article.title}
          </span>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {showBackToTop && (
              <button
                type="button"
                onClick={scrollToTop}
                className="hidden items-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 sm:inline-flex"
              >
                <ArrowUp className="h-4 w-4" aria-hidden />
                回到顶部
              </button>
            )}
            {headings.length > 0 && (
              <button
                type="button"
                onClick={() => setIsTocOpen(true)}
                className="inline-flex items-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 lg:hidden"
                aria-haspopup="dialog"
                aria-expanded={isTocOpen}
              >
                <Menu className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">目录</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void copyArticleLink()}
              aria-live="polite"
              aria-label={copyState === 'failed' ? '复制失败，请手动复制地址栏链接' : copyLabel}
              title={copyState === 'failed' ? '复制失败，请手动复制地址栏链接' : '复制本文链接'}
              className="inline-flex items-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
            >
              <Copy className="h-4 w-4" aria-hidden />
              <span className={copyState === 'idle' ? 'hidden sm:inline' : 'inline'}>{copyLabel}</span>
            </button>
          </div>
        </div>
        <div
          className="h-[3px] w-full bg-slate-100"
          role="progressbar"
          aria-label="阅读进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(readingProgress)}
        >
          <div
            className="h-full rounded-r-full bg-slate-900/70 transition-[width] duration-150 motion-reduce:transition-none"
            style={{ width: `${readingProgress}%` }}
          />
        </div>
      </div>

      <header className="rounded-2xl border border-slate-200 bg-white/85 p-6 shadow-sm backdrop-blur-xl sm:p-10">
        <div className="flex flex-wrap items-center gap-2">
          <span className={studioEyebrowPillClassName}>
            <FileText className="h-3.5 w-3.5" aria-hidden />
            Article
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-500">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden />
            {formatDate(article.publishedAt)}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-500">
            <Clock className="h-3.5 w-3.5" aria-hidden />
            {readingMinutes} 分钟阅读
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-500">
            {wordCount} 字
          </span>
          {article.updatedAt && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-500">
              更新 {formatDate(article.updatedAt)}
            </span>
          )}
        </div>
        <h1 ref={titleRef} className="mt-6 text-balance text-3xl font-semibold leading-tight text-slate-950 sm:text-5xl">
          {article.title}
        </h1>
        {article.excerpt && (
          <p className="mt-4 max-w-3xl text-base leading-8 text-slate-600 sm:text-lg">{article.excerpt}</p>
        )}
      </header>

      <div className="mt-6 grid justify-center gap-6 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,15rem)]">
        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
              <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-400">延伸阅读</div>
              <div className="mt-3 space-y-1">
                {relatedArticles.length === 0 ? (
                  <div className="px-2 text-sm leading-6 text-slate-500">暂无相关文章。</div>
                ) : (
                  relatedArticles.map((item) => (
                    <Link
                      key={item.id}
                      to={`/articles/${item.slug}`}
                      className="group flex items-start gap-2 rounded-2xl px-2 py-2 text-sm leading-5 text-slate-500 transition hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                    >
                      <span className="min-w-0 flex-1 line-clamp-2">{item.title}</span>
                      <ArrowUpRight
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300 transition group-hover:text-slate-700"
                        aria-hidden
                      />
                    </Link>
                  ))
                )}
              </div>
            </div>
          </div>
        </aside>

        <div className="min-w-0">
          <section
            id="article-body"
            tabIndex={-1}
            className="mx-auto w-full max-w-[46rem] rounded-2xl border border-slate-200 bg-white p-5 shadow-sm outline-none sm:p-10"
          >
            <MarkdownRenderer content={article.content} />
          </section>

          {/* 读完之后给一个出口：复制链接分享，或直接回顶换一篇。 */}
          <div className="mx-auto mt-6 flex w-full max-w-[46rem] flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/80 px-5 py-4 shadow-sm backdrop-blur-xl">
            <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.22em] text-slate-400">
              <ListTree className="h-4 w-4" aria-hidden />
              全文完
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void copyArticleLink()}
                aria-label={copyState === 'failed' ? '复制失败，请手动复制地址栏链接' : copyLabel}
                className={studioGhostButtonClassName}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden />
                {copyLabel}
              </button>
              <button type="button" onClick={scrollToTop} className={studioGhostButtonClassName}>
                <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                回到顶部
              </button>
              <Link to="/articles" className={studioGhostButtonClassName}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                更多文章
              </Link>
            </div>
          </div>
        </div>

        {headings.length > 0 && (
          <aside className="hidden lg:block">
            {/* 长目录必须自己滚：面板限高 + nav 内部滚动，否则底部的条目永远落在视口外。
                sticky 的 top 跟页内头是否收起联动（收起时上移，多让出一截阅读高度）。 */}
            <div
              className={cn(
                'sticky flex max-h-[calc(100dvh-10rem)] flex-col rounded-2xl border border-slate-200 bg-white/85 p-4 shadow-sm backdrop-blur-xl',
                'transition-[top] duration-200 motion-reduce:transition-none',
                isHeaderHidden ? 'top-4' : 'top-24',
              )}
            >
              <div className="flex shrink-0 items-center justify-between gap-2 px-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">目录</span>
                <span className="text-[10px] font-semibold tabular-nums text-slate-400">
                  {activeHeadingIndex >= 0 ? `${activeHeadingIndex + 1}/${headings.length}` : headings.length}
                </span>
              </div>
              <nav
                ref={tocNavRef}
                aria-label="文章目录"
                className="hover-scrollbar mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain pr-1"
              >
                {headings.map((heading, index) => {
                  const active = activeHeading === heading.anchor;
                  return (
                    <a
                      key={`${heading.anchor}-${index}`}
                      href={`#${heading.anchor}`}
                      data-toc-anchor={heading.anchor}
                      aria-current={active ? 'location' : undefined}
                      onClick={(event) => scrollToHeading(event, heading.anchor)}
                      className={cn(
                        'group flex items-start gap-2.5 rounded-2xl py-1.5 pr-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300',
                        tocIndentClass(heading.level),
                        active ? 'bg-slate-50' : 'hover:bg-slate-50',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-1 h-4 w-0.5 shrink-0 rounded-full transition-colors',
                          active ? 'bg-slate-900' : 'bg-transparent group-hover:bg-slate-300',
                        )}
                      />
                      <span
                        className={cn(
                          'min-w-0 text-sm leading-5 transition-colors',
                          heading.level >= 4 && 'text-xs leading-5',
                          active ? 'font-semibold text-slate-950' : 'text-slate-600 group-hover:text-slate-950',
                        )}
                      >
                        {heading.text}
                      </span>
                    </a>
                  );
                })}
              </nav>
              <div className="mt-3 shrink-0 border-t border-slate-100 pt-3">
                <div className="mb-2 flex items-center justify-between text-[10px] font-semibold text-slate-400">
                  <span>阅读位置</span>
                  <span className="tabular-nums">{activeHeadingProgress}%</span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-slate-900/70 transition-[width] duration-150 motion-reduce:transition-none"
                    style={{ width: `${activeHeadingProgress}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={scrollToTop}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-2xl text-xs font-semibold text-slate-500 transition hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                  回到顶部
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {headings.length > 0 && (
        <button
          type="button"
          className="fixed bottom-5 right-5 z-[75] flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white shadow-2xl transition hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2 lg:hidden"
          onClick={() => setIsTocOpen(true)}
          aria-label="打开目录"
        >
          <Menu className="h-5 w-5" aria-hidden />
        </button>
      )}

      {isTocOpen && (
        <div
          className="fixed inset-0 z-[9991] flex items-end justify-center bg-slate-950/40 backdrop-blur-sm lg:hidden"
          onClick={() => setIsTocOpen(false)}
        >
          <div
            ref={mobileTocRef}
            role="dialog"
            aria-modal="true"
            aria-label="文章目录"
            className="flex max-h-[80dvh] w-full flex-col rounded-t-2xl bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900">目录</div>
                <div className="truncate text-xs text-slate-500">
                  共 {headings.length} 节
                  {activeHeadingIndex >= 0 ? ` · 正在读第 ${activeHeadingIndex + 1} 节` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsTocOpen(false)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 transition hover:border-slate-300 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300"
                aria-label="关闭目录"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="hover-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pb-2">
              {headings.map((heading, index) => {
                const active = activeHeading === heading.anchor;
                return (
                  <a
                    key={`mobile-${heading.anchor}-${index}`}
                    href={`#${heading.anchor}`}
                    data-toc-active={active ? 'true' : undefined}
                    aria-current={active ? 'location' : undefined}
                    onClick={(event) => {
                      scrollToHeading(event, heading.anchor);
                      setIsTocOpen(false);
                    }}
                    className={cn(
                      'block rounded-2xl px-3 py-2 text-sm transition',
                      active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
                      heading.level >= 3 && 'ml-3',
                      heading.level >= 4 && 'ml-6 text-xs',
                    )}
                  >
                    {heading.text}
                  </a>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                setIsTocOpen(false);
                scrollToTop();
              }}
              className={cn(studioGhostButtonClassName, 'mt-2 shrink-0 justify-center')}
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden />
              回到顶部
            </button>
          </div>
        </div>
      )}

      {selectionPopover && (
        <div
          className="fixed z-[90] flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/90 p-1 shadow-sm backdrop-blur-xl"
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
