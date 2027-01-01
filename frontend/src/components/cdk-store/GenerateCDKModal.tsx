import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaPlus, FaSync, FaExclamationTriangle } from 'react-icons/fa';
import { cdksApi } from '../../api/cdks';
import { Resource } from '../../api/resources';
import { getApiBaseUrl } from '../../api/api';
import { getBackendErrorMessage } from '../../utils/backendError';
import { useNotification } from '../shared/Notification';
import { loadResourceOptions } from './cdkHelpers';

export interface GenerateCDKModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function GenerateCDKModal({ isOpen, onClose, onSuccess }: GenerateCDKModalProps) {
  const [formData, setFormData] = useState({
    resourceId: '',
    count: 1,
    expiresAt: ''
  });
  const [resources, setResources] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { setNotification } = useNotification();

  useEffect(() => {
    if (isOpen) {
      fetchResources();
    }
  }, [isOpen]);

  const fetchResources = async () => {
    try {
      setResources(await loadResourceOptions());
    } catch (error) {
      console.error('获取资源列表失败:', error);
      setError(getBackendErrorMessage(error, '资源列表加载失败，请重新打开窗口重试'));
      setResources([]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // 验证资源ID不为空
    if (!formData.resourceId || formData.resourceId.trim() === '') {
      setError('请选择要生成CDK的资源');
      return;
    }

    setLoading(true);
    setError('');

    try {
      console.log('准备生成CDK，参数:', {
        resourceId: formData.resourceId,
        count: formData.count,
        expiresAt: formData.expiresAt
      });
      const expiresAt = formData.expiresAt ? new Date(formData.expiresAt) : undefined;
      await cdksApi.generateCDKs(formData.resourceId, formData.count, expiresAt);

      setNotification({
        message: `成功生成 ${formData.count} 个CDK`,
        type: 'success'
      });

      onSuccess();
      onClose();
      // 重置表单
      setFormData({
        resourceId: '',
        count: 1,
        expiresAt: ''
      });
    } catch (error) {
      console.error('生成CDK失败:', error);
      setError('生成CDK失败，请重试');
      setNotification({
        message: '生成CDK失败，请重试',
        type: 'error'
      });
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
          className="relative top-0 sm:top-20 mx-auto my-4 sm:my-0 p-4 sm:p-5 border w-full max-w-md sm:w-96 shadow-lg rounded-2xl bg-white/80 backdrop-blur-xl max-h-[95vh] overflow-y-auto"
        >
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
                <FaPlus className="w-5 h-5 text-slate-500" />
                生成CDK
              </h3>
              <button type="button"
                onClick={onClose}
                className="text-slate-400 hover:text-slate-600 transition-colors p-1"
              >
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3 sm:space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700">选择资源</label>
                <select
                  required
                  className="mt-1 block w-full rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300"
                  value={formData.resourceId}
                  onChange={(e) => {
                    console.log('选择的资源ID:', e.target.value);
                    setFormData({ ...formData, resourceId: e.target.value });
                  }}
                >
                  <option key="default-generate" value="">
                    {resources.length === 0 ? '暂无可用资源' : '请选择资源'}
                  </option>
                  {resources.map((resource, index) => {
                    console.log('渲染资源选项:', resource);
                    return (
                      <option key={`generate-resource-${resource.id}-${index}`} value={resource.id}>
                        {resource.title} - {resource.category}
                      </option>
                    );
                  })}
                </select>
                {resources.length === 0 && (
                  <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-2xl">
                    <p className="text-xs text-amber-700 mb-2">
                      暂无可用资源。请先创建资源或初始化测试数据。
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const response = await fetch(`${getApiBaseUrl()}/api/resources/init-test`, {
                            method: 'POST',
                            headers: {
                              'Content-Type': 'application/json'
                            },
                            credentials: 'include',
                          });
                          if (response.ok) {
                            fetchResources(); // 重新获取资源列表
                            setNotification({ message: '测试资源初始化成功！', type: 'success' });
                          } else {
                            setNotification({ message: '初始化失败，请检查权限', type: 'error' });
                          }
                        } catch (error) {
                          console.error('初始化测试资源失败:', error);
                          setNotification({ message: '初始化失败', type: 'error' });
                        }
                      }}
                      className="px-3 py-1 bg-amber-500 text-white text-xs rounded-2xl hover:bg-amber-600 transition"
                    >
                      初始化测试资源
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">生成数量</label>
                <input
                  type="number"
                  min="1"
                  max="5000"
                  required
                  className="mt-1 block w-full rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300"
                  value={formData.count}
                  onChange={(e) => setFormData({ ...formData, count: parseInt(e.target.value) || 1 })}
                />
                <p className="mt-1 text-xs text-slate-500">单次最多可生成5000个CDK，数据库最多支持10万个CDK</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">过期时间（可选）</label>
                <input
                  type="datetime-local"
                  className="mt-1 block w-full rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300"
                  value={formData.expiresAt}
                  onChange={(e) => setFormData({ ...formData, expiresAt: e.target.value })}
                />
                <p className="mt-1 text-xs text-slate-500">留空表示永不过期</p>
              </div>

              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="text-rose-600 text-sm bg-rose-50 p-3 rounded-2xl border border-rose-200 flex items-center gap-2"
                >
                  <FaExclamationTriangle className="w-4 h-4" />
                  {error}
                </motion.div>
              )}

              <div className="flex flex-col sm:flex-row justify-end space-y-3 sm:space-y-0 sm:space-x-3">
                <motion.button
                  type="button"
                  onClick={onClose}
                  className="w-full rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:text-slate-900 sm:w-auto transition-all duration-200"
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                >
                  取消
                </motion.button>
                <motion.button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-2xl border border-transparent bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-all duration-200 hover:bg-slate-800 disabled:opacity-50 sm:w-auto"
                  whileHover={!loading ? { scale: 1.02 } : {}}
                  whileTap={!loading ? { scale: 0.98 } : {}}
                >
                  {loading ? (
                    <div className="flex items-center justify-center gap-2">
                      <FaSync className="animate-spin w-4 h-4" />
                      生成中...
                    </div>
                  ) : (
                    <div className="flex items-center justify-center gap-2">
                      <FaPlus className="w-4 h-4" />
                      生成CDK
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
