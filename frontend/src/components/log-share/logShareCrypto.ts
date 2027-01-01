import CryptoJS from 'crypto-js';

export type EncryptedLogSharePayload = {
  data: string;
  iv: string;
  version?: number;
  algorithm?: string;
  kdf?: string;
  iterations?: number;
  salt?: string;
  tag?: string;
};

export type LogShareQueryResult = { content: string; ext: string; encoding?: string };
export type LogShareListItem = { id: string; ext: string; uploadTime: string; size: number; fileName?: string; note?: string };
export type LogShareExportType = 'plain' | 'base64' | 'aes256';
type CryptoJsWordArrayLike = {
  toString(encoder?: typeof CryptoJS.enc.Utf8): string;
};

export const isTextExt = (ext: string) => ['.txt', '.log', '.json', '.md'].includes(ext);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const isEncryptedLogSharePayload = (value: unknown): value is EncryptedLogSharePayload =>
  isRecord(value) && typeof value.data === 'string' && typeof value.iv === 'string';

export const isLogShareExportType = (value: string): value is LogShareExportType =>
  value === 'plain' || value === 'base64' || value === 'aes256';

export const normalizeQueryResult = (value: unknown): LogShareQueryResult => {
  if (!isRecord(value)) {
    throw new Error('日志数据格式无效');
  }

  return {
    content: typeof value.content === 'string' ? value.content : '',
    ext: typeof value.ext === 'string' && value.ext.trim() ? value.ext : 'unknown',
    encoding: typeof value.encoding === 'string' ? value.encoding : undefined,
  };
};

export const normalizeLogList = (value: unknown): LogShareListItem[] => {
  if (!isRecord(value) || !Array.isArray(value.logs)) return [];

  return value.logs
    .filter(isRecord)
    .map((log) => ({
      id: typeof log.id === 'string' ? log.id : '',
      ext: typeof log.ext === 'string' ? log.ext : 'unknown',
      uploadTime: typeof log.uploadTime === 'string' ? log.uploadTime : '',
      size: Number.isFinite(Number(log.size)) ? Number(log.size) : 0,
      // G12-14：解析后端可能返回的文件名/备注，供编辑弹窗回填
      fileName: typeof log.fileName === 'string' ? log.fileName : undefined,
      note: typeof log.note === 'string' ? log.note : undefined,
    }))
    .filter((log) => log.id);
};

const hexToBytes = (hex: string): Uint8Array => {
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error('加密数据格式无效');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
};

const toBufferSource = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  const view = new Uint8Array(buffer);
  view.set(bytes);
  return view;
};

// 安全的解码函数，支持多种编码格式
const safeDecode = (decrypted: CryptoJsWordArrayLike): unknown => {
  const utf8String = decrypted.toString(CryptoJS.enc.Utf8);
  if (!utf8String) {
    throw new Error('解密结果为空');
  }
  return JSON.parse(utf8String);
};

export const decryptLogSharePayload = async (payload: EncryptedLogSharePayload, key: string): Promise<unknown> => {
  if (payload.version === 2 && payload.algorithm === 'aes-256-gcm' && payload.salt && payload.tag) {
    const keyBytes = toBufferSource(new TextEncoder().encode(key));
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'PBKDF2' },
      false,
      ['deriveKey'],
    );
    const derivedKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: toBufferSource(hexToBytes(payload.salt)),
        iterations: payload.iterations || 120000,
        hash: 'SHA-512',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const encrypted = hexToBytes(payload.data);
    const tag = hexToBytes(payload.tag);
    const sealed = new Uint8Array(encrypted.length + tag.length);
    sealed.set(encrypted);
    sealed.set(tag, encrypted.length);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toBufferSource(hexToBytes(payload.iv)) },
      derivedKey,
      toBufferSource(sealed),
    );
    return JSON.parse(new TextDecoder().decode(decrypted));
  }

  const keyHash = CryptoJS.PBKDF2(key, 'logshare-salt', {
    keySize: 256 / 32,
    iterations: 10000,
    hasher: CryptoJS.algo.SHA512,
  }).toString(CryptoJS.enc.Hex);
  const legacyKey = CryptoJS.enc.Hex.parse(keyHash);
  const iv = CryptoJS.enc.Hex.parse(payload.iv);
  const encryptedData = CryptoJS.enc.Hex.parse(payload.data);
  const decrypted = CryptoJS.AES.decrypt(
    { ciphertext: encryptedData },
    legacyKey,
    { iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 },
  );
  return safeDecode(decrypted);
};
