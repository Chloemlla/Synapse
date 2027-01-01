import React from 'react';
import ReactDOM from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { FaLock } from 'react-icons/fa';
import { studioEyebrowPillClassName } from '../studioTheme';
import { inputClass, primaryButtonClass, secondaryButtonClass } from './logShareStyles';

export interface PasswordModalProps {
  isOpen: boolean;
  adminPassword: string;
  onAdminPasswordChange: (value: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

export const PasswordModal: React.FC<PasswordModalProps> = ({
  isOpen,
  adminPassword,
  onAdminPasswordChange,
  onConfirm,
  onClose,
}) => {
  return ReactDOM.createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/40 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <motion.div
            className="relative w-full max-w-sm overflow-y-auto max-h-[90vh] overscroll-contain rounded-2xl border border-slate-200 bg-white/95 p-8 shadow-sm backdrop-blur-xl"
            initial={{ scale: 0.95, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 20 }}
            transition={{ duration: 0.25 }}
          >
            <div className={studioEyebrowPillClassName}>
              <FaLock className="text-[10px]" /> AUTH
            </div>
            <h3 className="mt-4 text-lg font-semibold text-slate-900">请输入管理员密码</h3>
            <input
              type="password"
              className={`mt-4 ${inputClass}`}
              value={adminPassword}
              onChange={(e) => onAdminPasswordChange(e.target.value)}
              autoFocus
              placeholder="管理员密码"
              onKeyDown={(e) => {
                if (e.key === 'Enter') onConfirm();
              }}
            />
            <div className="mt-5 flex gap-2">
              <button
                className={`${primaryButtonClass} flex-1`}
                onClick={onConfirm}
                disabled={!adminPassword}
              >
                查询日志
              </button>
              <button
                className={`${secondaryButtonClass} flex-1 justify-center`}
                onClick={onClose}
              >
                取消
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
};
