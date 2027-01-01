import fs from "node:fs";
import path from "node:path";
import { mongoose } from "../services/infra/mongoService";
import logger from "../utils/logger";

interface TtsAudioAssetDocument {
  contentHash: string;
  fileName: string;
  outputFormat: string;
  mimeType: string;
  size: number;
  watermarkId?: string;
  ownerUserId?: string;
  sourceTaskId?: string;
  sourceFingerprintHash?: string;
  policyVersion?: string;
  audioData: Buffer;
  createdAt: Date;
  updatedAt: Date;
}

export type TtsAudioAssetStorage = "mongo" | "file";

export interface TtsAudioAssetMetadata {
  id?: string;
  contentHash: string;
  fileName: string;
  outputFormat: string;
  mimeType: string;
  size: number;
  watermarkId?: string;
  ownerUserId?: string;
  sourceTaskId?: string;
  sourceFingerprintHash?: string;
  policyVersion?: string;
  storage: TtsAudioAssetStorage;
  createdAt?: Date;
  updatedAt?: Date;
}

const TtsAudioAssetSchema = new mongoose.Schema<TtsAudioAssetDocument>(
  {
    contentHash: { type: String, required: true, index: true },
    fileName: { type: String, required: true, unique: true, index: true },
    outputFormat: { type: String, required: true, index: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    watermarkId: { type: String, index: true },
    ownerUserId: { type: String, index: true },
    sourceTaskId: { type: String, index: true },
    sourceFingerprintHash: { type: String },
    policyVersion: { type: String },
    audioData: { type: Buffer, required: true },
  },
  {
    collection: "tts_audio_assets",
    timestamps: true,
  },
);

const TtsAudioAssetModel =
  mongoose.models.TtsAudioAsset || mongoose.model<TtsAudioAssetDocument>("TtsAudioAsset", TtsAudioAssetSchema);

/**
 * 取回可写盘的音频字节。
 *
 * `.lean()` 不做 schema 转换，Buffer 字段取回来是 BSON Binary 而不是 Node Buffer，
 * 直接喂给 fs.writeFile 会抛 ERR_INVALID_ARG_TYPE——结果是 Mongo 里明明有音频，
 * 回填磁盘却永远失败，接口只能 404。Binary 的真实字节在 `.buffer`（也可能是
 * 老式 bson 的 `value()`）里，这里统一收敛成 Node Buffer。
 */
export function toAudioBuffer(value: unknown): Buffer | null {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);

  const binary = value as { buffer?: unknown; value?: unknown } | null;
  if (binary && binary.buffer instanceof Uint8Array) return Buffer.from(binary.buffer);
  if (binary && typeof binary.value === "function") {
    const legacy = (binary.value as (raw?: boolean) => unknown)(true);
    if (legacy instanceof Uint8Array) return Buffer.from(legacy);
    if (typeof legacy === "string") return Buffer.from(legacy, "binary");
  }
  return null;
}

export class TtsAudioAssetStore {
  public resolveMimeType(outputFormat: string) {
    switch (outputFormat) {
      case "wav":
        return "audio/wav";
      case "aac":
        return "audio/aac";
      case "flac":
        return "audio/flac";
      case "opus":
        return "audio/opus";
      case "pcm":
        return "audio/pcm";
      case "mp3":
      default:
        return "audio/mpeg";
    }
  }

  public buildFileOnlyMetadata(params: {
    contentHash: string;
    fileName: string;
    outputFormat: string;
    size: number;
    watermarkId?: string;
    ownerUserId?: string;
    sourceTaskId?: string;
    sourceFingerprintHash?: string;
    policyVersion?: string;
  }): TtsAudioAssetMetadata {
    return {
      contentHash: params.contentHash,
      fileName: params.fileName,
      outputFormat: params.outputFormat,
      mimeType: this.resolveMimeType(params.outputFormat),
      size: params.size,
      watermarkId: params.watermarkId,
      ownerUserId: params.ownerUserId,
      sourceTaskId: params.sourceTaskId,
      sourceFingerprintHash: params.sourceFingerprintHash,
      policyVersion: params.policyVersion,
      storage: "file",
    };
  }

  private mapMetadata(asset: any): TtsAudioAssetMetadata | null {
    if (!asset) {
      return null;
    }

    return {
      id: asset._id ? String(asset._id) : undefined,
      contentHash: asset.contentHash,
      fileName: asset.fileName,
      outputFormat: asset.outputFormat,
      mimeType: asset.mimeType,
      size: asset.size,
      watermarkId: asset.watermarkId,
      ownerUserId: asset.ownerUserId,
      sourceTaskId: asset.sourceTaskId,
      sourceFingerprintHash: asset.sourceFingerprintHash,
      policyVersion: asset.policyVersion,
      storage: "mongo",
      createdAt: asset.createdAt,
      updatedAt: asset.updatedAt,
    };
  }

