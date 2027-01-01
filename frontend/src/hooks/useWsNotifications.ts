import { useCallback } from 'react';
import { useWebSocket, WsServerMessage } from './useWebSocket';
import { useNotification } from '../components/shared/Notification';
import { useBroadcastModal } from '../components/admin/BroadcastModal';
import { markFingerprintHashProcessed } from '../api/api';
import { reportFingerprintOnce } from '../utils/fingerprint';
import { isConfigurationNoticeIssue } from '../components/env-manager/configurationNotice';
import { useAuthStore } from '../stores/authStore';

/**
 * 将 WebSocket 消息接入应用通知系统
 * 在 App 顶层调用一次即可
 */
export function useWsNotifications() {
  const connectionKey = useAuthStore(state => state.isAuthenticated ? state.user?.id ?? '' : '');
  const { setNotification } = useNotification();
  const { showBroadcastModal } = useBroadcastModal();

  const mapLevel = (level?: string) =>
    level === 'error' ? 'error' as const
      : level === 'warn' ? 'warning' as const
        : 'info' as const;

  const onMessage = useCallback((msg: WsServerMessage) => {
    switch (msg.type) {
      case 'tts:progress':
        break;

      case 'tts:complete':
        setNotification({
          message: '语音生成完成',
          type: 'success',
        });
        break;

      case 'tts:error':
        setNotification({
          message: msg.data?.error || '语音生成失败',
          type: 'error',
        });
        break;

      case 'notification':
      case 'admin:broadcast':
        if (msg.data?.display === 'modal') {
          const issues = Array.isArray(msg.data?.issues)
            ? msg.data.issues.filter(isConfigurationNoticeIssue)
            : undefined;
          showBroadcastModal({
            title: msg.data?.title,
            content: msg.data?.message || '系统通知',
            format: msg.data?.format || 'text',
            level: msg.data?.level === 'error' ? 'error'
              : msg.data?.level === 'warn' ? 'warn'
                : 'info',
            issueIds: Array.isArray(msg.data?.issueIds)
              ? msg.data.issueIds.filter((id: unknown): id is string => typeof id === 'string')
              : undefined,
            issues,
          });
        } else {
          setNotification({
            message: msg.data?.message || (msg.type === 'admin:broadcast' ? '管理员消息' : '系统通知'),
            type: mapLevel(msg.data?.level),
            duration: msg.data?.duration ?? (msg.type === 'admin:broadcast' ? 8000 : 5000),
          });
        }
        break;

      case 'fingerprint:require': {
        // 服务端通知前端需要上报指纹
        const hash = msg.data?.hash;
        if (hash) {
          // 标记 hash 已处理，防止后续 HTTP header 重复触发
          markFingerprintHashProcessed(hash);
        }
        if (msg.data?.requireFingerprint) {
          reportFingerprintOnce();
        }
        break;
      }

      case 'fingerprint:ack': {
        // 服务端确认指纹已上报成功
        const ackHash = msg.data?.hash;
        if (ackHash) {
          markFingerprintHashProcessed(ackHash);
        }
        break;
      }
    }
  }, [setNotification, showBroadcastModal]);

  const wsHandle = useWebSocket({ onMessage, connectionKey });

  // 暴露 send 方法，供外部发送 fingerprint:ack
  return wsHandle;
}
