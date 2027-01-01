import React from 'react';
import ReactDOM from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { FaArchive, FaCompress, FaTimes } from 'react-icons/fa';
import { studioEyebrowPillClassName } from '../studioTheme';
import { inputClass, primaryButtonClass, secondaryButtonClass } from './logShareStyles';

export interface CreateArchiveModalProps {
  isOpen: boolean;
  canWrite: boolean;
  adminPassword: string;
  archiveLoading: boolean;
  archiveName: string;
  includePattern: string;
  excludePattern: string;
  onArchiveNameChange: (value: string) => void;
  onIncludePatternChange: (value: string) => void;
  onExcludePatternChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export const CreateArchiveModal: React.FC<CreateArchiveModalProps> = ({
  isOpen,
  canWrite,
  adminPassword,
  archiveLoading,
  archiveName,
  includePattern,
  excludePattern,
  onArchiveNameChange,
  onIncludePatternChange,
  onExcludePatternChange,
  onClose,
  onConfirm,
}) => {
  return ReactDOM.createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.div
            className="relative w-full max-w-lg overflow-y-auto max-h-[90vh] overscroll-contain rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-sm backdrop-blur-xl sm:p-8"
            initial={{ scale: 0.95, y: 20, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.95, y: 20, opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className={studioEyebrowPillClassName}>
                  <FaArchive className="text-[10px]" /> ARCHIVE
                </div>
                <h3 className="mt-3 text-xl font-semibold text-slate-900">创建日志归档</h3>
              </div>
              <button
                className="inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-white/80 p-2 text-slate-500 transition hover:border-slate-300 hover:text-slate-900"
                onClick={onClose}
                aria-label="关闭"
              >
                <FaTimes className="text-xs" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">归档名称（可选）</label>
                <input
                  className={inputClass}
                  placeholder="留空将自动生成时间戳名称"
                  value={archiveName}
                  onChange={(e) => onArchiveNameChange(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">包含模式（正则表达式，可选）</label>
                <input
                  className={inputClass}
                  placeholder="例如: \.log$ 只包含.log文件"
                  value={includePattern}
                  onChange={(e) => onIncludePatternChange(e.target.value)}
                />
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">排除模式（正则表达式，可选）</label>
                <input
                  className={inputClass}
                  placeholder="例如: temp 排除包含temp的文件"
                  value={excludePattern}
                  onChange={(e) => onExcludePatternChange(e.target.value)}
                />
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 text-sm leading-6 text-slate-600">
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">归档流程</div>
                <div className="space-y-1 text-xs text-slate-600">
                  <div>1. 扫描日志目录中的文件</div>
                  <div>2. 根据模式过滤文件</div>
                  <div>3. 使用 gzip 压缩文件</div>
                  <div>4. 上传压缩文件到 IPFS</div>
                  <div>5. 删除本地压缩文件</div>
                  <div>6. 保存归档元数据</div>
                </div>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                className={secondaryButtonClass}
                onClick={onClose}
                disabled={archiveLoading}
              >
                取消
              </button>
              {canWrite && (
                <button
                  className={primaryButtonClass}
                  onClick={onConfirm}
                  disabled={archiveLoading || !adminPassword}
                >
                  {archiveLoading ? (
                    <>
                      <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      创建中...
                    </>
                  ) : (
                    <>
                      <FaCompress className="text-xs" />
                      创建归档
                    </>
                  )}
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
};
