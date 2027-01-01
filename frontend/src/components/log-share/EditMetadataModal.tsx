import React from 'react';
import ReactDOM from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { FaEdit, FaTimes } from 'react-icons/fa';
import { studioEyebrowPillClassName } from '../studioTheme';
import { inputClass, primaryButtonClass, secondaryButtonClass } from './logShareStyles';

export interface EditMetadataModalProps {
  isOpen: boolean;
  canWrite: boolean;
  editFileName: string;
  editNote: string;
  onEditFileNameChange: (value: string) => void;
  onEditNoteChange: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}

export const EditMetadataModal: React.FC<EditMetadataModalProps> = ({
  isOpen,
  canWrite,
  editFileName,
  editNote,
  onEditFileNameChange,
  onEditNoteChange,
  onClose,
  onSave,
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
                  <FaEdit className="text-[10px]" /> EDIT
                </div>
                <h3 className="mt-3 text-xl font-semibold text-slate-900">编辑日志元数据</h3>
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
                <label className="mb-1 block text-sm font-medium text-slate-700">文件名（可选）</label>
                <input
                  className={inputClass}
                  placeholder="例如：error-2025-08-10.txt"
                  value={editFileName}
                  onChange={(e) => onEditFileNameChange(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">备注（可选）</label>
                <textarea
                  className={`${inputClass} min-h-[100px]`}
                  placeholder="补充说明、标签等"
                  value={editNote}
                  onChange={(e) => onEditNoteChange(e.target.value)}
                />
              </div>
            </div>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                className={secondaryButtonClass}
                onClick={onClose}
              >
                取消
              </button>
              {canWrite && (
                <button
                  className={primaryButtonClass}
                  onClick={onSave}
                >
                  保存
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