  public async persistAudioAsset(params: {
    contentHash: string;
    fileName: string;
    outputFormat: string;
    buffer: Buffer;
    watermarkId?: string;
    ownerUserId?: string;
    sourceTaskId?: string;
    sourceFingerprintHash?: string;
    policyVersion?: string;
  }): Promise<TtsAudioAssetMetadata | null> {
    if (mongoose.connection.readyState !== 1) {
      return null;
    }

    try {
      const asset = await TtsAudioAssetModel.findOneAndUpdate(
        { fileName: params.fileName },
        {
          $set: {
            contentHash: params.contentHash,
            fileName: params.fileName,
            outputFormat: params.outputFormat,
            mimeType: this.resolveMimeType(params.outputFormat),
            size: params.buffer.length,
            watermarkId: params.watermarkId,
            ownerUserId: params.ownerUserId,
            sourceTaskId: params.sourceTaskId,
            sourceFingerprintHash: params.sourceFingerprintHash,
            policyVersion: params.policyVersion,
            audioData: params.buffer,
          },
        },
        { upsert: true, returnDocument: "after" },
      )
        .lean()
        .exec();
      return this.mapMetadata(asset);
    } catch (error) {
      logger.warn("TTS 音频写入 MongoDB 失败", { error, fileName: params.fileName });
      return null;
    }
  }

  public async getAudioAssetMetadata(fileName: string): Promise<TtsAudioAssetMetadata | null> {
    if (mongoose.connection.readyState !== 1) {
      return null;
    }

    try {
      return await TtsAudioAssetModel.findOne({ fileName })
        .select("-audioData")
        .lean()
        .exec()
        .then((asset) => this.mapMetadata(asset));
    } catch (error) {
      logger.warn("TTS audio metadata read failed", { error, fileName });
      return null;
    }
  }

  public async getAudioAssetMetadataBatch(fileNames: string[]): Promise<Map<string, TtsAudioAssetMetadata>> {
    const metadataByFileName = new Map<string, TtsAudioAssetMetadata>();
    if (fileNames.length === 0 || mongoose.connection.readyState !== 1) {
      return metadataByFileName;
    }

    try {
      const assets = (await TtsAudioAssetModel.find({ fileName: { $in: fileNames } })
        .select("-audioData")
        .lean()
        .exec()) as any[];
      for (const asset of assets) {
        const metadata = this.mapMetadata(asset);
        if (metadata?.fileName) {
          metadataByFileName.set(metadata.fileName, metadata);
        }
      }
    } catch (error) {
      logger.warn("TTS audio metadata batch read failed", { error, total: fileNames.length });
    }

    return metadataByFileName;
  }

  public async resolveAvailableAssets(fileNames: string[], outputDir: string): Promise<Set<string>> {
    const available = new Set<string>();
    const candidates = [...new Set(fileNames.filter((fileName) => typeof fileName === "string" && fileName))];
    if (candidates.length === 0) {
      return available;
    }

    const metadataByFileName = await this.getAudioAssetMetadataBatch(candidates);
    await Promise.all(
      candidates.map(async (fileName) => {
        if (metadataByFileName.has(fileName) || (await this.isAssetOnDisk(fileName, outputDir))) {
          available.add(fileName);
        }
      }),
    );

    return available;
  }

  private async isAssetOnDisk(fileName: string, outputDir: string): Promise<boolean> {
    if (path.basename(fileName) !== fileName) {
      return false;
    }

    try {
      await fs.promises.access(path.join(path.resolve(outputDir), fileName), fs.constants.R_OK);
      return true;
    } catch {
      return false;
    }
  }

  public async restoreAudioAssetToDisk(fileName: string, outputDir: string) {
    if (!fileName || fileName === '.' || fileName === '..' || fileName !== path.basename(fileName) || fileName.includes('\\')) return false;
    if (mongoose.connection.readyState !== 1) {
      return false;
    }

    try {
      const asset = await TtsAudioAssetModel.findOne({ fileName }).lean().exec();
      const audioData = toAudioBuffer(asset?.audioData);
      if (!audioData) {
        return false;
      }

      const filePath = path.join(outputDir, fileName);
      await fs.promises.mkdir(outputDir, { recursive: true });
      await fs.promises.writeFile(filePath, audioData);
      return true;
    } catch (error) {
      logger.warn("TTS 音频从 MongoDB 恢复到磁盘失败", { error, fileName });
      return false;
    }
  }
}

export const ttsAudioAssetStore = new TtsAudioAssetStore();
