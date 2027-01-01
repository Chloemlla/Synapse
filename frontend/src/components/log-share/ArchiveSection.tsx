import React from 'react';
import { motion } from 'framer-motion';
import {
  FaArchive,
  FaCloud,
  FaCompress,
  FaLink,
  FaSync,
  FaTrash,
} from 'react-icons/fa';
import { inputClass, primaryButtonClass, secondaryButtonClass } from './logShareStyles';

export interface ArchiveSectionProps {
  adminPassword: string;
  canWrite: boolean;
  isLoadingArchives: boolean;
  archives: any[];
  formatFileSize: (bytes: number) => string;
  onAdminPasswordChange: (value: string) => void;
  onOpenCreateModal: () => void;
  onLoadArchives: () => void;
  onDeleteArchive: (archiveName: string) => void;
}

export const ArchiveSection: React.FC<ArchiveSectionProps> = ({
  adminPassword,
  canWrite,
  isLoadingArchives,
  archives,
  formatFileSize,
  onAdminPasswordChange,
  onOpenCreateModal,
  onLoadArchives,
  onDeleteArchive,
}) => {
  return (
    <motion.div
      className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white/82 p-5 shadow-sm backdrop-blur-xl sm:p-7"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.2 }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
            <FaArchive className="text-slate-500" /> Archive
          </div>
          <h3 className="mt-2 text-xl font-semibold text-slate-900">日志归档管理</h3>
        </div>
        <input
          type="password"
          className={`${inputClass} w-44`}
          value={adminPassword}
          onChange={(e) => onAdminPasswordChange(e.target.value)}
          placeholder="管理员密码"
          autoComplete="off"
        />
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <motion.button
          onClick={onOpenCreateModal}
          className={primaryButtonClass}
          whileTap={{ scale: 0.97 }}
          disabled={!adminPassword}
        >
          <FaCompress className="text-xs" />
          创建归档
        </motion.button>
        <motion.button
          onClick={onLoadArchives}
          className={secondaryButtonClass}
          whileTap={{ scale: 0.97 }}
          disabled={isLoadingArchives}
        >
          <FaSync className={`text-xs ${isLoadingArchives ? 'animate-spin' : ''}`} />
          刷新列表
        </motion.button>
      </div>

      <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 text-sm leading-6 text-slate-600">
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">归档功能说明</div>
        <div className="space-y-1 text-xs text-slate-600">
          <div>• <strong className="text-slate-700">压缩存储：</strong>自动使用 gzip 压缩，节省存储空间</div>
          <div>• <strong className="text-slate-700">IPFS 上传：</strong>压缩文件自动上传到 IPFS 分布式存储</div>
          <div>• <strong className="text-slate-700">本地清理：</strong>上传成功后自动删除本地压缩文件</div>
          <div>• <strong className="text-slate-700">模式匹配：</strong>支持正则表达式过滤文件</div>
        </div>
      </div>

      {/* 归档列表 */}
      <div className="mt-5 space-y-3">
        {isLoadingArchives ? (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-slate-500">
            <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            加载归档列表中...
          </div>
        ) : archives.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-400">暂无归档记录</div>
        ) : (
          archives.map((archive, idx) => (
            <motion.div
              key={archive.archiveName}
              className="rounded-2xl border border-slate-200 bg-white/80 p-4 backdrop-blur-xl"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: 0.04 * idx }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <FaArchive className="text-slate-500" />
                    <span className="font-semibold text-slate-900">{archive.archiveName}</span>
                    {archive.ipfsUpload?.enabled && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200/70 bg-emerald-50/80 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                        <FaCloud className="text-[10px]" />
                        IPFS 已上传
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">创建时间</span>
                      <span className="text-slate-700">{new Date(archive.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">创建者</span>
                      <span className="text-slate-700">{archive.createdBy}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">文件数量</span>
                      <span className="text-slate-700">{archive.totalFiles}</span>
                    </div>
                    {archive.databaseLogsIncluded !== undefined && (
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">数据库日志</span>
                        <span className="text-slate-700">{archive.databaseLogsIncluded}</span>
                      </div>
                    )}
                    {archive.fileSystemLogsIncluded !== undefined && (
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">文件系统日志</span>
                        <span className="text-slate-700">{archive.fileSystemLogsIncluded}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">原始大小</span>
                      <span className="text-slate-700">{formatFileSize(archive.originalTotalSize)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">压缩后大小</span>
                      <span className="text-slate-700">{formatFileSize(archive.compressedTotalSize)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">压缩率</span>
                      <span className="font-medium text-emerald-600">{archive.overallCompressionRatio}</span>
                    </div>
                    {archive.ipfsUpload && (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">IPFS 上传</span>
                          <span className={`font-medium ${archive.ipfsUpload.uploadedFiles > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {archive.ipfsUpload.uploadedFiles}/{archive.ipfsUpload.totalFiles}
                          </span>
                        </div>
                        {archive.ipfsUpload.uploadResults && archive.ipfsUpload.uploadResults.length > 0 && archive.ipfsUpload.uploadResults[0].uploadSuccess && (
                          <div className="mt-2 border-t border-slate-100 pt-2">
                            <div className="mb-1 flex items-center justify-between">
                              <span className="text-slate-500">IPFS CID</span>
                              <button
                                onClick={() => navigator.clipboard.writeText(archive.ipfsUpload.uploadResults[0].ipfsCid)}
                                className="rounded-2xl border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700 transition hover:border-slate-300 hover:text-slate-900"
                                title="点击复制CID"
                              >
                                {archive.ipfsUpload.uploadResults[0].ipfsCid?.substring(0, 20)}...
                              </button>
                            </div>
                            <div className="flex flex-col gap-1">
                              <a
                                href={archive.ipfsUpload.uploadResults[0].web2Url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-slate-700 underline-offset-2 hover:text-slate-900 hover:underline"
                              >
                                <FaCloud className="h-3 w-3" />
                                Web2 下载链接
                              </a>
                              <a
                                href={archive.ipfsUpload.uploadResults[0].ipfsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-slate-700 underline-offset-2 hover:text-slate-900 hover:underline"
                              >
                                <FaLink className="h-3 w-3" />
                                IPFS 协议链接
                              </a>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {canWrite && (
                  <motion.button
                    onClick={() => onDeleteArchive(archive.archiveName)}
                    className="inline-flex items-center justify-center rounded-2xl border border-rose-200 bg-rose-50/80 px-2.5 py-2 text-rose-700 transition hover:border-rose-300 hover:bg-rose-100"
                    whileTap={{ scale: 0.95 }}
                    aria-label="删除归档"
                  >
                    <FaTrash className="text-xs" />
                  </motion.button>
                )}
              </div>
            </motion.div>
          ))
        )}
      </div>
    </motion.div>
  );
};
