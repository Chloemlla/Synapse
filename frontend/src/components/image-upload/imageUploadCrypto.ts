import CryptoJS from 'crypto-js';

export function formatFileSize(bytes: number) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export function formatDate(dateString: string) {
  const date = new Date(dateString);
  return date.toLocaleDateString('zh-CN') + ' ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

// AES-256加密
export function encryptAES256(data: string, key: string): { iv: string, data: string } {
  const iv = CryptoJS.lib.WordArray.random(16);
  const keyBytes = CryptoJS.SHA256(key);
  const encrypted = CryptoJS.AES.encrypt(data, keyBytes, {
    iv,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7,
  });
  return {
    iv: iv.toString(CryptoJS.enc.Hex),
    data: encrypted.ciphertext.toString(CryptoJS.enc.Hex),
  };
}

// AES-256解密
export function decryptAES256(encryptedData: string, iv: string, key: string): string {
  const keyBytes = CryptoJS.SHA256(key);
  const ivBytes = CryptoJS.enc.Hex.parse(iv);
  const encryptedBytes = CryptoJS.enc.Hex.parse(encryptedData);
  const decrypted = CryptoJS.AES.decrypt({ ciphertext: encryptedBytes }, keyBytes, {
    iv: ivBytes,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7,
  });
  return decrypted.toString(CryptoJS.enc.Utf8);
}

// 生成图片ID - 兼容性更好的UUID生成方法
export function generateImageId(): string {
  // 优先使用 crypto.randomUUID，如果不支持则使用兼容方法
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    try {
      return crypto.randomUUID();
    } catch (error) {
      console.warn('[UUID生成] crypto.randomUUID 失败，使用兼容方法:', error);
    }
  }

  // 兼容性UUID生成方法
  const pattern = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx';
  return pattern.replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// 生成文件Hash
export async function generateFileHash(fileContent: ArrayBuffer): Promise<string> {
  try {
    // 检查 Web Crypto API 是否可用
    if (typeof crypto !== 'undefined' && crypto.subtle && crypto.subtle.digest) {
      const hashBuffer = await crypto.subtle.digest('SHA-256', fileContent);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    } else {
      // 降级方案：使用 CryptoJS 生成 SHA-256
      console.warn('[Hash生成] Web Crypto API 不可用，使用 CryptoJS 降级方案');
      const wordArray = CryptoJS.lib.WordArray.create(fileContent);
      return CryptoJS.SHA256(wordArray).toString();
    }
  } catch (error) {
    console.error('[Hash生成] SHA-256 生成失败，使用简单哈希降级方案:', error);
    // 最后的降级方案：生成简单的哈希
    return generateSimpleHash(fileContent);
  }
}

// 简单的哈希生成方法（降级方案）
export function generateSimpleHash(fileContent: ArrayBuffer): string {
  const bytes = new Uint8Array(fileContent);
  let hash = 0;
  for (let i = 0; i < bytes.length; i++) {
    hash = ((hash << 5) - hash) + bytes[i];
    hash = hash & hash; // 转换为32位整数
  }
  return Math.abs(hash).toString(16).padStart(8, '0') +
    Date.now().toString(16) +
    Math.random().toString(16).substring(2, 10);
}

// 生成MD5 Hash (使用CryptoJS，因为Web Crypto API不支持MD5)
export function generateMD5Hash(fileContent: ArrayBuffer): string {
  try {
    const wordArray = CryptoJS.lib.WordArray.create(fileContent);
    return CryptoJS.MD5(wordArray).toString();
  } catch (error) {
    console.error('[MD5生成] MD5 生成失败:', error);
    // 返回一个默认的MD5值，避免功能中断
    return '00000000000000000000000000000000';
  }
}

// 工具函数：替换旧域名为新域名
export function fixIpfsDomain(url: string) {
  return url.replace(/ipfs\.crossbell\.io/gi, 'ipfs.chloemlla.com');
}
