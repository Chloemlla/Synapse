import React from 'react';
import { QRCodeSVG } from 'qrcode.react';

export interface ShareCardProps {
  accuracyPercent: number;
  confirmedCount: number;
  topMisconceptions: Array<{ id: string; label: string; status: 'confirmed' | 'suspected' }>;
  lunarLine: string;
  dateLine: string;
  shareUrl: string;
}

/**
 * 分享卡：纯静态渲染，交给 html2canvas 截图。
 * 不含任何用户身份信息——只放分数区间、误概念名称与当天日期。
 */
export const ShareCard = React.forwardRef<HTMLDivElement, ShareCardProps>(function ShareCard(
  { accuracyPercent, confirmedCount, topMisconceptions, lunarLine, dateLine, shareUrl },
  ref,
) {
  return (
    <div
      ref={ref}
      className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-slate-900"
      style={{ fontFamily: 'inherit' }}
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-sky-700">天时 · 中国人的时间课</p>
      <h3 className="mt-3 text-2xl font-semibold leading-snug">
        我以为我懂二十四节气，
        <br />
        结果错在 {confirmedCount} 条常识上
      </h3>

      <div className="mt-5 flex items-center gap-4">
        <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-2xl bg-slate-900 text-white">
          <span className="text-2xl font-semibold">{accuracyPercent}%</span>
          <span className="text-[10px] text-slate-300">正确率</span>
        </div>
        <div className="min-w-0 text-xs leading-5 text-slate-600">
          <p className="break-words">{lunarLine}</p>
          <p className="break-words text-slate-400">{dateLine}</p>
        </div>
      </div>

      {topMisconceptions.length > 0 && (
        <ul className="mt-5 space-y-2">
          {topMisconceptions.map((item) => (
            <li key={item.id} className="flex items-start gap-2 text-xs leading-5 text-slate-700">
              <span
                className={
                  item.status === 'confirmed'
                    ? 'mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500'
                    : 'mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500'
                }
              />
              <span className="min-w-0 break-words">{item.label}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 flex items-end justify-between gap-4 border-t border-slate-100 pt-4">
        <div className="min-w-0 text-[11px] leading-5 text-slate-500">
          <p>20 题诊断 · 天象实时计算</p>
          <p className="break-all text-slate-400">{shareUrl}</p>
        </div>
        <QRCodeSVG value={shareUrl} size={64} level="M" />
      </div>
    </div>
  );
});

export default ShareCard;
