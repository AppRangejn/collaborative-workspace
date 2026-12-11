import {
  CreateBucketCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { setTimeout as sleep } from 'node:timers/promises';
import { storageConfig } from '../../config/index.js';
import { PRESIGNED_URL_TTL_SECONDS, S3_CLIENT, S3_PRESIGN_CLIENT } from '../../constants/index.js';

const ENSURE_BUCKET_INITIAL_DELAY_MS = 1_000;
const ENSURE_BUCKET_MAX_DELAY_MS = 15_000;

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
    let delay = ENSURE_BUCKET_INITIAL_DELAY_MS;
    for (let attempt = 1; ; attempt++) {
      try {
        await this.ensureBucket();
        if (attempt > 1) this.logger.log({ event: 'storage.bucket_ready', bucket: this.bucket, attempt });
        return;
      } catch (error) {
        this.logger.warn({
          event: 'storage.bucket_not_ready',
          bucket: this.bucket,
          attempt,
          error: error instanceof Error ? error.message : String(error),
        });
        await sleep(delay);
        delay = Math.min(delay * 2, ENSURE_BUCKET_MAX_DELAY_MS);
      }
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async deletePrefix(prefix: string): Promise<number> {
    let deleted = 0;
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      const keys = (page.Contents ?? []).flatMap((item) => (item.Key ? [{ Key: item.Key }] : []));
      if (keys.length > 0) {
        await this.client.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys, Quiet: true } }));
        deleted += keys.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return deleted;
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
