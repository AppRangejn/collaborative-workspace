export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

/** S3 client pointed at the internal endpoint (server-to-storage calls). */
export const S3_CLIENT = Symbol('S3_CLIENT');
/** S3 client pointed at the public endpoint (URLs handed to browsers). */
export const S3_PRESIGN_CLIENT = Symbol('S3_PRESIGN_CLIENT');
