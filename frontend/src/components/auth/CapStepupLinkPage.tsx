import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { FaShieldAlt, FaVolumeUp } from 'react-icons/fa';
import { api } from '../../api/api';
import { useAuth } from '../../hooks/useAuth';
import {
    authAlertClassName,
    authBrandBlockClassName,
    authBrandPillClassName,
    authBrandTitleClassName,
    authCardBodyClassName,
    authCardClassName,
    authCardHeaderClassName,
    authEyebrowClassName,
    authFrameClassName,
    authHeaderBadgeClassName,
    authInfoPanelClassName,
    authPageShellClassName,
    authPrimaryButtonClassName,
    authTitleClassName,
    authWarningPanelClassName,
    studioPageFont,
} from '../authStudioTheme';
import { CAP_STEPUP_PENDING_STORAGE_KEY } from './CapStepupPanel';

export const CapStepupLinkPage: React.FC = () => {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { loginWithToken } = useAuth();
    const [status, setStatus] = useState<'verifying' | 'success' | 'other_browser' | 'error'>('verifying');
    const [message, setMessage] = useState('正在确认本次登录验证...');

    useEffect(() => {
        let cancelled = false;
        const link = searchParams.get('link')?.trim() || '';
        if (!link) {
            setStatus('error');
            setMessage('验证链接缺少必要参数，请返回登录页面重试。');
            return;
        }

        let pendingToken = '';
        try {
            pendingToken = sessionStorage.getItem(CAP_STEPUP_PENDING_STORAGE_KEY) || '';
        } catch {
            pendingToken = '';
        }

        void (async () => {
            try {
                const res = await api.post('/api/auth/cap-stepup/verify', {
                    ...(pendingToken ? { pendingToken } : {}),
                    link,
                });
                if (cancelled) return;
                try {
                    sessionStorage.removeItem(CAP_STEPUP_PENDING_STORAGE_KEY);
                } catch {
                    // ignore storage errors
                }
                if (res.data?.token && res.data?.user) {
                    await loginWithToken(res.data.token, res.data.user);
                }
                setStatus('success');
                setMessage('验证成功，正在进入...');
                window.setTimeout(() => navigate('/', { replace: true }), 800);
            } catch (err: any) {
                if (cancelled) return;
                const data = err?.response?.data || {};
                if (data.code === 'CAP_STEPUP_OTHER_BROWSER') {
                    setStatus('other_browser');
                    setMessage(data.error || '请在发起登录的原始浏览器标签页中输入邮件里的验证码');
                } else {
                    setStatus('error');
                    setMessage(data.error || '验证链接无效或已过期，请返回登录页面重试。');
                }
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [loginWithToken, navigate, searchParams]);

    return (
        <div className={authPageShellClassName} style={{ fontFamily: studioPageFont }}>
            <div className={authFrameClassName}>
                <div className={authBrandBlockClassName}>
                    <div className={authBrandPillClassName}>
                        <FaVolumeUp />
                        Synapse Access
                    </div>
                    <h1 className={authBrandTitleClassName}>Synapse</h1>
                </div>

                <div className={authCardClassName}>
                    <div className={authCardBodyClassName}>
                        <div className={authCardHeaderClassName}>
                            <div className={authHeaderBadgeClassName}>
                                <FaShieldAlt />
                            </div>
                            <div className="min-w-0">
                                <div className={authEyebrowClassName}>安全验证</div>
                                <h2 className={authTitleClassName}>登录确认</h2>
                            </div>
                        </div>

                        <div
                            role={status === 'error' ? 'alert' : 'status'}
                            className={
                                status === 'error'
                                    ? authAlertClassName
                                    : status === 'other_browser'
                                        ? authWarningPanelClassName
                                        : authInfoPanelClassName
                            }
                        >
                            {message}
                        </div>

                        <div className="mt-5">
                            <Link to="/login" className={authPrimaryButtonClassName}>
                                返回登录
                            </Link>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default CapStepupLinkPage;
