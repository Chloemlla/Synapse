export interface IPFSUploadResponse {
  status: string;
  cid: string;
  url: string;
  web2url: string;
  fileSize: string;
  gnfd_id: string | null;
  gnfd_txn: string | null;
  shortUrl?: string;
  /** ImageBed: 上传后真实保存的文件名 */
  filename?: string;
  /** ImageBed: 后端存储类型 local/telegram/r2 */
  storageBackend?: string;
  /** ImageBed: 是否为加密图片（/p/ 路径） */
  passwordProtected?: boolean;
  /** ImageBed: 原始尺寸字节 */
  originalSize?: number;
  /** ImageBed: 压缩后尺寸字节 */
  compressedSize?: number;
  /** ImageBed: 压缩比 */
  compressionRatio?: number;
  /** ImageBed: 服务端提示信息（例如秒传命中） */
  message?: string;
}

export interface ImageBedUploadOptions {
  outputFormat?: string;
  cdnDomain?: string;
  storageDestination?: string;
  passwordEnabled?: boolean;
  imagePassword?: string;
  passwordType?: string;
  passwordQuestion?: string;
}

// IPFS服务设置（支持从 MongoDB 读取配置，优先于环境变量）
export interface IPFSSettingDoc {
  key: string;
  value: string;
  updatedAt?: Date;
}

export const IPFS_SETTING_KEYS = [
  "IPFS_UPLOAD_URL",
  "IPFS_UA",
  "IPFS_BYPASS_UA_KEYWORD",
  "IPFS_ALLOW_ALL_FILE_TYPES",
  "IPFS_DEV_SKIP_TURNSTILE",
  "IMAGE_BED_API_URL",
  "IMAGE_BED_CDN_DOMAIN",
  "IMAGE_BED_STORAGE_DESTINATION",
  "IMAGE_BED_OUTPUT_FORMAT",
] as const;

export type IPFSSettingKey = (typeof IPFS_SETTING_KEYS)[number];
