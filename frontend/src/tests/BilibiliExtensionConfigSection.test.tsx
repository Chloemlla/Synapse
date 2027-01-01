import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BilibiliExtensionConfigSection from '../components/env-manager/BilibiliExtensionConfigSection';

const mocks = vi.hoisted(() => ({ confirm: vi.fn(), notify: vi.fn(), role: 'superadmin' }));
vi.mock('../api', () => ({ default: () => 'https://synapse.example' }));
vi.mock('../hooks/useSecuritySession', () => ({ getSecuritySessionToken: () => 'test-security-session' }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { role: mocks.role } }) }));
vi.mock('../components/shared/Notification', () => ({ useNotification: () => ({ setNotification: mocks.notify }) }));
vi.mock('../components/confirm/ConfirmDialogProvider', () => ({ useConfirm: () => mocks.confirm }));

const fetchMock = vi.fn<typeof fetch>();
const endpoint = 'https://synapse.example/api/admin/bilibili-extension/setting';
const allConfigured = { publicKey: true, clientId: true, baseUrl: true };
const publicKeyLabel = '扩展公钥（manifest.key）';
const clientIdLabel = 'OAuth 客户端 ID';
const baseUrlLabel = '站点地址（可选）';

function setting(overrides: Partial<typeof allConfigured> = {}): Response {
  return new Response(JSON.stringify({ success: true, setting: { configured: { ...allConfigured, ...overrides } } }));
}

function renderSection() {
  return render(<BilibiliExtensionConfigSection isOpen onToggle={vi.fn()} />);
}

function card(name: string) {
  return within(screen.getByRole('group', { name }));
}

function expectRequest(index: number, method: 'GET' | 'POST', body?: Record<string, string>) {
  const [url, init] = fetchMock.mock.calls[index];
  expect(url).toBe(endpoint);
  expect(init).toMatchObject({ method, credentials: 'include' });
  const headers = new Headers(init?.headers);
  expect(headers.get('x-verification-token')).toBe('test-security-session');
  if (body) {
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  } else {
    expect(init?.body).toBeUndefined();
  }
}

beforeEach(() => {
  fetchMock.mockReset();
  mocks.confirm.mockReset();
  mocks.notify.mockReset();
  mocks.role = 'superadmin';
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('B 站扩展运行时配置', () => {
  it('reads flags without filling inputs, then saves only the edited field', async () => {
    fetchMock.mockResolvedValueOnce(setting({ clientId: false, baseUrl: false }))
      .mockResolvedValueOnce(setting({ baseUrl: false }));
    renderSection();
    await card(clientIdLabel).findByText('未配置');
    expect(card(publicKeyLabel).getByRole('textbox')).toHaveValue('');
    expect(card(baseUrlLabel).getByText('使用默认地址')).toBeInTheDocument();
    expectRequest(0, 'GET');

    const draft = card(baseUrlLabel).getByRole('textbox');
    const input = card(clientIdLabel).getByRole('textbox');
    fireEvent.change(draft, { target: { value: 'https://unsaved.example' } });
    fireEvent.change(input, { target: { value: '  syn_client_demo  ' } });
    fireEvent.click(card(clientIdLabel).getByRole('button', { name: '保存' }));

    await screen.findByText('必需配置已齐全。');
    expectRequest(1, 'POST', { clientId: 'syn_client_demo' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(input).toHaveValue('');
    expect(draft).toHaveValue('https://unsaved.example');
  });

  it.each([
    { key: 'publicKey', label: publicKeyLabel, warning: '跨域请求会被拒绝', status: '未配置' },
    { key: 'clientId', label: clientIdLabel, warning: '跨域请求会被拒绝', status: '未配置' },
    { key: 'baseUrl', label: baseUrlLabel, warning: '默认站点地址', status: '使用默认地址' },
  ])('clears only $key when confirmed', async ({ key, label, warning, status }) => {
    fetchMock.mockResolvedValueOnce(setting()).mockResolvedValueOnce(setting({ [key]: false }));
    mocks.confirm.mockResolvedValue(true);
    renderSection();
    await card(label).findByText('已配置');
    fireEvent.click(card(label).getByRole('button', { name: '清除' }));

    await card(label).findByText(status);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining(warning) }));
    expectRequest(1, 'POST', { [key]: '' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not send a write when the clear confirmation is cancelled', async () => {
    fetchMock.mockResolvedValueOnce(setting());
    mocks.confirm.mockResolvedValue(false);
    renderSection();
    await card(publicKeyLabel).findByText('已配置');
    await act(async () => { fireEvent.click(card(publicKeyLabel).getByRole('button', { name: '清除' })); });
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not request configuration for non-superadmins', () => {
    mocks.role = 'admin';
    renderSection();
    expect(screen.getByRole('button', { name: '刷新状态' })).toBeDisabled();
    expect(card(publicKeyLabel).getByRole('textbox')).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
