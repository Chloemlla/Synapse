import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import {
  FaDownload,
  FaExclamationTriangle,
  FaEye,
  FaEyeSlash,
  FaPrint,
  FaRedo,
  FaShieldAlt,
  FaTimes,
} from 'react-icons/fa';
import { useNotification } from '../shared/Notification';
import { useSecuritySession } from '../../hooks/useSecuritySession';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { api } from '../../api/api';
import { ModalPortal } from '../modals/ModalPortal';
import { StudioEmptyState, StudioErrorState, StudioLoadingState, StudioModal } from '../studioFeedback';
import {
  studioGhostButtonClassName,
  studioModalCardClassName,
  studioModalCloseButtonClassName,
  studioPrimaryButtonClassName,
} from '../studioTheme';

interface BackupCodesModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface BackupCodesResponse {
  backupCodes: string[];
  remainingCount: number;
  message: string;
}

const BackupCodesModal: React.FC<BackupCodesModalProps> = ({ isOpen, onClose }) => {
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  /**
   * 服务器上**仍可使用**的恢复码数量。
   *
   * 恢复码以哈希入库，明文只在生成那一刻返回一次（G2-14），所以重新打开弹窗时
   * `backupCodes` 必然是空数组 —— 但「空数组」不等于「没有恢复码」。
   * 这两个状态必须分开渲染，否则生成过一次的用户会看到一个空面板，
   * 以为恢复码没生成成功。
   */
  const [remainingCount, setRemainingCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showCodes, setShowCodes] = useState(false);
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const { setNotification } = useNotification();
  const reducedMotion = useReducedMotion();
  // 查看/重生成恢复码属双因素配置类操作，需携带统一的安全会话（见 requireTwoFactorConfigSession）
  const { verificationToken } = useSecuritySession();

  const fetchBackupCodes = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      setShowCodes(false);
      const response = await api.get<BackupCodesResponse>('/api/totp/backup-codes', {
        headers: verificationToken ? { 'x-verification-token': verificationToken } : undefined,
      });
      setBackupCodes(response.data.backupCodes ?? []);
      setRemainingCount(Number(response.data.remainingCount) || 0);
    } catch (error: any) {
      // 404 是「一个都不剩」，不是故障：按空状态渲染（并保留「重新生成」入口），
      // 不要弹错误通知——那会让用户以为恢复码功能坏了。
      if (error.response?.status === 404) {
        setBackupCodes([]);
        setRemainingCount(0);
        return;
      }
      const message = error.response?.data?.error || '获取备用恢复码失败';
      console.error('获取备用恢复码失败:', error);
      setError(message);
      setNotification({ message, type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [setNotification, verificationToken]);

  useEffect(() => {
    if (!isOpen) return;

    void fetchBackupCodes();
  }, [fetchBackupCodes, isOpen]);

  const regenerateBackupCodes = async () => {
    try {
      setRegenerating(true);
      setError('');
      const response = await api.post<BackupCodesResponse>('/api/totp/regenerate-backup-codes', { verificationToken });
      setBackupCodes(response.data.backupCodes ?? []);
      setRemainingCount(Number(response.data.remainingCount) || response.data.backupCodes?.length || 0);
      setShowRegenerateConfirm(false);
      setShowCodes(true);
      setNotification({ message: '恢复码已重新生成', type: 'success' });
    } catch (error: any) {
      const message = error.response?.data?.error || '重新生成备用恢复码失败';
      console.error('重新生成备用恢复码失败:', error);
      setError(message);
      setNotification({ message, type: 'error' });
    } finally {
      setRegenerating(false);
    }
  };

  const downloadBackupCodes = () => {
    if (!showCodes || backupCodes.length === 0) return;

    const content = `Synapse 备用恢复码

重要提示：
- 请妥善保管这些恢复码，它们可以用于在无法使用认证器时登录您的账户
- 每个恢复码只能使用一次
- 如果所有恢复码都用完，您需要重新生成

您的备用恢复码：
${backupCodes.map((code, index) => `${index + 1}. ${code}`).join('\n')}

生成时间：${new Date().toLocaleString('zh-CN')}
剩余数量：${backupCodes.length} 个`;

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `backup-codes-${new Date().toISOString().split('T')[0]}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const printBackupCodes = () => {
    if (!showCodes || backupCodes.length === 0) return;

    const printContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>备用恢复码</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 24px; color: #0f172a; }
          .header { margin-bottom: 24px; }
          .warning { background: #fffbeb; border: 1px solid #fde68a; padding: 16px; margin: 16px 0; border-radius: 12px; }
          .codes { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin: 20px 0; }
          .code { background: #f8fafc; padding: 10px; border: 1px solid #e2e8f0; border-radius: 10px; font-family: monospace; font-size: 16px; text-align: center; }
          .footer { margin-top: 24px; font-size: 12px; color: #64748b; }
          @media print { body { margin: 0; } }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>Synapse 备用恢复码</h1>
        </div>
        <div class="warning">
          请妥善保管这些恢复码。每个恢复码只能使用一次。
        </div>
        <div class="codes">
          ${backupCodes.map((code, index) => `<div class="code">${index + 1}. ${code}</div>`).join('')}
        </div>
        <div class="footer">
          <p>生成时间：${new Date().toLocaleString('zh-CN')}</p>
          <p>剩余数量：${backupCodes.length} 个</p>
        </div>
      </body>
      </html>
    `;

    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(printContent);
      printWindow.document.close();
      printWindow.focus();
      printWindow.print();
      printWindow.close();
    }
  };

  // Esc / 遮罩点击都走这里：先关内层「重新生成」确认，再关主弹窗（焦点陷阱与恢复焦点由 StudioModal 提供）。
  const handleModalClose = useCallback(() => {
    if (regenerating) return;
    if (showRegenerateConfirm) {
      setShowRegenerateConfirm(false);
      return;
    }
    onClose();
  }, [onClose, regenerating, showRegenerateConfirm]);

  return (
    <ModalPortal>
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'never'}>
    <StudioModal
      open={isOpen}
      onClose={handleModalClose}
      labelledBy="backup-codes-title"
      maxWidthClassName="max-w-2xl"
    >
      <div className="max-h-[82vh] overflow-y-auto overscroll-contain pr-1">
              <div className="mb-5 flex items-start justify-between gap-4">
                <div className="flex min-w-0 gap-3">
                  <div className="flex h-9 w-9 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-white">
                    <FaShieldAlt />
                  </div>
                  <div className="min-w-0">
                    <h2 id="backup-codes-title" className="text-xl font-semibold text-slate-900">备用恢复码</h2>
                    <p className="mt-1 text-sm leading-6 text-slate-500">
                      在无法使用认证器时，用恢复码完成登录。
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={regenerating}
                  className={studioModalCloseButtonClassName}
                  aria-label="关闭备用恢复码"
                  title="关闭"
                >
                  <FaTimes className="h-4 w-4" />
                </button>
              </div>

              {loading ? (
                <StudioLoadingState minHeightClassName="min-h-[180px]" text="正在读取恢复码…" />
              ) : error ? (
                <StudioErrorState
                  message={error}
                  onRetry={() => void fetchBackupCodes()}
                />
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-800">
                    <div className="mb-1 flex items-center gap-2 font-semibold">
                      <FaExclamationTriangle />
                      请妥善保存
                    </div>
                    每个恢复码只能使用一次。重新生成后，旧恢复码会立即失效。
                  </div>

                  <div className="min-h-[236px] rounded-2xl border border-slate-200 bg-white/90 p-4">
                    {backupCodes.length === 0 && remainingCount === 0 ? (
                      <StudioEmptyState message="当前没有可用的恢复码。点下方「重新生成」创建一组新的。" />
                    ) : backupCodes.length === 0 ? (
                      /*
                        恢复正常：服务端确认还有 N 个可用恢复码，但明文已不可取回
                        （库存哈希，只在生成那一刻展示一次）。这里必须说清「它们存在、
                        只是看不到明文」，并引导重新生成 —— 而不是显示空状态。
                      */
                      <div className="flex min-h-[204px] flex-col items-center justify-center py-6 text-center">
                        <div className="mx-auto mb-3 flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                          <FaShieldAlt />
                        </div>
                        <p className="text-sm text-slate-500">
                          当前有 <span className="font-semibold text-slate-900">{remainingCount}</span> 个可用恢复码。
                        </p>
                        <p className="mt-2 max-w-sm text-xs leading-5 text-slate-400">
                          出于安全考虑，恢复码只在生成时显示一次，之后无法再次查看。
                          如需保存一份新的明文，请点「重新生成」（旧恢复码会立即失效）。
                        </p>
                      </div>
                    ) : !showCodes ? (
                      <div className="flex min-h-[204px] flex-col items-center justify-center py-6 text-center">
                        <div className="mx-auto mb-3 flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                          <FaShieldAlt />
                        </div>
                        <p className="text-sm text-slate-500">
                          当前有 <span className="font-semibold text-slate-900">{backupCodes.length}</span> 个恢复码。
                        </p>
                      </div>
                    ) : (
                      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                        {backupCodes.map((code, index) => (
                          <div
                            key={code}
                            className="rounded-2xl border border-slate-200 bg-slate-50/80 px-3 py-3 text-center"
                          >
                            <div className="text-[11px] text-slate-500">{index + 1}</div>
                            <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                              {code}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setShowCodes((shown) => !shown)}
                      disabled={backupCodes.length === 0}
                      title={backupCodes.length === 0 ? '恢复码明文只在生成时显示一次' : undefined}
                      className={`${studioPrimaryButtonClassName} disabled:cursor-not-allowed disabled:bg-slate-400`}
                    >
                      {showCodes ? <FaEyeSlash /> : <FaEye />}
                      {showCodes ? '隐藏恢复码' : '查看恢复码'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRegenerateConfirm(true)}
                      className={`${studioGhostButtonClassName} min-h-11 border-rose-200 text-rose-600 hover:border-rose-300 hover:text-rose-700 sm:min-h-0`}
                    >
                      <FaRedo />
                      重新生成
                    </button>
                    <button
                      type="button"
                      onClick={downloadBackupCodes}
                      disabled={!showCodes || backupCodes.length === 0}
                      className={`${studioGhostButtonClassName} min-h-11 sm:min-h-0`}
                    >
                      <FaDownload />
                      下载
                    </button>
                    <button
                      type="button"
                      onClick={printBackupCodes}
                      disabled={!showCodes || backupCodes.length === 0}
                      className={`${studioGhostButtonClassName} min-h-11 sm:min-h-0`}
                    >
                      <FaPrint />
                      打印
                    </button>
                  </div>
                </div>
              )}
            </div>

            <AnimatePresence>
              {showRegenerateConfirm ? (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="fixed inset-0 z-[10070] flex items-center justify-center bg-slate-950/30 p-4 backdrop-blur-sm"
                  onClick={() => {
                    if (!regenerating) setShowRegenerateConfirm(false);
                  }}
                >
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96, y: 18 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 18 }}
                    className={`${studioModalCardClassName} max-w-md max-h-[90vh] overflow-y-auto overscroll-contain`}
                    onClick={(event) => event.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="backup-codes-regenerate-title"
                  >
                    <div className="mb-3 flex items-center gap-3">
                      <div className="flex h-8 w-8 sm:h-10 sm:w-10 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
                        <FaExclamationTriangle />
                      </div>
                      <h3 id="backup-codes-regenerate-title" className="text-lg font-semibold text-slate-900">重新生成恢复码</h3>
                    </div>
                    <p className="text-sm leading-6 text-slate-500">
                      这会替换所有现有恢复码，旧恢复码将无法再使用。
                    </p>
                    <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setShowRegenerateConfirm(false)}
                        className={`${studioGhostButtonClassName} w-full sm:w-auto`}
                        disabled={regenerating}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => void regenerateBackupCodes()}
                        className={`${studioPrimaryButtonClassName} w-full bg-rose-600 hover:bg-rose-700 sm:w-auto`}
                        disabled={regenerating}
                        aria-busy={regenerating}
                      >
                        {regenerating ? '正在生成...' : <><FaRedo />确认生成</>}
                      </button>
                    </div>
                  </motion.div>
                </motion.div>
              ) : null}
            </AnimatePresence>

    </StudioModal>
    </MotionConfig>
    </ModalPortal>
  );
};

export default BackupCodesModal;
