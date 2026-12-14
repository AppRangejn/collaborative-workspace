import Image, { type ImageOptions } from '@tiptap/extension-image';

const ATTACHMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isAttachmentId = (value: unknown): value is string => typeof value === 'string' && ATTACHMENT_ID.test(value);

export interface AttachmentImageOptions extends ImageOptions {
  resolveSrc: (attachmentId: string) => string;
}

export const AttachmentImage = Image.extend<AttachmentImageOptions>({
  addOptions() {
    const parent = this.parent?.() as ImageOptions;
    return {
      ...parent,
      inline: false,
      allowBase64: false,
      resolveSrc: (attachmentId: string) => `/api/attachments/${attachmentId}`,
    };
  },

  addAttributes() {
    const resolveSrc = this.options.resolveSrc;
    return {
      attachmentId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-attachment-id'),
        renderHTML: (attributes) => {
          const id = attributes.attachmentId as unknown;
          return isAttachmentId(id) ? { 'data-attachment-id': id, src: resolveSrc(id) } : {};
        },
      },
      alt: {
        default: '',
        parseHTML: (element) => element.getAttribute('alt') ?? '',
        renderHTML: (attributes) => ({ alt: typeof attributes.alt === 'string' ? attributes.alt : '' }),
      },
    };
  },
});
