import { useEffect, useState } from 'react';
import { FaExclamationTriangle, FaLaptop, FaShieldAlt } from 'react-icons/fa';
import { getBilibiliCookieSyncStats, type BilibiliCookieSyncStats } from '@/api/bilibiliCookieSync';
import { InfoBadge, InfoMetricCard, InfoPanel, studioEyebrowClassName, studioSecondaryButtonClassName } from '../studioTheme';

/**
 * 管理端「跨设备同步」统计条（嵌在 /admin/bilibili-data 顶部）。
 *
 * 只消费脱敏聚合接口：设备总数、活跃/吊销计数，以及短时间内高频拉取的设备。
 * 页面上没有、也不应该有「在这里看 Cookie」的入口 —— 明文查看仍走超管 + 安全会话的独立路径。
 */
export default function BilibiliSyncDeviceStatsPanel() {
  const [stats, setStats] = useState<BilibiliCookieSyncStats | null>(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    void getBilibiliCookieSyncStats()
      .then(setStats)
      .catch((caught: unknown) => {
        // 403 = 当前管理员没有被授予该页面范围：这属于正常状态，不显示成故障。
        const status = (caught as { response?: { status?: number } })?.response?.status;
        if (status === 403) setStats(null);
        else setError('同步设备统计暂时无法读取。');
      });
  };

  useEffect(() => {
    load();
  }, []);

  if (error) {
    return (
      <InfoPanel compact>
        <div className='flex items-center justify-between gap-3 text-xs text-rose-700'>
          <span className='flex items-center gap-2'><FaExclamationTriangle /> {error}</span>
          <button type='button' className={studioSecondaryButtonClassName} onClick={load}>重试</button>
        </div>
      </InfoPanel>
    );
  }

  if (!stats) return null;

  return (
    <InfoPanel>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='min-w-0'>
          <p className={studioEyebrowClassName}>Cross-device sync</p>
          <h2 className='mt-1 flex items-center gap-2 text-base font-semibold text-slate-900'>
            <FaLaptop /> 跨设备登录态同步
          </h2>
          <p className='mt-1 text-xs leading-6 text-slate-500'>
            浏览器扩展接入的设备。这里只有脱敏元数据；Cookie 明文不经过这条接口。
          </p>
        </div>
        <button type='button' className={studioSecondaryButtonClassName} onClick={load}>刷新统计</button>
      </div>
      <div className='mt-3 grid gap-3 sm:grid-cols-3'>
        <InfoMetricCard label='设备总数' value={stats.totalDevices} icon={FaLaptop} />
        <InfoMetricCard label='活跃设备' value={stats.activeDevices} icon={FaShieldAlt} tone='emerald' />
        <InfoMetricCard label='已吊销' value={stats.revokedDevices} icon={FaShieldAlt} tone='slate' />
      </div>
      <div className='mt-4'>
        <p className='flex items-center gap-2 text-xs font-semibold text-slate-600'>
          <FaExclamationTriangle className='text-amber-500' aria-hidden /> 10 分钟内高频拉取
        </p>
        {stats.suspiciousDevices.length === 0 ? (
          <p className='mt-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500'>没有发现异常拉取。</p>
        ) : (
          <ul className='mt-2 space-y-2'>
            {stats.suspiciousDevices.map((device) => (
              <li key={`${device.userId}-${device.deviceId}`} className='flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800'>
                <span className='min-w-0 break-words'>{device.deviceLabel} · {device.ipMasked}</span>
                <InfoBadge tone='amber'>{device.fetchCount} 次</InfoBadge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </InfoPanel>
  );
}
