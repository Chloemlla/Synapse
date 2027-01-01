import React from 'react';
import { motion } from 'framer-motion';
import {
  FiAlertCircle,
  FiCheckSquare,
  FiFilter,
  FiInfo,
  FiPlus,
  FiRefreshCw,
} from 'react-icons/fi';
import type { ITicketSummary, TicketListMeta } from '../../api/ticketApi';
import { cn } from '../../utils/cn';
import {
  studioEyebrowClassName,
  studioGhostButtonClassName,
  studioPanelClassName,
  studioPrimaryButtonClassName,
} from '../studioTheme';
import TicketListItem from './TicketListItem';
import TicketFilters, { type TicketFilterValue } from './TicketFilters';
import TicketUserFilters, { type UserTicketFilterValue } from './TicketUserFilters';
import TicketBulkBar, { type TicketBulkPatch } from './TicketBulkBar';

export interface TicketListPaneProps {
  isAdmin: boolean;
  canWrite: boolean;
  isMobile: boolean;
  loading: boolean;
  listError: string | null;
  listMeta: TicketListMeta;
  tickets: ITicketSummary[];
  selectedTicketId?: string;
  adminFilter: TicketFilterValue;
  activeView: string;
  activeFilterCount: number;
  userFilter: UserTicketFilterValue;
  userSearchInput: string;
  userQueryHasFilter: boolean;
  bulkMode: boolean;
  bulkBusy: boolean;
  checkedIds: string[];
  hoverScale: (scale: number, enabled?: boolean) => { scale: number } | undefined;
  tapScale: (scale: number, enabled?: boolean) => { scale: number } | undefined;
  onRefresh: (options?: { page?: number; append?: boolean }) => void;
  onStartCreate: () => void;
  onAdminSearchChange: (value: string) => void;
  onAdminFilterChange: (patch: Partial<TicketFilterValue>) => void;
  onAdminFilterReset: () => void;
  onQuickView: (view: string) => void;
  onExportCsv: () => void;
  onUserSearchChange: (value: string) => void;
  onUserFilterChange: (patch: Partial<UserTicketFilterValue>) => void;
  onUserFilterReset: () => void;
  onToggleBulkMode: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onExitBulk: () => void;
  onBulk: (patch: TicketBulkPatch) => void;
  onToggleCheck: (id: string) => void;
  onOpenTicket: (summary: ITicketSummary) => void;
}

