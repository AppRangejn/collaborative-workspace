import { Module } from '@nestjs/common';
import { PlanLimitsService } from './plan-limits.service.js';

@Module({
  providers: [PlanLimitsService],
  exports: [PlanLimitsService],
})
export class PlanLimitsModule {}
