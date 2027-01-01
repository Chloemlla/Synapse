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
  const headline =
    confirmedCount > 0 ? (
      <>
        我以为我懂二十四节气，
        <br />
        结果错在 <span className="tabular-nums text-rose-700">{confirmedCount}</span> 条常识上
      </>
    ) : topMisconceptions.length > 0 ? (
      <>
        我以为我懂二十四节气，
        <br />
        只差再核对 <span className="tabular-nums text-amber-700">{topMisconceptions.length}</span> 条细节
      </>
    ) : (
      <>
        二十四节气与月相常识，
        <br />
        这一轮全部答对
      </>
    );

  return (
    <div
      ref={ref}
      className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-slate-200 border-t-2 border-t-rose-700/70 bg-white p-6 text-slate-900"
      style={{ fontFamily: 'inherit' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-[0.24em] text-rose-700">天时 · 中国人的时间课</p>
          <h3 className="mt-3 break-words text-2xl font-semibold leading-snug" style={{ fontFamily: SERIF }}>
            {headline}
          </h3>
        </div>
        <span
          className="inline-flex shrink-0 flex-col items-center justify-center rounded-2xl bg-rose-700 p-1.5 text-white"
          aria-hidden
        >
          <span className="flex items-center justify-center rounded-2xl border border-white/40 px-1.5 py-2">
            <span
              className="text-sm font-semibold leading-5 tracking-[0.14em] [writing-mode:vertical-rl]"
              style={{ fontFamily: SERIF }}
            >
              天时
            </span>
          </span>
        </span>
      </div>

      <div className="mt-5 flex items-center gap-4">
        <div className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-900">
          <span className="text-2xl font-semibold leading-none tabular-nums" style={{ fontFamily: SERIF }}>
            {accuracyPercent}%
          </span>
          <span className="mt-1.5 text-[11px] tracking-[0.08em] text-slate-500">正确率</span>
        </div>
        <div className="min-w-0 space-y-1 text-xs leading-5 text-slate-600">
          <p className="break-words font-medium text-slate-700">{lunarLine}</p>
          <p className="break-words tabular-nums text-slate-400">{dateLine}</p>
        </div>
      </div>

      {topMisconceptions.length > 0 && (
        <>
          <div className="mt-5 h-px w-full bg-slate-200" />
          <ul className="mt-3 space-y-2">
            {topMisconceptions.map((item, index) => (
              <li key={item.id} className="flex items-start gap-2 text-xs leading-5 text-slate-700">
                <span className="mt-0.5 shrink-0 text-[11px] font-semibold tabular-nums text-slate-400">
                  {index + 1}
                </span>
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
        <div className="min-w-0 text-xs leading-5 text-slate-500">
          <p className="font-medium text-slate-600">50 题诊断 · 天象实时计算</p>
          <p className="break-all text-slate-400">{shareUrl}</p>
        </div>
        <div className="shrink-0 rounded-2xl border border-slate-200 bg-white p-1.5">
          <QRCodeSVG value={shareUrl} size={60} level="M" />
        </div>
      </div>
    </div>
  );
});

export default ShareCard;
