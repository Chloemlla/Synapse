import DOMPurify from 'dompurify';
import { openDB, deleteDB, type IDBPDatabase } from 'idb';

export const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5MB
export const ALLOWED_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/bmp',
];
export const ACCEPT_ATTR = ALLOWED_TYPES.join(',');
export const SAFE_IMAGE_URL_PROTOCOLS = new Set(['blob:', 'http:', 'https:']);

export function sanitizeDisplayText(value: unknown, fallback = ''): string {
  const sanitized = DOMPurify.sanitize(String(value ?? ''), {
    ALLOWED_TAGS: [],
    ALLOWED_ATTR: [],
  }).trim();

  return sanitized || fallback;
}

export function sanitizeImageUrl(value: unknown): string | undefined {
  const sanitized = sanitizeDisplayText(value);

  if (!sanitized) {
    return undefined;
  }

  try {
    const parsed = new URL(sanitized, window.location.origin);
    return SAFE_IMAGE_URL_PROTOCOLS.has(parsed.protocol) ? sanitized : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 把上传异常映射成中文用户文案（F5-13）。
 * 网络/超时等技术串不回显给用户，原始错误由调用方 console.error 记录。
 */
export function toUploadErrorMessage(err: unknown, fallback = '上传失败，请稍后重试'): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(raw)) {
    return '网络连接中断，请检查网络后重试';
  }
  if (/timeout|timed out/i.test(raw)) {
    return '上传超时，请稍后重试';
  }
  if (/abort/i.test(raw)) {
    return '上传已取消';
  }
  if (/\b[45]\d{2}\b/.test(raw)) {
    return '服务暂时不可用，请稍后重试';
  }
  // 后端返回的中文提示可直接展示，英文串一律换成通用文案
  return /[一-龥]/.test(raw) ? raw : fallback;
}

// 1. 新增本地存储相关常量和工具函数
export const STORAGE_KEY = 'happy_images';

// IndexedDB 配置
export const IMAGE_DB = 'image-store';
export const IMAGE_STORE = 'images';

/**
 * 本地图片记录读写失败时页面上的列表会「少东西」，只写 console 用户看不到、
 * 会以为记录丢了。存储 helper 是模块级函数、改不了组件 state，所以由组件挂载时
 * 登记一个上报口；没登记时（例如被其它入口复用）就是空操作。
 */
let reportStorageError: ((message: string) => void) | null = null;
const STORAGE_ERROR_MESSAGE = '本地图片记录读写失败，列表可能不是最新的；可重试或刷新页面。';
export const storageFailed = (message: string = STORAGE_ERROR_MESSAGE) => reportStorageError?.(message);

export function setReportStorageError(handler: ((message: string) => void) | null): void {
  reportStorageError = handler;
}

// IndexedDB 数据库操作
// G12-11：缓存单例连接，避免批量上传 N 个文件累积 N+ 个连接
let imageDbPromise: Promise<IDBPDatabase> | null = null;

export function getImageDB() {
  if (!imageDbPromise) {
    imageDbPromise = openDB(IMAGE_DB, 2, {
      upgrade(db) {
        // v1 与 v2 的 keyPath 都是 imageId，无需重建 store。
        // 直接补建即可，避免 deleteObjectStore 把老用户的历史记录一起删掉（G12-11）。
        if (!db.objectStoreNames.contains(IMAGE_STORE)) {
          db.createObjectStore(IMAGE_STORE, { keyPath: 'imageId' });
        }
      },
    }).catch((err) => {
      imageDbPromise = null;
      throw err;
    });
  }
  return imageDbPromise;
}

/** 读取失败返回 null：调用方不能把 null 当成「本来就没有」。 */
export async function getStoredImages(): Promise<any[] | null> {
  try {
    const db = await getImageDB();
    const images = await db.getAll(IMAGE_STORE);
    return images || [];
  } catch (error) {
    console.error('[图片存储] 获取图片失败:', error);
    storageFailed();
    return null;
  }
}

// 保存图片到IndexedDB
export async function saveImageToStorage(imageData: any): Promise<boolean> {
  try {
    const db = await getImageDB();
    // 直接使用 put 方法，如果已存在则更新，不存在则添加
    await db.put(IMAGE_STORE, imageData);
    return true;
  } catch (error) {
    console.error('[图片存储] 保存失败:', error);
    storageFailed();
    return false;
  }
}

// 从IndexedDB删除图片
export async function deleteImageFromStorage(index: number): Promise<boolean> {
  try {
    const db = await getImageDB();
    const images = await db.getAll(IMAGE_STORE);
    if (images[index]) {
      await db.delete(IMAGE_STORE, images[index].imageId);
    }
    return true;
  } catch (error) {
    console.error('[图片存储] 删除失败:', error);
    storageFailed();
    return false;
  }
}

// 清空所有图片
export async function clearAllImages(): Promise<boolean> {
  try {
    const db = await getImageDB();
    await db.clear(IMAGE_STORE);
    return true;
  } catch (error) {
    console.error('[图片存储] 清空失败:', error);
    storageFailed();
    return false;
  }
}

// 导出时从IndexedDB获取数据
export async function exportImagesFromDB(): Promise<any[] | null> {
  try {
    const db = await getImageDB();
    const images = await db.getAll(IMAGE_STORE);
    return images || [];
  } catch (error) {
    console.error('[图片存储] 导出获取失败:', error);
    storageFailed();
    return null;
  }
}

// 导入时保存到IndexedDB
export async function importImagesToDB(images: any[]): Promise<boolean> {
  try {
    const db = await getImageDB();
    // 清空现有数据
    await db.clear(IMAGE_STORE);
    // 添加新数据
    for (const img of images) {
      await db.put(IMAGE_STORE, img);
    }
    return true;
  } catch (error) {
    console.error('[图片存储] 导入失败:', error);
    storageFailed();
    return false;
  }
}

// 重置数据库（用于处理数据库结构问题）
export async function resetImageDB(): Promise<void> {
  try {
    const db = await getImageDB();
    await db.clear(IMAGE_STORE);
  } catch (error) {
    console.error('[图片存储] 数据库重置失败:', error);
    storageFailed();
    // 如果重置失败，尝试删除并重新创建数据库
    try {
      await deleteDB(IMAGE_DB);
    } catch (deleteError) {
      console.error('[图片存储] 数据库删除失败:', deleteError);
      storageFailed();
    }
  }
}

// 检查并修复数据库
export async function checkAndFixDB(): Promise<void> {
  try {
    const db = await getImageDB();
    // 尝试获取一条记录来测试数据库是否正常工作
    await db.getAll(IMAGE_STORE);
  } catch (error) {
    console.error('[图片存储] 数据库检查失败，尝试重置:', error);
    await resetImageDB();
  }
}
