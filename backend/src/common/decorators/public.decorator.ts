import { SetMetadata } from '@nestjs/common';
import { IS_PUBLIC_ROUTE_KEY } from '../../constants/index.js';

/** Marks a route as accessible without an access token. */
export const Public = () => SetMetadata(IS_PUBLIC_ROUTE_KEY, true);
