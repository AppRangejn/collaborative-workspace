import Image, { type ImageOptions } from '@tiptap/extension-image';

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
          return typeof id === 'string' ? { 'data-attachment-id': id, src: resolveSrc(id) } : {};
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
