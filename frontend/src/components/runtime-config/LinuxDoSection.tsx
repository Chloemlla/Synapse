import React from 'react';
import { StudioErrorNote } from '../studioFeedback';
import {
  studioDangerButtonClassName,
  studioFieldClassName,
  studioPrimaryButtonClassName,
} from '../studioTheme';
import { FieldLabel, SectionCard, UpdatedAt } from './SectionPrimitives';
import type { LinuxDoSettingResponse } from './types';

export interface LinuxDoFormState {
  clientId: string;
  discoveryUrl: string;
  scopes: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userEndpoint: string;
  forumBaseUrl: string;
  callbackUrl: string;
  frontendCallbackUrl: string;
}

export interface LinuxDoSectionProps {
  isOpen: boolean;
  loading: boolean;
  saving: boolean;
  deleting: boolean;
  canWrite: boolean;
  setting: LinuxDoSettingResponse | null;
  form: LinuxDoFormState;
  secretInput: string;
  fieldId: (key: string) => string;
  onToggle: () => void;
  onRefresh: () => void;
  onFormChange: React.Dispatch<React.SetStateAction<LinuxDoFormState>>;
  onSecretInputChange: (value: string) => void;
  onDelete: () => void;
  onSave: () => void;
}

export const LinuxDoSection: React.FC<LinuxDoSectionProps> = ({
  isOpen,
  loading,
  saving,
  deleting,
  canWrite,
  setting,
  form,
  secretInput,
  fieldId,
  onToggle,
  onRefresh,
  onFormChange,
  onSecretInputChange,
  onDelete,
  onSave,
}) => {
  const inputDisabled = !canWrite || !setting || loading || saving;

  return (
    <SectionCard
      sectionKey="linuxdo"
      title="LinuxDo 运行时配置"
      description="LinuxDo OAuth 配置改为直接从 MongoDB 读取，留空的密钥字段会保留当前值。"
      isOpen={isOpen}
      loading={loading}
      onToggle={onToggle}
      onRefresh={onRefresh}
    >
      {!loading && !setting && (
        <StudioErrorNote>配置尚未成功读取，请点击刷新重试。成功读取前无法保存。</StudioErrorNote>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <FieldLabel label="Client ID" htmlFor={fieldId('linuxdo-client-id')} />
          <input
            id={fieldId('linuxdo-client-id')}
            value={form.clientId}
            onChange={(e) => onFormChange((prev) => ({ ...prev, clientId: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel
            label="Client Secret"
            htmlFor={fieldId('linuxdo-client-secret')}
            hint={setting?.config.clientSecret || '未配置'}
          />
          <input
            id={fieldId('linuxdo-client-secret')}
            value={secretInput}
            onChange={(e) => onSecretInputChange(e.target.value)}
            placeholder="留空表示保持现有 Client Secret"
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel label="Discovery URL" htmlFor={fieldId('linuxdo-discovery-url')} />
          <input
            id={fieldId('linuxdo-discovery-url')}
            value={form.discoveryUrl}
            onChange={(e) => onFormChange((prev) => ({ ...prev, discoveryUrl: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel label="Scopes" htmlFor={fieldId('linuxdo-scopes')} />
          <input
            id={fieldId('linuxdo-scopes')}
            value={form.scopes}
            onChange={(e) => onFormChange((prev) => ({ ...prev, scopes: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel label="Authorization Endpoint" htmlFor={fieldId('linuxdo-authorization-endpoint')} />
          <input
            id={fieldId('linuxdo-authorization-endpoint')}
            value={form.authorizationEndpoint}
            onChange={(e) => onFormChange((prev) => ({ ...prev, authorizationEndpoint: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel label="Token Endpoint" htmlFor={fieldId('linuxdo-token-endpoint')} />
          <input
            id={fieldId('linuxdo-token-endpoint')}
            value={form.tokenEndpoint}
            onChange={(e) => onFormChange((prev) => ({ ...prev, tokenEndpoint: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel label="User Endpoint" htmlFor={fieldId('linuxdo-user-endpoint')} />
          <input
            id={fieldId('linuxdo-user-endpoint')}
            value={form.userEndpoint}
            onChange={(e) => onFormChange((prev) => ({ ...prev, userEndpoint: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel label="Forum Base URL" htmlFor={fieldId('linuxdo-forum-base-url')} />
          <input
            id={fieldId('linuxdo-forum-base-url')}
            value={form.forumBaseUrl}
            onChange={(e) => onFormChange((prev) => ({ ...prev, forumBaseUrl: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
        </div>
        <div>
          <FieldLabel label="Callback URL" htmlFor={fieldId('linuxdo-callback-url')} />
          <input
            id={fieldId('linuxdo-callback-url')}
            value={form.callbackUrl}
            onChange={(e) => onFormChange((prev) => ({ ...prev, callbackUrl: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
          <p className="mt-1 text-xs text-slate-500">
            OAuth 服务端回调（redirect_uri），应为 <code>/api/auth/linuxdo/callback</code>。
          </p>
        </div>
        <div>
          <FieldLabel label="Frontend Callback URL" htmlFor={fieldId('linuxdo-frontend-callback-url')} />
          <input
            id={fieldId('linuxdo-frontend-callback-url')}
            value={form.frontendCallbackUrl}
            onChange={(e) => onFormChange((prev) => ({ ...prev, frontendCallbackUrl: e.target.value }))}
            className={studioFieldClassName}
            disabled={inputDisabled}
          />
          <p className="mt-1 text-xs text-slate-500">
            浏览器完成页，必须是 SPA 路径 <code>/auth/linuxdo/callback</code>。不要填后端
            <code>/api/auth/linuxdo/callback</code>，否则会 302 循环并触发 429。
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <UpdatedAt value={setting?.updatedAt} />
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onDelete}
            disabled={deleting || !canWrite}
            className={`${studioDangerButtonClassName} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {deleting ? '重置中...' : '重置'}
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving || !canWrite || !setting || loading}
            className={`${studioPrimaryButtonClassName} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </div>
    </SectionCard>
  );
};
