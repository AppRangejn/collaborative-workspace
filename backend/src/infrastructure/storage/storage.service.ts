import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { setTimeout as sleep } from 'node:timers/promises';
import { storageConfig } from '../../config/index.js';
import { PRESIGNED_URL_TTL_SECONDS, S3_CLIENT, S3_PRESIGN_CLIENT } from '../../constants/index.js';

const ENSURE_BUCKET_ATTEMPTS = 5;
const ENSURE_BUCKET_DELAY_MS = 2_000;

export interface StoredObject {
  sizeBytes: number;
  contentType: string | undefined;
}

@Injectable()
export class StorageService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StorageService.name);

  constructor(
    @Inject(S3_CLIENT) private readonly client: S3Client,
    @Inject(S3_PRESIGN_CLIENT) private readonly presignClient: S3Client,
    @Inject(storageConfig.KEY) private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  get bucket(): string {
    return this.config.bucket;
  }

  onApplicationBootstrap(): void {
    void this.prepareBucket();
  }

  private async prepareBucket(): Promise<void> {
    for (let attempt = 1; attempt <= ENSURE_BUCKET_ATTEMPTS; attempt++) {
      try {
        await this.ensureBucket();
        return;
      } catch (error) {
        this.logger.warn({
          event: 'storage.bucket_not_ready',
          bucket: this.bucket,
          attempt,
          error: error instanceof Error ? error.message : String(error),
        });
        if (attempt < ENSURE_BUCKET_ATTEMPTS) await sleep(ENSURE_BUCKET_DELAY_MS);
      }
    }
    this.logger.error({ event: 'storage.unavailable', bucket: this.bucket });
  }

  async ping(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  presignUpload(key: string, contentType: string, sizeBytes: number): Promise<string> {
    return getSignedUrl(
      this.presignClient,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: sizeBytes }),
      { expiresIn: PRESIGNED_URL_TTL_SECONDS },
    );
  }

  presignDownload(key: string, fileName: string): Promise<string> {
    return getSignedUrl(
      this.presignClient,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: `inline; filename="${encodeURIComponent(fileName)}"`,
      }),
      { expiresIn: PRESIGNED_URL_TTL_SECONDS },
    );
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { sizeBytes: result.ContentLength ?? 0, contentType: result.ContentType };
    } catch (error) {
      if ((error as { name?: string }).name === 'NotFound') return null;
      throw error;
    }
  }

  private async ensureBucket(): Promise<void> {
    try {
      await this.ping();
    } catch (error) {
      if ((error as { name?: string }).name !== 'NotFound') throw error;
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.logger.log({ event: 'storage.bucket_created', bucket: this.bucket });
    }
  }
}
