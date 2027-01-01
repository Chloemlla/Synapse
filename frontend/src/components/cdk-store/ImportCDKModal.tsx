import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaSync, FaExclamationTriangle, FaUpload } from 'react-icons/fa';
import { cdksApi } from '../../api/cdks';
import { useNotification } from '../shared/Notification';

export interface ImportCDKModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function ImportCDKModal({ isOpen, onClose, onSuccess }: ImportCDKModalProps) {
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<null | {
    importedCount: number;
    skippedCount: number;
    errorCount: number;
    errors: string[];
  }>(null);
  const { setNotification } = useNotification();

  useEffect(() => {
    if (isOpen) {
      // reset state on open
      setContent('');
      setError('');
      setResult(null);
      setLoading(false);
    }
  }, [isOpen]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setContent((prev) => (prev ? prev + '\n' + text : text));
    } catch (err) {
      console.error('读取文件失败:', err);
      setNotification({ message: '读取文件失败', type: 'error' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content || content.trim() === '') {
      setError('请输入或上传要导入的内容');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await cdksApi.importCDKs(content);
      setResult(res);
      setNotification({
        message: `导入完成：成功 ${res.importedCount}，跳过 ${res.skippedCount}，错误 ${res.errorCount}`,
        type: res.errorCount > 0 ? 'warning' : 'success'
      });
      onSuccess();
    } catch (err: any) {
      console.error('导入CDK失败:', err);
      const msg = err?.response?.data?.message || '导入失败，请重试';
      setError(msg);
      setNotification({ message: msg, type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[10050] h-full w-full overflow-y-auto bg-black/40 p-4 sm:p-0"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.9, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.9, y: 20 }}
          className="relative top-0 sm:top-16 mx-auto my-4 sm:my-0 p-4 sm:p-5 border w-full max-w-2xl shadow-lg rounded-2xl bg-white/80 backdrop-blur-xl max-h-[95vh] overflow-y-auto"
        >
          <div className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
                <FaUpload className="w-5 h-5 text-slate-500" />
                导入CDK
              </h3>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors p-1">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <label className="block text-sm font-medium text-slate-700">导入内容</label>
                <textarea
                  className="w-full h-48 rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-3 font-mono text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300"
                  placeholder="粘贴要导入的CDK文本。支持每行一个或JSON字段组合，字段名可为 code/resourceId/expiresAt 的变体。"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                />
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 cursor-pointer">
                    <input type="file" accept=".txt,.csv,.json" className="hidden" onChange={handleFileChange} />
                    <FaUpload className="w-4 h-4 mr-2" /> 从文件添加
                  </label>
                  <span className="text-xs text-slate-500">已输入 {content ? content.split('\n').filter(l=>l.trim()).length : 0} 行</span>
                </div>
              </div>

              {error && (
                <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="text-rose-600 text-sm bg-rose-50 p-3 rounded-2xl border border-rose-200 flex items-center gap-2">
                  <FaExclamationTriangle className="w-4 h-4" />
                  {error}
                </motion.div>
              )}

              {result && (
                <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-3 text-sm">
                  <div className="font-medium mb-2">导入结果</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                    <div className="text-emerald-700">成功: {result.importedCount}</div>
                    <div className="text-amber-700">跳过: {result.skippedCount}</div>
                    <div className="text-rose-700">错误: {result.errorCount}</div>
                  </div>
                  {result.errors && result.errors.length > 0 && (
                    <div className="mt-2">
                      <div className="text-slate-700 mb-1">错误详情(最多10条):</div>
                      <ul className="list-disc list-inside space-y-1 text-rose-700">
                        {result.errors.map((errMsg, idx) => (
                          <li key={`import-error-${idx}`}>{errMsg}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row justify-end gap-3">
                <motion.button
                  type="button"
                  onClick={onClose}
                  className="w-full rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 sm:w-auto"
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                >
                  关闭
                </motion.button>
                <motion.button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-2xl bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 sm:w-auto"
                  whileHover={!loading ? { scale: 1.02 } : {}}
                  whileTap={!loading ? { scale: 0.98 } : {}}
                >
                  {loading ? (
                    <div className="flex items-center justify-center gap-2">
                      <FaSync className="animate-spin w-4 h-4" />
                      导入中...
                    </div>
                  ) : (
                    <div className="flex items-center justify-center gap-2">
                      <FaUpload className="w-4 h-4" />
                      开始导入
                    </div>
                  )}
                </motion.button>
              </div>
            </form>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
