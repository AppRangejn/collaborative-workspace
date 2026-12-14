import { SetMetadata } from '@nestjs/common';
import { INTERNAL_CALLER_UNTHROTTLED_KEY } from '../../constants/index.js';

export const UnthrottledForInternalCaller = () => SetMetadata(INTERNAL_CALLER_UNTHROTTLED_KEY, true);
