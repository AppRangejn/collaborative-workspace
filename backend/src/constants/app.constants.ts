export const API_PREFIX = 'api';
export const API_DEFAULT_VERSION = '1';
export const SWAGGER_PATH = 'api/docs';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

/** Routes served outside of the versioned `/api` prefix. */
export const UNPREFIXED_ROUTES = ['health', 'metrics'] as const;
