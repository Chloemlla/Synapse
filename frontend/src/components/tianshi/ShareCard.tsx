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

const SERIF = '"Songti SC","STSong","Noto Serif SC","Source Han Serif SC","SimSun",serif';

/**
 * 分享卡：纯静态渲染，交给 html2canvas 截图。
 * 不含任何用户身份信息——只放分数区间、误概念名称与当天日期。
 *
 * 版式取「一纸一印」：左侧竖排朱印标题，右侧是正文与二维码。
 * 不用渐变与阴影叠层，截图后不会因为浏览器渲染差异变形。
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
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold tracking-[0.3em] text-rose-700">天时 · 中国人的时间课</p>
          <h3 className="mt-3 text-2xl font-semibold leading-snug" style={{ fontFamily: SERIF }}>
            我以为我懂二十四节气，
            <br />
            结果错在 {confirmedCount} 条常识上
          </h3>
        </div>
        <span
          className="inline-flex shrink-0 flex-col items-center justify-center rounded-2xl bg-rose-700 px-2 py-2 text-white"
          aria-hidden
        >
          <span className="text-sm font-semibold leading-5 tracking-[0.1em] [writing-mode:vertical-rl]" style={{ fontFamily: SERIF }}>
            天时
          </span>
        </span>
      </div>

      <div className="mt-5 flex items-center gap-4">
        <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-900">
          <span className="text-2xl font-semibold leading-none" style={{ fontFamily: SERIF }}>
            {accuracyPercent}%
          </span>
          <span className="mt-1 text-[10px] text-slate-500">正确率</span>
        </div>
        <div className="min-w-0 text-xs leading-5 text-slate-600">
          <p className="break-words">{lunarLine}</p>
          <p className="break-words text-slate-400">{dateLine}</p>
        </div>
      </div>

      {topMisconceptions.length > 0 && (
        <>
          <div className="mt-5 h-px w-full bg-slate-200" />
          <ul className="mt-3 space-y-2">
            {topMisconceptions.map((item, index) => (
              <li key={item.id} className="flex items-start gap-2 text-xs leading-5 text-slate-700">
                <span className="mt-0.5 shrink-0 text-[10px] font-semibold text-slate-400">{index + 1}</span>
                <span
                  className={
                    item.status === 'confirmed'
                      ? 'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500'
                      : 'mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500'
                  }
                />
                <span className="min-w-0 break-words">{item.label}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="mt-6 flex items-end justify-between gap-4 border-t border-slate-200 pt-4">
        <div className="min-w-0 text-[11px] leading-5 text-slate-500">
          <p>50 题诊断 · 天象实时计算</p>
          <p className="break-all text-slate-400">{shareUrl}</p>
        </div>
        <QRCodeSVG value={shareUrl} size={64} level="M" />
      </div>
    </div>
  );
});

export default ShareCard;
