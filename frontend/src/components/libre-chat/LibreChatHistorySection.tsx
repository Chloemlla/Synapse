import React from 'react';
import { motion } from 'framer-motion';
import {
  FaChevronLeft,
  FaChevronRight,
  FaDownload,
  FaEdit,
  FaEye,
  FaEyeSlash,
  FaHistory,
  FaRedo,
  FaRobot,
  FaTrash,
  FaUser,
} from 'react-icons/fa';
import { AiErrorDetailsPanel } from '../shared/AiErrorDetailsPanel';
import { UnifiedLoadingSpinner } from '../shared/LoadingSpinner';
import {
  InfoSectionTitle,
  studioSecondaryButtonClassName,
  studioSurfaceClassName,
} from '../studioTheme';
import type { HistoryItem, HistoryResponse } from './libreChatUtils';

const librePanelClass = studioSurfaceClassName;
const libreGhostButtonClass = studioSecondaryButtonClassName;

export interface LibreChatHistorySectionProps {
  history: HistoryResponse | null;
  page: number;
  historyView: 'rendered' | 'source';
  setHistoryView: (view: 'rendered' | 'source') => void;
  loadingHistory: boolean;
  historyError: string | null;
  streaming: boolean;
  streamContent: string;
  selectedIds: string[];
  isAdmin: boolean;
  onRefresh: () => void;
  onExportCurrentPage: () => void;
  onExportAll: () => void;
  onBatchDelete: () => void;
  onToggleSelect: (id?: string) => void;
  onEdit: (id: string | undefined, content: string) => void;
  onRetry: (id?: string) => void;
  onDelete: (id?: string) => void;
  onFetchHistory: (toPage: number) => void;
  onNotifyLoadingPage: (message: string) => void;
  renderChatContent: (content: string, role: HistoryItem['role'], allowCopy?: boolean) => React.ReactNode;
}

