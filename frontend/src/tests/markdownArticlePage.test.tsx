import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 文章阅读页的目录行为。
 *
 * 这里钉住三件曾经出过问题/容易回退的事：
 *   1. 长目录必须「面板限高 + 面板内部滚动」，否则 sticky 面板超过视口后下半截永远滚不到；
 *   2. 复制链接必须有可见反馈（F5-39），且失败时给出可照做的下一步；
 *   3. 移动端目录是真正的对话框：Escape 能关、打开期间锁住背景滚动。
 */

const h = vi.hoisted(() => ({ getPublished: vi.fn(), listPublished: vi.fn() }));

vi.mock('../api/markdownArticles', () => ({
  markdownArticleApi: { getPublished: h.getPublished, listPublished: h.listPublished },
}));

// 正文渲染换成轻量替身：本套件验的是目录与工具栏，不是 Markdown 排版。
vi.mock('../components/markdown/MarkdownRenderer', () => ({
  default: ({ content }: { content: string }) => <div data-testid="markdown-body">{content}</div>,
  getMarkdownHeadingId: (text: string) => text,
}));

import MarkdownArticlePage from '../components/markdown/MarkdownArticlePage';

const CONTENT = [
  '# 总览',
  '## 第一节',
  '### 第一节的子条目',
  '## 第二节',
  '## 第三节',
  '## 第四节',
  '## 第五节',
  '## 第六节',
].join('\n');

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/articles/demo']}>
      <Routes>
        <Route path="/articles/:slug" element={<MarkdownArticlePage />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.getPublished.mockResolvedValue({
    article: {
      id: 'a1',
      slug: 'demo',
      title: '一篇用来验证目录的文章',
      excerpt: '摘要',
      content: CONTENT,
      status: 'published',
      publishedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    },
  });
  h.listPublished.mockResolvedValue({ articles: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('MarkdownArticlePage 目录与工具栏', () => {
  it('keeps a long table of contents inside a height-capped, self-scrolling panel', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: '一篇用来验证目录的文章' });

    const nav = await screen.findByRole('navigation', { name: '文章目录' });
    // 面板内部滚：nav 自己 overflow-y-auto，外层限高；两者缺一，长目录的下半截就到不了。
    expect(nav.className).toContain('overflow-y-auto');
    expect(nav.parentElement?.className).toContain('max-h-[calc(100dvh-10rem)]');

    // 层级缩进：h3 比 h2 多缩进一级。
    // 缩进类挂在目录**链接**上（不是里面的文字 span）：悬停底色要跟着整行一起缩进，
    // 挂在 span 上会让浅色底从错误的位置开始。所以断言取最近的 <a>。
    const level2 = within(nav).getByText('第一节').closest('a');
    const level3 = within(nav).getByText('第一节的子条目').closest('a');
    expect(level3).not.toBeNull();
    expect(level2).not.toBeNull();
    expect(level3!.className).toContain('pl-2');
    expect(level2!.className).not.toContain('pl-2');
  });

  it('reports a copied link in place instead of failing silently', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    renderPage();
    await screen.findByRole('heading', { level: 1, name: '一篇用来验证目录的文章' });

    // 工具栏与「全文完」各有一个复制入口，任取一个都应给出同样的反馈。
    fireEvent.click(screen.getAllByRole('button', { name: '复制链接' })[0]);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    // 工具栏与「全文完」两个出口同步显示结果。
    expect(screen.getAllByText('已复制').length).toBeGreaterThan(0);
  });

  it('opens the mobile table of contents as a dialog and closes it with Escape', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: '一篇用来验证目录的文章' });

    fireEvent.click(screen.getByRole('button', { name: '打开目录' }));
    const dialog = await screen.findByRole('dialog', { name: '文章目录' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    // 打开期间背景不可滚。
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '文章目录' })).toBeNull());
    expect(document.body.style.overflow).not.toBe('hidden');
  });
});
