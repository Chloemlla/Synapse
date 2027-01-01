import React, { ChangeEvent } from 'react';
import {
  FaCamera,
  FaCheckCircle,
  FaClock,
  FaEnvelope,
  FaExclamationCircle,
  FaKey,
  FaShieldAlt,
  FaUndoAlt,
} from 'react-icons/fa';
import { cn } from '../../utils/cn';
import EstablishSecuritySession from '../auth/EstablishSecuritySession';
import ManagedCaptcha, {
  type ManagedCaptchaChallenge,
  type ManagedCaptchaRef,
  type ManagedCaptchaStatus,
} from '../captcha/ManagedCaptcha';
import { studioFieldClassName, studioPrimaryButtonClassName } from '../studioTheme';
import { formatCountdown } from './profileHelpers';

export interface ProfileAccountSectionsProps {
  avatarSrc?: string;
  Avatar: React.FC<{ src?: string }>;
  isAdmin: boolean;
  submitting: boolean;
  avatarLoading: boolean;
  avatarCaptchaRef: React.RefObject<ManagedCaptchaRef | null>;
  avatarCaptchaSectionVisible: boolean;
  onAvatarChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onAvatarCaptchaSolved: (challenge: ManagedCaptchaChallenge) => void;
  onAvatarCaptchaCleared: () => void;
  onAvatarCaptchaStatus: (status: ManagedCaptchaStatus) => void;
  emailSectionRef: React.RefObject<HTMLElement | null>;
  securitySessionCardRef: React.RefObject<HTMLElement | null>;
  email: string;
  emailChanged: boolean;
  emailCodeSent: boolean;
  emailCodeCooldown: number;
  emailVerificationCode: string;
  isSecuritySessionActive: boolean;
  verificationTimeLeft: number;
  pendingChanges: string[];
  onEmailChange: (value: string) => void;
  onSendEmailCode: () => void;
  onEmailVerificationCodeChange: (value: string) => void;
  onResetForm: () => void;
}

