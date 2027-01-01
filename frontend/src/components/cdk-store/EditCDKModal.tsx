import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaEdit, FaSync, FaExclamationTriangle } from 'react-icons/fa';
import { cdksApi, CDK } from '../../api/cdks';
import { resourcesApi, Resource } from '../../api/resources';
import { getBackendErrorMessage } from '../../utils/backendError';
import { useNotification } from '../shared/Notification';
import { localDateTime, loadResourceOptions } from './cdkHelpers';

export interface EditCDKModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  cdk: CDK | null;
}

export function EditCDKModal({ isOpen, onClose, onSuccess, cdk }: EditCDKModalProps) {
  const [formData, setFormData] = useState({
    code: '',
    resourceId: '',
    expiresAt: ''
  });
  const [resources, setResources] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { setNotification } = useNotification();

  // 当cdk变化时，更新表单数据
  useEffect(() => {
    if (cdk) {
      setFormData({
        code: cdk.code,
        resourceId: cdk.resourceId,
        expiresAt: cdk.expiresAt ? localDateTime(new Date(cdk.expiresAt)) : ''
      });
    }
  }, [cdk]);

  useEffect(() => {
    if (isOpen) {
      fetchResources();
    }
  }, [isOpen]);

  const fetchResources = async () => {
    try {
      const options = await loadResourceOptions();
      if (cdk && !options.some(resource => resource.id === cdk.resourceId)) {
        options.push(await resourcesApi.getResource(cdk.resourceId));
      }
      setResources(options);
    } catch (error) {
      console.error('获取资源列表失败:', error);
      setError(getBackendErrorMessage(error, '资源列表加载失败，请重新打开窗口重试'));
      setResources([]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cdk) return;

    // 验证资源ID不为空
    if (!formData.resourceId || formData.resourceId.trim() === '') {
      setError('请选择要关联的资源');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const originalExpiry = cdk.expiresAt ? localDateTime(new Date(cdk.expiresAt)) : '';
      const updateData = {
        code: formData.code,
        resourceId: formData.resourceId,
        ...(formData.expiresAt !== originalExpiry
          ? { expiresAt: formData.expiresAt ? new Date(formData.expiresAt) : null }
          : {}),
      };

      await cdksApi.updateCDK(cdk.id, updateData);

      setNotification({
        message: 'CDK更新成功',
        type: 'success'
      });

      onSuccess();
      onClose();
    } catch (error: any) {
      console.error('更新CDK失败:', error);

      // 处理特定的错误类型
      let errorMessage = '更新CDK失败，请重试';

      if (error?.response?.data?.message) {
        const serverMessage = error.response.data.message;

        if (serverMessage.includes('已使用的CDK无法编辑')) {
          errorMessage = '该CDK已被使用，无法编辑。只有未使用的CDK才能进行编辑操作。';
        } else if (serverMessage.includes('CDK代码已存在')) {
          errorMessage = '该CDK代码已存在，请使用其他代码。';
        } else if (serverMessage.includes('无效的CDK代码格式')) {
          errorMessage = 'CDK代码格式无效，必须是16位大写字母和数字组合。';
        } else if (serverMessage.includes('资源不存在')) {
          errorMessage = '选择的资源不存在，请重新选择资源。';
        } else if (serverMessage.includes('过期时间必须晚于当前时间')) {
          errorMessage = '过期时间必须设置为未来时间。';
        } else {
          errorMessage = serverMessage;
        }
      }

      setError(errorMessage);
      setNotification({
        message: errorMessage,
        type: 'error'
      });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen || !cdk) return null;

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
                <FaEdit className="w-5 h-5 text-blue-500" />
                编辑CDK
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
                <label className="block text-sm font-medium text-slate-700">CDK代码</label>
                <input
                  type="text"
                  required
                  className="mt-1 block w-full rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300"
                  value={formData.code}
                  onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700">选择资源</label>
                <select
                  required
                  className="mt-1 block w-full rounded-2xl border-2 border-slate-200 bg-white/80 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300"
                  value={formData.resourceId}
                  onChange={(e) => setFormData({ ...formData, resourceId: e.target.value })}
                >
                  <option key="default-edit" value="">
                    {resources.length === 0 ? '暂无可用资源' : '请选择资源'}
                  </option>
                  {resources.map((resource, index) => (
                    <option key={`edit-resource-${resource.id}-${index}`} value={resource.id}>
                      {resource.title} - {resource.category}
                    </option>
                  ))}
                </select>
                {resources.length === 0 && (
                  <p className="mt-1 text-xs text-rose-500">
                    暂无可用资源。请先在资源管理中创建资源。
                  </p>
                )}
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
                      更新中...
                    </div>
                  ) : (
                    <div className="flex items-center justify-center gap-2">
                      <FaEdit className="w-4 h-4" />
                      更新CDK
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
