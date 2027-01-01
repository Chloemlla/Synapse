import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { FaSync, FaChartBar, FaExclamationTriangle, FaCheckCircle, FaInfoCircle } from 'react-icons/fa';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import { getApiBaseUrl } from '../../api/api';
import {
  studioDangerButtonClassName,
  studioPanelClassName,
  studioSecondaryButtonClassName,
} from '../studioTheme';
import { StudioErrorState, StudioLoadingState } from '../studioFeedback';
import { cn } from '../../utils/cn';
import { secureFetch } from '@/api/secureFetch';


interface MigrationStats {
  totalRecords: number;
  oldDomainRecords: number;
  newDomainRecords: number;
  otherDomainRecords: number;
  otherDomains?: Array<{
    domain: string;
    count: number;
  }>;
}

interface MigrationResult {
  totalChecked: number;
  totalFixed: number;
  fixedUrls: Array<{
    code: string;
    oldTarget: string;
    newTarget: string;
  }>;
}

const ShortUrlMigrationManager: React.FC = () => {
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const { user } = useAuth();
  const canWrite = isSuperAdmin(user?.role);
  const [stats, setStats] = useState<MigrationStats | null>(null);
  const [migrationResult, setMigrationResult] = useState<MigrationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [showOtherDomains, setShowOtherDomains] = useState(false);
  const [statsError, setStatsError] = useState('');
  const reducedMotion = useReducedMotion();

  // 获取迁移统计信息
  const fetchStats = async () => {
    try {
      setLoading(true);
      setStatsError('');
      const response = await secureFetch(`${getApiBaseUrl()}/api/admin/shortlinks/migration-stats`, {
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include'
      });

      if (!response.ok) {
        throw new Error('获取统计信息失败');
      }

      const result = await response.json();
      setStats(result.data);
      setNotification({ message: '统计信息已更新', type: 'success' });
    } catch (error: any) {
      console.error('获取统计信息失败:', error);
      setStatsError('统计信息加载失败，请重试。');
      setNotification({ message: '获取统计信息失败，请重试', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  // 执行迁移
  const executeMigration = async () => {
    if (!canWrite) return;

    const ok = await confirm({
      title: '确认执行该操作？',
      description: '确定要执行短链迁移吗？这将把所有的 ipfs.crossbell.io 域名替换为 ipfs.chloemlla.com',
      tone: 'danger',
      confirmLabel: '确认',
    });
    if (ok) {
      return;
    }

    try {
      setMigrating(true);
      const response = await secureFetch(`${getApiBaseUrl()}/api/admin/shortlinks/migrate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        credentials: 'include'
      });

      if (!response.ok) {
        throw new Error('迁移失败');
      }

      const result = await response.json();
      setMigrationResult(result.data);
      setNotification({ message: result.message || '迁移完成', type: 'success' });

      // 迁移完成后刷新统计信息
      await fetchStats();
    } catch (error: any) {
      console.error('迁移失败:', error);
      setNotification({ message: error.message || '迁移失败', type: 'error' });
    } finally {
      setMigrating(false);
    }
  };

  // 组件加载时获取统计信息
  useEffect(() => {
    fetchStats();
  }, []);

  return (
    <div className="space-y-6">
      {/* 标题和说明 */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-6">
        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 mb-3 flex items-center gap-2">
          <FaSync className="w-6 h-6" />
          短链域名迁移管理
        </h2>
        <div className="text-slate-600 space-y-2">
          <p>此功能用于将短链数据库中的旧域名 <code className="bg-slate-200 px-1 rounded">ipfs.crossbell.io</code> 自动替换为新域名 <code className="bg-slate-200 px-1 rounded">ipfs.chloemlla.com</code></p>
          <div className="flex items-start gap-2 text-sm">
            <FaInfoCircle className="w-4 h-4 text-slate-500 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-semibold text-slate-900">功能说明：</p>
              <ul className="list-disc list-inside space-y-1 mt-1">
                <li>启动时自动检测并修正现有短链</li>
                <li>新增短链时自动修正目标URL</li>
                <li>支持手动触发批量迁移</li>
                <li>提供详细的迁移统计信息</li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* 统计信息卡片 */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={cn(studioPanelClassName, 'p-4')}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
            <FaChartBar className="w-5 h-5 text-emerald-500" />
            迁移统计信息
          </h3>
          <motion.button type="button"
            onClick={fetchStats}
            disabled={loading}
            className={studioSecondaryButtonClassName}
            whileTap={{ scale: 0.95 }}>
            <FaSync className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </motion.button>
        </div>

        {stats ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="rounded-2xl bg-sky-50 p-4 text-center">
                <div className="text-2xl font-bold text-sky-700">{stats.totalRecords}</div>
                <div className="text-sm text-slate-600">总记录数</div>
              </div>
              <div className="rounded-2xl bg-rose-50 p-4 text-center">
                <div className="text-2xl font-bold text-rose-700">{stats.oldDomainRecords}</div>
                <div className="text-sm text-slate-600">旧域名记录</div>
              </div>
              <div className="rounded-2xl bg-emerald-50 p-4 text-center">
                <div className="text-2xl font-bold text-emerald-700">{stats.newDomainRecords}</div>
                <div className="text-sm text-slate-600">新域名记录</div>
              </div>
              <div className="bg-slate-50/80 rounded-2xl p-4 text-center">
                <div className="text-2xl font-bold text-slate-700">{stats.otherDomainRecords}</div>
                <div className="text-sm text-slate-600">其他域名记录</div>
              </div>
            </div>

            {/* 其他域名详细信息 */}
            {stats.otherDomains && stats.otherDomains.length > 0 && (
              <div className="bg-slate-50/80 rounded-2xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="font-semibold text-slate-700">其他域名详情</h4>
                  <button type="button"
                    onClick={() => setShowOtherDomains(!showOtherDomains)}
                    className="flex min-h-11 items-center gap-1 text-sm font-medium text-sky-700 hover:text-sky-800">
                    {showOtherDomains ? '收起' : '展开'}
                    <svg
                      className={`w-4 h-4 transition-transform ${showOtherDomains ? 'rotate-180' : ''}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                </div>

                {showOtherDomains && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="space-y-2"
                  >
                    <div className="text-sm text-slate-600 mb-2">
                      发现 {stats.otherDomains.length} 个不同的其他域名：
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {stats.otherDomains.map((domainInfo, index) => (
                        <div key={index} className="rounded-2xl border border-slate-200 bg-white/80 p-3 backdrop-blur-xl">
                          <div className="flex items-center justify-between">
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium text-slate-800 truncate" title={domainInfo.domain}>
                                {domainInfo.domain}
                              </div>
                              <div className="text-xs text-slate-500 mt-1">
                                {domainInfo.count} 条记录
                              </div>
                            </div>
                            <div className="ml-2 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                              {((domainInfo.count / stats.totalRecords) * 100).toFixed(1)}%
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </div>
            )}
          </div>
        ) : loading ? (
          <StudioLoadingState minHeightClassName="min-h-[200px]" />
        ) : statsError ? (
          <StudioErrorState message={statsError} onRetry={() => void fetchStats()} />
        ) : (
          <div className="py-8 text-center text-slate-500">暂无统计信息</div>
        )}
      </motion.div>

      {/* 迁移操作卡片 */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={cn(studioPanelClassName, 'p-4')}
      >
        <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold text-slate-800">
          <FaExclamationTriangle className="w-5 h-5 text-amber-500" />
          迁移操作
        </h3>

        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-start gap-2">
              <FaExclamationTriangle className="w-5 h-5 text-amber-500 mt-0.5 flex-shrink-0" />
              <div className="text-sm text-amber-800">
                <p className="font-semibold mb-1 flex items-center gap-2">
                  <FaExclamationTriangle className="text-amber-500" />
                  注意事项：
                </p>
                <ul className="list-disc list-inside space-y-1">
                  <li>迁移操作不可逆，请谨慎执行</li>
                  <li>建议在执行前备份数据库</li>
                  <li>迁移过程中请勿关闭服务器</li>
                  <li>大量数据迁移可能需要较长时间</li>
                </ul>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-4">
            <motion.button type="button"
              onClick={executeMigration}
              disabled={migrating || (stats?.oldDomainRecords === 0) || !canWrite}
              className={studioDangerButtonClassName}
              whileTap={{ scale: 0.95 }}>
              <FaSync className={`w-4 h-4 ${migrating ? 'animate-spin' : ''}`} />
              {migrating ? '迁移中...' : '执行迁移'}
            </motion.button>

            {stats?.oldDomainRecords === 0 && (
              <div className="flex items-center gap-2 text-emerald-600">
                <FaCheckCircle className="w-5 h-5" />
                <span className="text-sm">无需迁移，所有短链已使用新域名</span>
              </div>
            )}
          </div>
        </div>
      </motion.div>

      {/* 迁移结果 */}
      <AnimatePresence>
        {migrationResult && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className={cn(studioPanelClassName, 'p-4 border-emerald-200')}
          >
            <h3 className="text-lg font-semibold text-slate-800 mb-4 flex items-center gap-2">
              <FaCheckCircle className="w-5 h-5 text-emerald-500" />
              迁移结果
            </h3>

            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-2xl bg-sky-50 p-4 text-center">
                  <div className="text-2xl font-bold text-sky-700">{migrationResult.totalChecked}</div>
                  <div className="text-sm text-slate-600">检查记录数</div>
                </div>
                <div className="rounded-2xl bg-emerald-50 p-4 text-center">
                  <div className="text-2xl font-bold text-emerald-700">{migrationResult.totalFixed}</div>
                  <div className="text-sm text-slate-600">修正记录数</div>
                </div>
              </div>

              {migrationResult.fixedUrls.length > 0 && (
                <div>
                  <h4 className="font-semibold text-slate-700 mb-2">修正详情：</h4>
                  <div className="max-h-60 overflow-y-auto space-y-2">
                    {migrationResult.fixedUrls.map((item, index) => (
                      <div key={index} className="bg-slate-50/80 rounded-2xl p-3 text-sm">
                        <div className="font-medium text-slate-800">短链码: {item.code}</div>
                        <div className="text-slate-600 mt-1">
                          <div className="text-rose-600 line-through">{item.oldTarget}</div>
                          <div className="text-emerald-600">→ {item.newTarget}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default ShortUrlMigrationManager; 