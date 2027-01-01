import React from 'react';
import { FaLock, FaShieldAlt } from 'react-icons/fa';
import EstablishSecuritySession from '../auth/EstablishSecuritySession';
import { InfoBadge, InfoPanel } from '../studioTheme';

/**
 * 敏感控制面的门禁：安全会话建立之前，**不渲染**任何配置内容。
 *
 * 为什么是「不渲染」而不是「渲染后弹一层遮罩」：
 * - 遮罩只挡视觉，DOM 里仍然躺着环境变量表、密钥分区与写接口按钮，读取源码/脚本提取就能拿到；
 * - 这些面板一旦挂载就会各自发请求（envs 列表、密钥配置、提供商配置），遮罩拦不住请求；
 * - 「能不能看」与「能不能改」共用同一道门（RC-32 / RC-41 的裁决），先验证再展开最简单也最难绕。
 *
 * 与后端的关系：后端对同一批端点另有 `requireSecuritySession`，本组件只负责把「验证」提前到用户点击之前，
 * 让用户不会先看到一堆 403 才发现需要二次验证。后端拒绝仍是最终判据。
 */
export const SecurityGate: React.FC<{
  /**
   * 会话已建立（且满足二因素要求时）后渲染的内容。
   * 可省略：调用方自己决定验证后再渲染什么时（例如整个页面由外层守卫控制），这里只当验证卡片用。
   */
  children?: React.ReactNode;
  /** 要求用 TOTP / Passkey 建立会话（配置双因素、密钥轮换这类操作）。 */
  requireTwoFactor?: boolean;
  /** 标题，说明这一页要验的是什么。 */
  title?: string;
  /** 一句话说明验证后的影响面。 */
  description?: string;
  /** 验证成功后的回调（例如自动展开某个分区）。 */
  onEstablished?: () => void;
}> = ({
  children,
  requireTwoFactor = false,
  title = '此页需要先验证身份',
  description = '环境变量、密钥与运行时开关都在这里。验证一次后会复用同一枚安全会话，几分钟内有效。',
  onEstablished,
}) => {
  return (
    <div className="space-y-4">
      <InfoPanel className="border-amber-200 bg-amber-50/60">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-200 bg-white/80 text-amber-700">
            <FaLock className="h-4 w-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold text-slate-900">{title}</h2>
            <p className="mt-1.5 max-w-2xl break-words text-sm leading-6 text-slate-700">{description}</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <InfoBadge tone="amber">验证前不加载任何配置</InfoBadge>
              <InfoBadge tone="slate">密码 / 动态验证码 / 通行密钥</InfoBadge>
              {requireTwoFactor && <InfoBadge tone="rose">此操作要求二因素</InfoBadge>}
            </div>
          </div>
        </div>
      </InfoPanel>

      <InfoPanel>
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-[0.18em] text-slate-500">
          <FaShieldAlt className="h-3 w-3" aria-hidden />
          建立安全会话
        </div>
        <EstablishSecuritySession
          onEstablished={onEstablished}
          showActiveBar
          requireTwoFactor={requireTwoFactor}
        />
      </InfoPanel>
    </div>
  );
};

export interface ProtectionGatedProps {
  /** 会话是否有效。 */
  isActive: boolean;
  /** 该操作是否要求二因素（配置双因素、密钥轮换等）。 */
  requiresTwoFactor?: boolean;
  /** 本段内容的用途，写清楚「不验证会怎样」。 */
  hint?: string;
  /** 会话由密码建立、但本段要求二因素时的提示。 */
  upgradeHint?: string;
  children: React.ReactNode;
}

/**
 * 页内局部门禁：同一页里混着「公开可读」与「敏感」两段内容时，用这个只挡住敏感那段。
 * `/admin/env` 整页用 `SecurityGate`；本组件留给「设置页里嵌了一个密钥分区」这类场景。
 */
export const ProtectionGated: React.FC<ProtectionGatedProps> = ({
  isActive,
  requiresTwoFactor = false,
  hint = '这一段包含密钥或凭据，验证身份后才会加载。',
  upgradeHint = '这一段要求用动态验证码或通行密钥建立会话，登录密码建立的会话不够。',
  children,
}) => {
  if (isActive) return <>{children}</>;
  return (
    <InfoPanel className="border-amber-200 bg-amber-50/60">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border border-amber-200 bg-white/80 text-amber-700">
          <FaLock className="h-3.5 w-3.5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-slate-900">需要先建立安全会话</p>
          <p className="mt-1 break-words text-xs leading-5 text-slate-600">{hint}</p>
          <div className="mt-3">
            <EstablishSecuritySession showActiveBar={false} requireTwoFactor={requiresTwoFactor} />
          </div>
          {requiresTwoFactor && (
            <p className="mt-2 break-words text-[11px] leading-5 text-amber-700">{upgradeHint}</p>
          )}
        </div>
      </div>
    </InfoPanel>
  );
};

export default SecurityGate;
