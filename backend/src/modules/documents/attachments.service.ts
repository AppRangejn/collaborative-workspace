import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AppException, ErrorCode, NotFoundAppException } from '../../common/exceptions/index.js';
import { PENDING_UPLOAD_TTL_MS, PRESIGNED_URL_TTL_SECONDS } from '../../constants/index.js';
import { AttachmentStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { StorageService, UPLOADS_PREFIX } from '../../infrastructure/storage/storage.service.js';
import { PlanLimitsService } from '../billing/plan-limits/plan-limits.service.js';
import { DocumentAccessService } from './access/document-access.service.js';
import { referencedAttachmentIds } from './attachments-cleanup.service.js';
import { IMAGE_SIGNATURE_BYTES, matchesImageSignature } from './content/image-signature.js';
import { AttachmentDto, AttachmentUploadDto, AttachmentUrlDto, CreateAttachmentDto } from './dto/attachment.dto.js';
import { PublicationService } from './publication.service.js';

interface AttachmentRow {
  id: string;
  documentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: bigint;
  status: AttachmentStatus;
}

const toDto = (a: AttachmentRow): AttachmentDto => ({
  id: a.id,
  documentId: a.documentId,
  fileName: a.fileName,
  mimeType: a.mimeType,
  sizeBytes: Number(a.sizeBytes),
  status: a.status,
});

const invalid = (message: string) => new AppException(HttpStatus.UNPROCESSABLE_ENTITY, ErrorCode.AttachmentInvalid, message);

export const uploadKey = (workspaceId: string, attachmentId: string): string => `${UPLOADS_PREFIX}${workspaceId}/${attachmentId}`;
export const attachmentKey = (workspaceId: string, documentId: string, attachmentId: string): string =>
  `${workspaceId}/${documentId}/${attachmentId}`;

const isPreconditionFailure = (error: unknown): boolean => {
  const name = (error as { name?: string; $metadata?: { httpStatusCode?: number } }).name;
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return name === 'PreconditionFailed' || status === 412;
};

@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly planLimits: PlanLimitsService,
    private readonly storage: StorageService,
    private readonly publication: PublicationService,
  ) {}

  async createUpload(
    userId: string,
    documentId: string,
    dto: CreateAttachmentDto,
    shareToken?: string,
  ): Promise<AttachmentUploadDto> {
    const access = await this.access.require({ userId, documentId, shareToken }, 'edit');
    const attachment = await this.prisma.$transaction(async (tx) => {
      await this.planLimits.lockPlan(tx, access.workspaceId);
      const reserved = await tx.attachment.aggregate({
        _sum: { sizeBytes: true },
        where: {
          workspaceId: access.workspaceId,
          status: AttachmentStatus.PENDING,
          createdAt: { gt: new Date(Date.now() - PENDING_UPLOAD_TTL_MS) },
        },
      });
      await this.planLimits.assertCanStore(tx, access.workspaceId, dto.sizeBytes + Number(reserved._sum.sizeBytes ?? 0));
      const created = await tx.attachment.create({
        data: {
          workspaceId: access.workspaceId,
          documentId,
          uploadedById: userId,
          storageKey: `pending/${crypto.randomUUID()}`,
          fileName: dto.fileName,
          mimeType: dto.mimeType,
          sizeBytes: BigInt(dto.sizeBytes),
        },
      });
      return tx.attachment.update({
        where: { id: created.id },
        data: { storageKey: uploadKey(access.workspaceId, created.id) },
      });
    });

    const uploadUrl = await this.storage.presignUpload(attachment.storageKey, dto.mimeType, dto.sizeBytes);
    return {
      attachment: toDto(attachment),
      uploadUrl,
      uploadHeaders: { 'Content-Type': dto.mimeType },
    };
  }

  async complete(userId: string, attachmentId: string, shareToken?: string): Promise<AttachmentDto> {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } });
    if (!attachment) throw new NotFoundAppException('Attachment');
    const access = await this.access.require({ userId, documentId: attachment.documentId, shareToken }, 'edit');
    if (attachment.status === AttachmentStatus.UPLOADED) return toDto(attachment);

    const stored = await this.storage.head(attachment.storageKey);
    if (!stored) return this.alreadyCompleted(attachmentId, () => invalid('The file has not been uploaded yet'));
    if (stored.sizeBytes !== Number(attachment.sizeBytes) || stored.contentType !== attachment.mimeType) {
      throw invalid('Uploaded file does not match the declared size or type');
    }

    const finalKey = attachmentKey(access.workspaceId, attachment.documentId, attachment.id);
    try {
      const prefix = await this.storage.readPrefix(attachment.storageKey, IMAGE_SIGNATURE_BYTES, stored.etag);
      if (!matchesImageSignature(attachment.mimeType, prefix)) {
        this.logger.warn({ event: 'attachment.signature_mismatch', attachmentId, mimeType: attachment.mimeType });
        throw invalid('Uploaded file content is not a valid image of the declared type');
      }
      if (attachment.storageKey !== finalKey) await this.storage.copy(attachment.storageKey, finalKey, stored.etag);
    } catch (error) {
      if (isPreconditionFailure(error)) throw invalid('The file changed while it was being checked. Upload it again.');
      throw error;
    }

    let updated;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        await this.planLimits.assertCanStore(tx, access.workspaceId, stored.sizeBytes);
        const { count } = await tx.attachment.updateMany({
          where: { id: attachmentId, status: AttachmentStatus.PENDING },
          data: { status: AttachmentStatus.UPLOADED, uploadedAt: new Date(), storageKey: finalKey },
        });
        if (count === 1) {
          await tx.workspace.update({
            where: { id: access.workspaceId },
            data: { storageUsedBytes: { increment: BigInt(stored.sizeBytes) } },
          });
        }
        return tx.attachment.findUniqueOrThrow({ where: { id: attachmentId } });
      });
    } catch (error) {
      const current = await this.prisma.attachment.findUnique({ where: { id: attachmentId }, select: { status: true } });
      if (current?.status !== AttachmentStatus.UPLOADED && attachment.storageKey !== finalKey) {
        await this.storage.deleteObject(finalKey).catch(() => undefined);
      }
      throw error;
    }
    if (attachment.storageKey !== finalKey) await this.storage.deleteObject(attachment.storageKey).catch(() => undefined);
    this.logger.log({ event: 'attachment.uploaded', attachmentId, documentId: attachment.documentId, bytes: stored.sizeBytes });
    return toDto(updated);
  }

  private async alreadyCompleted(attachmentId: string, otherwise: () => AppException): Promise<AttachmentDto> {
    const current = await this.prisma.attachment.findUnique({ where: { id: attachmentId } });
    if (current?.status === AttachmentStatus.UPLOADED) return toDto(current);
    throw otherwise();
  }

  async downloadUrl(userId: string, attachmentId: string, shareToken?: string): Promise<AttachmentUrlDto> {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } });
    if (!attachment || attachment.status !== AttachmentStatus.UPLOADED) throw new NotFoundAppException('Attachment');
    await this.access.require({ userId, documentId: attachment.documentId, shareToken }, 'view');
    return this.signed(attachment.storageKey, attachment.fileName);
  }

  async publicUrl(slug: string, attachmentId: string): Promise<string> {
    const page = await this.publication.publicPage(slug);
    const attachment = await this.prisma.attachment.findFirst({
      where: {
        id: attachmentId,
        status: AttachmentStatus.UPLOADED,
        document: { deletedAt: null, publication: { slug } },
      },
      select: { id: true, storageKey: true, fileName: true },
    });
    if (!attachment || !referencedAttachmentIds(page.blocks).has(attachment.id)) {
      throw new NotFoundAppException('Attachment');
    }
    return (await this.signed(attachment.storageKey, attachment.fileName)).url;
  }

  private async signed(key: string, fileName: string): Promise<AttachmentUrlDto> {
    return {
      url: await this.storage.presignDownload(key, fileName),
      expiresAt: new Date(Date.now() + PRESIGNED_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }
}