export const ProfileAccountSections: React.FC<ProfileAccountSectionsProps> = ({
  avatarSrc,
  Avatar,
  isAdmin,
  submitting,
  avatarLoading,
  avatarCaptchaRef,
  avatarCaptchaSectionVisible,
  onAvatarChange,
  onAvatarCaptchaSolved,
  onAvatarCaptchaCleared,
  onAvatarCaptchaStatus,
  emailSectionRef,
  securitySessionCardRef,
  email,
  emailChanged,
  emailCodeSent,
  emailCodeCooldown,
  emailVerificationCode,
  isSecuritySessionActive,
  verificationTimeLeft,
  pendingChanges,
  onEmailChange,
  onSendEmailCode,
  onEmailVerificationCodeChange,
  onResetForm,
}) => {
  return (
    <>
      {/* Avatar section */}
      <div className="mb-6 flex flex-col items-center">
        <div className="relative mb-4 h-20 w-20 sm:h-24 sm:w-24 overflow-hidden rounded-full bg-slate-200 shadow-lg ring-4 ring-white">
          <Avatar src={avatarSrc} />
          <label className="absolute inset-0 flex cursor-pointer items-center justify-center bg-slate-900/60 opacity-0 transition hover:opacity-100">
            <FaCamera className="text-xl text-white" />
            <input
              type="file"
              accept="image/*"
              onChange={onAvatarChange}
              className="hidden"
              disabled={submitting || avatarLoading}
            />
          </label>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:text-slate-900 sm:text-xs">
          <FaCamera />
          {avatarLoading ? '上传中…' : '更换头像'}
          <input
            type="file"
            accept="image/*"
            onChange={onAvatarChange}
            className="hidden"
            disabled={submitting || avatarLoading}
          />
        </label>

        {/* 人机验证：由 /admin/captcha-providers 统一调控；管理员直接跳过。
            ManagedCaptcha 始终挂载，没有可见内容时只隐藏外壳（理由见上面的注释）。 */}
        {!isAdmin && (
          <div className={cn('mt-4 w-full max-w-sm', !avatarCaptchaSectionVisible && 'hidden')}>
            <div className="mb-2 text-center text-xs text-slate-500">更换头像前请完成人机验证</div>
            <ManagedCaptcha
              ref={avatarCaptchaRef}
              compact
              onSolved={onAvatarCaptchaSolved}
              onCleared={onAvatarCaptchaCleared}
              onStatusChange={onAvatarCaptchaStatus}
            />
          </div>
        )}
      </div>

      {/* Email field */}
      <section ref={emailSectionRef} className="mb-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5">
        <label className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
          <FaEnvelope />
          邮箱地址
        </label>
        <input
          type="email"
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          className={studioFieldClassName}
          disabled={submitting}
          placeholder="请输入邮箱地址"
        />

        {/* Email change code */}
        {isSecuritySessionActive && emailChanged && (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-white/80 p-3.5 sm:p-4">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
              新邮箱验证
            </div>
            <p className="mb-3 text-[13px] leading-6 text-slate-600">
              修改邮箱需要验证新邮箱地址，请先发送验证码
            </p>
            <button
              type="button"
              onClick={onSendEmailCode}
              disabled={submitting || emailCodeCooldown > 0}
              className={cn(studioPrimaryButtonClassName, 'px-4 py-2 text-xs disabled:opacity-60')}
            >
              {emailCodeCooldown > 0 ? `${emailCodeCooldown}s 后重新发送` : emailCodeSent ? '重新发送验证码' : '发送验证码'}
            </button>
            {emailCodeSent && (
              <div className="mt-3">
                <div className="mb-2 text-[11px] font-medium text-slate-500">输入验证码</div>
                <input
                  type="text"
                  value={emailVerificationCode}
                  onChange={(e) => onEmailVerificationCodeChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className={studioFieldClassName}
                  placeholder="请输入 6 位验证码"
                  maxLength={6}
                  disabled={submitting}
                />
              </div>
            )}
          </div>
        )}
      </section>

      <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 sm:rounded-2xl sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
              变更预览
            </div>
            <div className="mt-1 text-lg font-semibold text-slate-900">待保存内容</div>
          </div>
          <button
            type="button"
            onClick={onResetForm}
            disabled={submitting}
            className="inline-flex self-start items-center gap-2 rounded-full bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FaUndoAlt />
            重置表单
          </button>
        </div>

        <div className="mt-4 space-y-2">
          {pendingChanges.length > 0 ? (
            pendingChanges.map((item) => (
              <div
                key={item}
                className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white/80 px-3.5 py-3 text-[13px] text-slate-700 sm:text-sm"
              >
                <FaCheckCircle className="mt-0.5 shrink-0 text-emerald-500" />
                <span>{item}</span>
              </div>
            ))
          ) : (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-100 bg-amber-50 px-3.5 py-3 text-[13px] text-amber-700 sm:rounded-2xl sm:text-sm">
              <FaExclamationCircle className="mt-0.5 shrink-0" />
              <span>当前没有未保存的资料变更。邮箱修改、密码草稿和验证有效期会显示在这里。</span>
            </div>
          )}
        </div>

        {isSecuritySessionActive && verificationTimeLeft > 0 && (
          <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[13px] text-emerald-700 sm:rounded-2xl sm:text-sm">
            <div className="flex items-center gap-2 font-semibold">
              <FaClock />
              身份验证有效期
            </div>
            <p className="mt-2 leading-6">
              当前验证还剩 {formatCountdown(verificationTimeLeft)}，到期后需要重新完成身份验证。
            </p>
          </div>
        )}
      </section>

      {/* Identity verification section */}
      <section
        ref={securitySessionCardRef}
        className="mb-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
              <FaShieldAlt />
              安全会话
            </label>
            <p className="mt-2 text-[13px] leading-6 text-slate-600 sm:text-sm">
              先验证一次身份，邮箱、密码、第三方账号和双因素配置会复用同一安全会话。
            </p>
          </div>
          {isSecuritySessionActive && verificationTimeLeft > 0 ? (
            <span className="inline-flex self-start items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
              <FaClock />
              剩余 {formatCountdown(verificationTimeLeft)}
            </span>
          ) : null}
        </div>
        <div className="mt-4">
          <EstablishSecuritySession />
        </div>
      </section>
    </>
  );
};

export interface ProfilePasswordSectionProps {
  changePwdMode: boolean;
  newPwd: string;
  confirmNewPwd: string;
  submitting: boolean;
  onToggleMode: () => void;
  onNewPwdChange: (value: string) => void;
  onConfirmNewPwdChange: (value: string) => void;
}

export const ProfilePasswordSection: React.FC<ProfilePasswordSectionProps> = ({
  changePwdMode,
  newPwd,
  confirmNewPwd,
  submitting,
  onToggleMode,
  onNewPwdChange,
  onConfirmNewPwdChange,
}) => {
  return (
    <section className="mb-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">
          <FaKey />
          修改密码
        </label>
        <button
          type="button"
          onClick={onToggleMode}
          className="inline-flex self-start items-center gap-2 rounded-full bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-200"
        >
          {changePwdMode ? '取消' : '修改密码'}
        </button>
      </div>
      {changePwdMode && (
        <div className="mt-4 space-y-3">
          <div className="rounded-2xl border border-slate-200 bg-white/80 px-3.5 py-3 text-[13px] leading-6 text-slate-600 sm:text-sm">
            密码修改会复用上方安全会话，不需要在这里再次输入旧密码。
          </div>
          <div>
            <div className="mb-2 text-[11px] font-medium text-slate-500">新密码</div>
            <input
              type="password"
              value={newPwd}
              onChange={(e) => onNewPwdChange(e.target.value)}
              className={studioFieldClassName}
              disabled={submitting}
              placeholder="请输入新密码（至少8位）"
            />
            <p className="mt-2 text-[11px] leading-5 text-slate-500">
              密码至少 8 位；长度超过 12 位或包含数字、大小写字母与特殊字符会更安全。
            </p>
          </div>
          <div>
            <div className="mb-2 text-[11px] font-medium text-slate-500">确认新密码</div>
            <input
              type="password"
              value={confirmNewPwd}
              onChange={(e) => onConfirmNewPwdChange(e.target.value)}
              className={studioFieldClassName}
              disabled={submitting}
              placeholder="请再次输入新密码"
            />
            {confirmNewPwd && (
              <p className={`mt-2 text-[11px] leading-5 ${newPwd === confirmNewPwd ? 'text-emerald-600' : 'text-rose-600'}`}>
                {newPwd === confirmNewPwd ? '两次密码输入一致，可以提交。' : '两次输入的新密码不一致。'}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
