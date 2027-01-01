import React, { useEffect, useState } from 'react';
import { FaEnvelope, FaShieldAlt } from 'react-icons/fa';
import { api } from '../../api/api';
import type { User } from '../../types/auth';
import {
    authAlertClassName,
    authFieldClassName,
    authFieldIconClassName,
    authInfoPanelClassName,
    authLabelClassName,
    authPrimaryButtonClassName,
    authSecondaryButtonClassName,
} from '../authStudioTheme';

export const CAP_STEPUP_PENDING_STORAGE_KEY = 'synapse_cap_stepup_pending';

export interface CapStepupState {
    pendingToken: string;
    channel: 'email' | 'sms';
    from?: string;
    maskedEmail?: string;
    stepupError?: string;
    retryAfter?: number;
    error?: string;
}

interface CapStepupPanelProps {
    state: CapStepupState;
    onVerified: (payload: { user: User; token: string }) => void;
    onCancel: () => void;
}

export const CapStepupPanel: React.FC<CapStepupPanelProps> = ({ state, onVerified, onCancel }) => {
    const [code, setCode] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [resending, setResending] = useState(false);
    const [error, setError] = useState<string | null>(state.error || null);
    const [info, setInfo] = useState<string | null>(null);
    const [cooldown, setCooldown] = useState<number>(state.retryAfter && state.retryAfter > 0 ? state.retryAfter : 0);

    useEffect(() => {
        if (cooldown <= 0) return;
        const timer = window.setInterval(() => {
            setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [cooldown]);

    const handleVerify = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = code.trim();
        if (!trimmed) {
            setError('请输入邮件中的验证码');
            return;
        }
        setSubmitting(true);
        setError(null);
        setInfo(null);
        try {
            const res = await api.post('/api/auth/cap-stepup/verify', {
                pendingToken: state.pendingToken,
                code: trimmed,
            });
            try {
                sessionStorage.removeItem(CAP_STEPUP_PENDING_STORAGE_KEY);
            } catch {
                // ignore storage errors
            }
            onVerified({ user: res.data.user, token: res.data.token });
        } catch (err: any) {
            const data = err?.response?.data || {};
            if (data.code === 'CAP_STEPUP_WRONG_CODE' && typeof data.attemptsLeft === 'number') {
                setError(`验证码不正确，还剩 ${data.attemptsLeft} 次机会`);
            } else {
                setError(data.error || '验证失败，请重试');
            }
        } finally {
            setSubmitting(false);
        }
    };

    const handleResend = async () => {
        if (cooldown > 0 || resending || !state.pendingToken) return;
        setResending(true);
        setError(null);
        setInfo(null);
        try {
            const res = await api.post('/api/auth/cap-stepup/resend', {
                pendingToken: state.pendingToken,
            });
            setInfo(res.data?.message || '新的验证码已发送至您的邮箱');
            setCooldown(60);
        } catch (err: any) {
            const data = err?.response?.data || {};
            if (typeof data.retryAfter === 'number' && data.retryAfter > 0) {
                setCooldown(data.retryAfter);
            }
            setError(data.error || '暂时无法重新发送验证码，请稍后再试');
        } finally {
            setResending(false);
        }
    };

    return (
        <form className="space-y-4" onSubmit={handleVerify}>
            <div className={authInfoPanelClassName}>
                <div className="flex items-start gap-3">
                    <FaShieldAlt className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
                    <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-semibold text-slate-900">需要额外安全验证</p>
                        <p className="text-xs leading-5 text-slate-600">
                            我们已向 {state.maskedEmail || '您的绑定邮箱'} 发送验证码
                            {state.from ? `（请求来源：${state.from}）` : ''}。请输入邮件中的验证码以完成登录。
                        </p>
                    </div>
                </div>
            </div>

            {error && <div role="alert" aria-live="assertive" className={authAlertClassName}>{error}</div>}
            {info && <div role="status" className={authInfoPanelClassName}>{info}</div>}

            <div>
                <label htmlFor="cap-stepup-code" className={authLabelClassName}>安全验证码</label>
                <div className="relative">
                    <FaEnvelope className={authFieldIconClassName} />
                    <input
                        id="cap-stepup-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        placeholder="请输入邮件中的验证码"
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        className={authFieldClassName}
                    />
                </div>
            </div>

            <div className="flex flex-col gap-2">
                <button
                    type="submit"
                    disabled={submitting || !state.pendingToken}
                    className={authPrimaryButtonClassName}
                >
                    {submitting ? '验证中...' : '确认并登录'}
                </button>
                <div className="flex items-center justify-between gap-2">
                    <button
                        type="button"
                        disabled={resending || cooldown > 0 || !state.pendingToken}
                        onClick={() => void handleResend()}
                        className={authSecondaryButtonClassName}
                    >
                        {cooldown > 0 ? `${cooldown}s 后可重发` : resending ? '发送中...' : '重新发送验证码'}
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            try {
                                sessionStorage.removeItem(CAP_STEPUP_PENDING_STORAGE_KEY);
                            } catch {
                                // ignore storage errors
                            }
                            onCancel();
                        }}
                        className={authSecondaryButtonClassName}
                    >
                        返回登录
                    </button>
                </div>
            </div>
        </form>
    );
};

export default CapStepupPanel;
