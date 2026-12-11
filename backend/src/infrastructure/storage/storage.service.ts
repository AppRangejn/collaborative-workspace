import {
  CreateBucketCommand,
  HeadBucketCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { setTimeout as sleep } from 'node:timers/promises';
import { storageConfig } from '../../config/index.js';
import { S3_CLIENT, S3_PRESIGN_CLIENT } from '../../constants/index.js';

const ENSURE_BUCKET_ATTEMPTS = 5;
const ENSURE_BUCKET_DELAY_MS = 2_000;

/** S3-compatible object storage (MinIO locally). Issues presigned URLs. */
@Injectable()
export class StorageService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StorageService.name);

  constructor(
    @Inject(S3_CLIENT) readonly client: S3Client,
    @Inject(S3_PRESIGN_CLIENT) readonly presignClient: S3Client,
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  get bucket(): string {
    return this.config.bucket;
  }

  async onApplicationBootstrap(): Promise<void> {
    for (let attempt = 1; attempt <= ENSURE_BUCKET_ATTEMPTS; attempt++) {
      try {
        await this.ensureBucket();
        return;
      } catch (error) {
        this.logger.warn(
          `Bucket "${this.bucket}" is not ready (attempt ${attempt}/${ENSURE_BUCKET_ATTEMPTS}): ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        if (attempt < ENSURE_BUCKET_ATTEMPTS) await sleep(ENSURE_BUCKET_DELAY_MS);
      }
    }
    this.logger.error(`Object storage is unavailable; attachments will fail until it recovers`);
  }

  async ping(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
  }

  private async ensureBucket(): Promise<void> {
    try {
      await this.ping();
    } catch (error) {
      if ((error as { name?: string }).name !== 'NotFound') throw error;
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.logger.log(`Created bucket "${this.bucket}"`);
    }
  }
}
