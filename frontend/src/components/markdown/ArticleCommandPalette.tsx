import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { markdownArticleApi, type MarkdownArticleSummary } from '../../api/markdownArticles';
import { studioSurfaceClassName } from '../studioTheme';

const ArticleCommandPalette: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [articles, setArticles] = useState<MarkdownArticleSummary[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // F5-07：加载失败必须有独立错误态，否则会被渲染成「没有匹配的文章」
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsOpen(true);
      }
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const loadArticles = useCallback(() => {
    setIsLoading(true);
    setLoadError(null);
    markdownArticleApi
      .listPublished()
      .then((result) => { setArticles(result.articles || []); setLoaded(true); })
      .catch((error) => {
        console.error('[文章搜索] 加载已发布文章失败:', error);
        setLoadError('文章列表加载失败，请重试');
      })
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
    // 失败后不再自动重试（此前 isLoading 参与依赖，失败会无限重发请求）
    if (loaded || isLoading || loadError) return;
    loadArticles();
  }, [loaded, isLoading, isOpen, loadError, loadArticles]);

  const filteredArticles = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return articles.slice(0, 8);
    return articles
      .filter((article) =>
        [article.title, article.slug, article.excerpt].some((value) => (value || '').toLowerCase().includes(normalized)),
      )
      .slice(0, 10);
  }, [articles, query]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9990] bg-slate-950/36 p-3 backdrop-blur-sm sm:p-4" onClick={() => setIsOpen(false)}>
      <div
        className={`${studioSurfaceClassName} mx-auto mt-[8vh] w-full max-w-full sm:mt-[12vh] sm:max-w-2xl`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
          <Search className="h-5 w-5 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索已发布文章..."
            className="h-11 min-w-0 flex-1 bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-400"
          />
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭搜索"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[420px] overflow-y-auto p-2">
          {isLoading && <div className="px-4 py-8 text-center text-sm text-slate-500">正在加载文章...</div>}
          {!isLoading && loadError && (
            <div className="px-4 py-8 text-center text-sm text-slate-600">
              <div>{loadError}</div>
              <button
                type="button"
                onClick={loadArticles}
                className="mt-3 rounded-2xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                重试
              </button>
            </div>
          )}
          {!isLoading && !loadError && filteredArticles.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-slate-500">没有匹配的文章。</div>
          )}
          {filteredArticles.map((article) => (
            <button
              key={article.id}
              type="button"
              className="block w-full rounded-2xl px-4 py-3 text-left transition hover:bg-slate-50"
              onClick={() => {
                setIsOpen(false);
                setQuery('');
                navigate(`/articles/${article.slug}`);
              }}
            >
              <div className="text-sm font-semibold text-slate-950">{article.title}</div>
              {article.excerpt && <div className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{article.excerpt}</div>}
              <div className="mt-1 font-mono text-[11px] text-slate-400">/articles/{article.slug}</div>
            </button>
          ))}
        </div>
        <div className="border-t border-slate-200 bg-slate-50/80 px-4 py-2 text-xs text-slate-500">
          Ctrl/⌘ + K 打开搜索，Esc 关闭
        </div>
      </div>
    </div>
  );
};

export default ArticleCommandPalette;