export const LibreChatHistorySection: React.FC<LibreChatHistorySectionProps> = ({
  history,
  page,
  historyView,
  setHistoryView,
  loadingHistory,
  historyError,
  streaming,
  streamContent,
  selectedIds,
  isAdmin,
  onRefresh,
  onExportCurrentPage,
  onExportAll,
  onBatchDelete,
  onToggleSelect,
  onEdit,
  onRetry,
  onDelete,
  onFetchHistory,
  onNotifyLoadingPage,
  renderChatContent,
}) => {
  return (
    <motion.div
      className={`${librePanelClass} p-5 sm:p-6`}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      {/* 工具栏 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-3">
        <InfoSectionTitle
          title="聊天历史"
          description={history ? `共 ${history.total} 条记录` : '查看、编辑、导出和删除历史消息。'}
          icon={FaHistory}
          tone="violet"
        />
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
          <span>第 {page} / {history?.totalPages || 1} 页，共 {history?.total || 0} 条</span>
          <div className="inline-flex rounded-2xl border border-slate-200 bg-white/80 p-1">
            <button
              type="button"
              onClick={() => setHistoryView('rendered')}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                historyView === 'rendered' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
              aria-pressed={historyView === 'rendered'}
            >
              <FaEye className="w-3 h-3" />
              渲染
            </button>
            <button
              type="button"
              onClick={() => setHistoryView('source')}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                historyView === 'source' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
              aria-pressed={historyView === 'source'}
            >
              <FaEyeSlash className="w-3 h-3" />
              原文
            </button>
          </div>
          <motion.button
            type="button"
            onClick={onRefresh}
            className={libreGhostButtonClass}
            title="刷新"
            whileTap={{ scale: 0.95 }}
          >
            <FaRedo className="w-3 h-3" />
            刷新
          </motion.button>
          <motion.button
            type="button"
            onClick={onExportCurrentPage}
            className={libreGhostButtonClass}
            title="导出本页"
            whileTap={{ scale: 0.95 }}
          >
            <FaDownload className="w-3 h-3" />
            导出本页
          </motion.button>
          <motion.button
            type="button"
            onClick={onExportAll}
            className={libreGhostButtonClass}
            title="导出全部"
            whileTap={{ scale: 0.95 }}
          >
            <FaDownload className="w-3 h-3" />
            导出全部
          </motion.button>
          <motion.button
            type="button"
            onClick={onBatchDelete}
            disabled={selectedIds.length === 0}
            className={`${libreGhostButtonClass} ${selectedIds.length === 0
              ? 'text-slate-300'
              : 'border-rose-200 text-rose-600 hover:bg-rose-50'
            }`}
            title="批量删除所选"
            whileTap={{ scale: 0.95 }}
          >
            <FaTrash className="w-3 h-3" />
            批量删除
          </motion.button>
        </div>
      </div>

      {/* 聊天记录内容区域 */}
      <div className="border-t border-slate-200 pt-4">
        {loadingHistory ? (
          <UnifiedLoadingSpinner
            size="md"
            text="正在加载聊天历史..."
            className="py-8"
          />
        ) : (
          <div className="max-h-[60vh] overflow-auto pr-1 min-w-0">
            {streaming && (
              <motion.div
                className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
              >
                <div className="flex items-center gap-3 mb-3">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-slate-50">
                    <FaRobot className="h-4 w-4 text-slate-500" />
                  </div>
                  <div className="flex flex-col">
                    <span className="text-sm font-medium text-slate-700">助手</span>
                    <span className="text-xs text-slate-500">生成中...</span>
                  </div>
                </div>
                {renderChatContent(streamContent || '...', 'assistant', false)}
              </motion.div>
            )}
            {history && history.history.length > 0 ? (
              <div className="space-y-5">
                {history.history.map((m: HistoryItem, idx: number) => (
                  <motion.div
                    key={idx}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3, delay: 0.05 * idx }}
                  >
                    <div className={`rounded-2xl border p-4 shadow-sm ${
                      m.role === 'user'
                        ? 'max-w-[min(92%,_720px)] border-slate-200 bg-slate-50'
                        : 'w-full max-w-[980px] border-slate-200 bg-white'
                    }`}>
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-2">
                            <div className={`flex h-8 w-8 items-center justify-center rounded-full border ${
                              m.role === 'user'
                                ? 'border-slate-300 bg-white text-slate-600'
                                : 'border-slate-200 bg-slate-50 text-slate-500'
                            }`}>
                              {m.role === 'user' ? (
                                <FaUser className="h-4 w-4" />
                              ) : (
                                <FaRobot className="h-4 w-4" />
                              )}
                            </div>
                            <div className="flex flex-col">
                              <span className="text-sm font-medium text-slate-700">
                                {m.role === 'user' ? '用户' : '助手'}
                              </span>
                              {m.createdAt && (
                                <span className="text-xs text-slate-500">{m.createdAt}</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {m.id && (
                            <input
                              type="checkbox"
                              className="w-4 h-4"
                              checked={selectedIds.includes(m.id)}
                              onChange={() => onToggleSelect(m.id)}
                              title="选择此消息"
                              aria-label="选择此消息"
                            />
                          )}
                        </div>
                      </div>
                      {renderChatContent(m.content, m.role)}
                      {isAdmin && m.role !== 'user' && m.aiErrorDetails && (
                        <AiErrorDetailsPanel diagnostics={m.aiErrorDetails} />
                      )}
                      {m.id && (
                        <div className="mt-3 flex justify-end gap-2">
                          <motion.button
                            type="button"
                            onClick={() => onEdit(m.id, m.content)}
                            className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/80 px-3 py-1 text-xs text-slate-700 transition hover:bg-white"
                            whileTap={{ scale: 0.95 }}
                          >
                            <FaEdit className="w-3 h-3" />
                            编辑
                          </motion.button>
                          {m.role !== 'user' && (
                            <motion.button
                              type="button"
                              onClick={() => onRetry(m.id)}
                              className="inline-flex items-center gap-1 rounded-2xl border border-slate-200 bg-white/80 px-3 py-1 text-xs text-slate-700 transition hover:bg-white"
                              whileTap={{ scale: 0.95 }}
                            >
                              <FaRedo className="w-3 h-3" />
                              重试
                            </motion.button>
                          )}
                          <motion.button
                            type="button"
                            onClick={() => onDelete(m.id)}
                            className="inline-flex items-center gap-1 rounded-2xl border border-rose-200 bg-rose-50/70 px-3 py-1 text-xs text-rose-700 transition hover:bg-rose-50"
                            whileTap={{ scale: 0.95 }}
                          >
                            <FaTrash className="w-3 h-3" />
                            删除
                          </motion.button>
                        </div>
                      )}
                    </div>
                  </motion.div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center text-slate-500">
                {historyError ? (
                  <>
                    <FaHistory className="mx-auto mb-4 h-12 w-12 text-rose-300" />
                    <div className="text-rose-700">{historyError}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      这次请求失败了，页面上的历史没有被清空。
                    </div>
                    <motion.button
                      type="button"
                      onClick={() => { onFetchHistory(page); }}
                      className={`${libreGhostButtonClass} mx-auto mt-4`}
                      whileTap={{ scale: 0.95 }}
                    >
                      <FaRedo className="mr-1" />
                      重试
                    </motion.button>
                  </>
                ) : (
                  <>
                    <FaHistory className="mx-auto mb-4 h-12 w-12 text-slate-300" />
                    {loadingHistory ? '加载中...' : '暂无历史记录'}
                  </>
                )}
              </div>
            )}
          </div>
        )}
        {/* 分页控制 */}
        {history && history.history.length > 0 && (
          <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row sm:justify-between border-t border-slate-200 pt-4">
            <motion.button
              type="button"
              className={libreGhostButtonClass}
              disabled={page <= 1}
              onClick={() => {
                onNotifyLoadingPage('正在加载上一页...');
                onFetchHistory(Math.max(1, page - 1));
              }}
              whileTap={{ scale: 0.95 }}
            >
              <FaChevronLeft className="text-xs" />
              上一页
            </motion.button>
            <motion.button
              type="button"
              className={libreGhostButtonClass}
              disabled={history ? page >= history.totalPages : true}
              onClick={() => {
                onNotifyLoadingPage('正在加载下一页...');
                onFetchHistory(page + 1);
              }}
              whileTap={{ scale: 0.95 }}
            >
              下一页
              <FaChevronRight className="text-xs" />
            </motion.button>
          </div>
        )}
      </div>
    </motion.div>
  );
};