export const TicketListPane: React.FC<TicketListPaneProps> = ({
  isAdmin,
  canWrite,
  isMobile,
  loading,
  listError,
  listMeta,
  tickets,
  selectedTicketId,
  adminFilter,
  activeView,
  activeFilterCount,
  userFilter,
  userSearchInput,
  userQueryHasFilter,
  bulkMode,
  bulkBusy,
  checkedIds,
  hoverScale,
  tapScale,
  onRefresh,
  onStartCreate,
  onAdminSearchChange,
  onAdminFilterChange,
  onAdminFilterReset,
  onQuickView,
  onExportCsv,
  onUserSearchChange,
  onUserFilterChange,
  onUserFilterReset,
  onToggleBulkMode,
  onSelectAll,
  onClearSelection,
  onExitBulk,
  onBulk,
  onToggleCheck,
  onOpenTicket,
}) => {
  return (
    <motion.div
      key="list"
      className={cn(
        // 列表宽度随视口平滑变化：窄屏保住 17rem 可读下限，宽屏最多 26rem，
        // 中间按 24vw 过渡，而不是 21/23/25rem 三档跳变（拉窗口时不会突然抽一下）。
        'w-full flex flex-col md:h-full md:overflow-hidden md:w-[clamp(17rem,24vw,26rem)] md:shrink-0',
        studioPanelClassName,
        'p-0 sm:p-0',
      )}
      initial={isMobile ? { opacity: 0, x: -20 } : { opacity: 0 }}
      animate={{ opacity: 1, x: 0 }}
      exit={isMobile ? { opacity: 0, x: -20 } : undefined}
      transition={{ duration: 0.3 }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 p-3 shrink-0 sm:p-4">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-slate-900 text-white shrink-0">
            <FiFilter size={14} aria-hidden />
          </div>
          <div className="min-w-0">
            <div className={studioEyebrowClassName}>{isAdmin ? 'Admin' : 'History'}</div>
            <div className="text-sm font-semibold text-slate-900 truncate">
              {isAdmin ? '工单广场' : '历史工单'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onRefresh()}
            className={cn(
              studioGhostButtonClassName,
              'h-9 w-9 px-0 py-0 sm:h-9 sm:w-9 sm:px-0 sm:py-0',
              loading && 'text-slate-400',
            )}
            title="刷新列表"
          >
            <FiRefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
          </button>
          {!isAdmin && (
            <motion.button
              onClick={onStartCreate}
              className={cn(studioPrimaryButtonClassName, 'h-9 w-9 px-0 py-0 sm:h-9 sm:w-9 sm:px-0 sm:py-0')}
              whileHover={hoverScale(1.04)}
              whileTap={tapScale(0.96)}
              title="发起新工单"
            >
              <FiPlus size={16} />
            </motion.button>
          )}
        </div>
      </div>

      {isAdmin && (
        <TicketFilters
          value={adminFilter}
          searchInput={adminFilter.q}
          onSearchChange={onAdminSearchChange}
          onChange={onAdminFilterChange}
          onReset={onAdminFilterReset}
          onRefresh={() => onRefresh({ page: 1 })}
          onExport={onExportCsv}
          loading={loading}
          total={listMeta.total}
          shown={tickets.length}
          activeView={activeView}
          onQuickView={onQuickView}
        />
      )}

      {!isAdmin && (
        <TicketUserFilters
          value={userFilter}
          searchInput={userSearchInput}
          onSearchChange={onUserSearchChange}
          onChange={onUserFilterChange}
          onReset={onUserFilterReset}
          onRefresh={() => onRefresh({ page: 1 })}
          loading={loading}
          total={listMeta.total}
          shown={tickets.length}
        />
      )}

      {/* 只读管理员没有写权限：批量入口整个不渲染（服务端同样会拒绝） */}
      {isAdmin && canWrite && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200/80 bg-white px-3 py-2">
          <button
            type="button"
            onClick={onToggleBulkMode}
            aria-pressed={bulkMode}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-900"
          >
            <FiCheckSquare size={11} aria-hidden /> {bulkMode ? '退出批量' : '批量处理'}
          </button>
          {bulkMode && (
            <span className="text-[11px] text-slate-400">勾选工单后使用下方批量动作</span>
          )}
        </div>
      )}

      {isAdmin && canWrite && bulkMode && (
        <TicketBulkBar
          checkedCount={checkedIds.length}
          totalShown={tickets.length}
          busy={bulkBusy}
          onSelectAll={onSelectAll}
          onClearSelection={onClearSelection}
          onExit={onExitBulk}
          onBulk={onBulk}
        />
      )}

      {/* 不加 overscroll-contain：它会把滚轮/触摸手势锁在面板里，
          面板滚到底后无法继续滚动整页（页脚、顶部说明区就够不着了）。 */}
      <div className="flex-1 hover-scrollbar md:overflow-y-auto">
        {loading ? (
          <div className="flex flex-col items-center justify-center p-12 space-y-3">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-slate-900" />
            <span className="text-slate-400 text-sm">加载中...</span>
          </div>
        ) : listError ? (
          <div className="p-8 text-center">
            <FiAlertCircle className="mx-auto mb-2 text-rose-300" size={28} />
            <p className="text-sm text-slate-500">{listError}</p>
            <button
              type="button"
              onClick={() => onRefresh({ page: 1 })}
              className={cn(studioPrimaryButtonClassName, 'mt-3 px-4 py-2 text-xs')}
            >
              重试
            </button>
          </div>
        ) : tickets.length === 0 ? (
          <div className="p-10 text-center">
            <FiInfo className="mx-auto text-slate-200 mb-2" size={32} />
            {isAdmin && activeFilterCount > 0 ? (
              <>
                <p className="text-sm text-slate-500">没有符合当前筛选的工单</p>
                <button
                  type="button"
                  onClick={onAdminFilterReset}
                  className={cn(studioGhostButtonClassName, 'mt-3 px-4 py-2 text-xs normal-case tracking-normal')}
                >
                  清空筛选
                </button>
              </>
            ) : !isAdmin && userQueryHasFilter ? (
              <>
                <p className="text-sm text-slate-500">没有符合条件的工单</p>
                <button
                  type="button"
                  onClick={onUserFilterReset}
                  className={cn(studioGhostButtonClassName, 'mt-3 px-4 py-2 text-xs normal-case tracking-normal')}
                >
                  清空筛选
                </button>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-500">
                  {isAdmin ? '暂无工单数据' : '你还没有提交过工单'}
                </p>
                {!isAdmin && (
                  <button
                    type="button"
                    onClick={onStartCreate}
                    className={cn(studioPrimaryButtonClassName, 'mt-3 px-4 py-2 text-xs')}
                  >
                    发起新工单
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {tickets.map((ticket, idx) => (
              <TicketListItem
                key={ticket._id}
                ticket={ticket}
                index={idx}
                selected={selectedTicketId === ticket._id}
                isAdmin={isAdmin}
                bulkMode={bulkMode}
                checked={checkedIds.includes(ticket._id)}
                onToggleCheck={onToggleCheck}
                onOpen={onOpenTicket}
              />
            ))}
            {listMeta.hasMore && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  onClick={() => onRefresh({ page: listMeta.page + 1, append: true })}
                  className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-900"
                >
                  加载更多（已显示 {tickets.length}/{listMeta.total}）
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
};
