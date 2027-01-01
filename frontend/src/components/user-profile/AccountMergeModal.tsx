import React from 'react';
import { m } from 'framer-motion';
import { FaExclamationCircle } from 'react-icons/fa';
import { cn } from '../../utils/cn';
import { studioModalCardClassName, studioModalOverlayClassName } from '../studioTheme';
import {
  displayFont,
  getMergeStrategyLabel,
  type AccountMergePreview,
} from './profileHelpers';

export interface AccountMergeModalProps {
  isOpen: boolean;
  mergePreview: AccountMergePreview | null;
  mergeItemTotal: number;
  includeApiKeysInMerge: boolean;
  includeOAuthClientsInMerge: boolean;
  acknowledgeMergeRisks: boolean;
  submitting: boolean;
  onIncludeApiKeysChange: (checked: boolean) => void;
  onIncludeOAuthClientsChange: (checked: boolean) => void;
  onAcknowledgeRisksChange: (checked: boolean) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export const AccountMergeModal: React.FC<AccountMergeModalProps> = ({
  isOpen,
  mergePreview,
  mergeItemTotal,
  includeApiKeysInMerge,
  includeOAuthClientsInMerge,
  acknowledgeMergeRisks,
  submitting,
  onIncludeApiKeysChange,
  onIncludeOAuthClientsChange,
  onAcknowledgeRisksChange,
  onClose,
  onConfirm,
}) => {
  if (!isOpen || !mergePreview) return null;

  return (
    <div
      className={cn(studioModalOverlayClassName, 'overflow-y-auto')}
      onClick={onClose}
    >
      <m.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className={cn(studioModalCardClassName, 'max-w-2xl p-5 sm:p-7 max-h-[90vh] overflow-y-auto overscroll-contain')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start gap-3">
          <div className="flex h-9 w-9 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
            <FaExclamationCircle />
          </div>
          <div className="min-w-0">
            <h3 className="text-xl font-semibold text-slate-900" style={{ fontFamily: displayFont }}>
              账号合并预览
            </h3>
            <div className="mt-1 text-sm text-slate-500">
              {mergePreview.provider === 'google' ? 'Google' : 'Linux.do'} · {mergeItemTotal} 项
            </div>
          </div>
        </div>

        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">源账号</div>
            <div className="mt-2 text-sm font-semibold text-slate-900">{mergePreview.sourceAccount.username}</div>
            <div className="mt-1 break-all text-[12px] text-slate-500">{mergePreview.sourceAccount.email}</div>
            <div className="mt-2 text-[12px] text-slate-500">
              {mergePreview.sourceAccount.role} · {mergePreview.sourceAccount.accountStatus}
            </div>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-600">目标账号</div>
            <div className="mt-2 text-sm font-semibold text-slate-900">{mergePreview.targetAccount.username}</div>
            <div className="mt-1 break-all text-[12px] text-slate-600">{mergePreview.targetAccount.email}</div>
            <div className="mt-2 text-[12px] text-slate-600">
              {mergePreview.targetAccount.role} · {mergePreview.targetAccount.accountStatus}
            </div>
          </div>
        </div>

        <div className="mt-5">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">迁移项目</div>
          <div className="grid min-w-0 max-h-56 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {mergePreview.mergeItems.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-white px-3 py-2 text-[12px]"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-slate-800">{item.label}</span>
                  <span className="text-slate-400">{getMergeStrategyLabel(item.strategy)}</span>
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                  {item.count}
                </span>
              </div>
            ))}
          </div>
        </div>

        {mergePreview.riskItems.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-rose-400">风险项</div>
            <div className="space-y-2">
              {mergePreview.riskItems.map((risk) => (
                <div
                  key={risk.key}
                  className={`rounded-2xl border px-3 py-2 text-[12px] leading-5 ${
                    risk.blocking
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : risk.severity === 'high'
                        ? 'border-amber-200 bg-amber-50 text-amber-700'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  <div className="font-semibold">{risk.label}</div>
                  <div>{risk.message}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 space-y-2 rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 text-[13px] text-slate-700">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={includeApiKeysInMerge}
              onChange={(event) => onIncludeApiKeysChange(event.target.checked)}
              className="mt-0.5"
            />
            <span>迁移 API Key 和计费记录</span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={includeOAuthClientsInMerge}
              onChange={(event) => onIncludeOAuthClientsChange(event.target.checked)}
              className="mt-0.5"
            />
            <span>迁移第三方应用；已发放的授权会随之失效，用户需要重新授权</span>
          </label>
          {mergePreview.requiresRiskAcknowledgement && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={acknowledgeMergeRisks}
                onChange={(event) => onAcknowledgeRisksChange(event.target.checked)}
                className="mt-0.5"
              />
              <span>确认风险项</span>
            </label>
          )}
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="inline-flex items-center justify-center rounded-full bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-200 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={
              submitting ||
              !mergePreview.canConfirm ||
              (mergePreview.requiresRiskAcknowledgement && !acknowledgeMergeRisks)
            }
            className="inline-flex items-center justify-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting && <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />}
            确认合并
          </button>
        </div>
      </m.div>
    </div>
  );
};
