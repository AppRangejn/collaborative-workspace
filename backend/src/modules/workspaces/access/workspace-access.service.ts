import { Injectable } from '@nestjs/common';
import { ForbiddenAppException, NotFoundAppException } from '../../../common/exceptions/index.js';
import { WorkspaceRole } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import { hasWorkspaceRole } from './workspace-roles.js';

@Injectable()
export class WorkspaceAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async getRole(userId: string, workspaceId: string): Promise<WorkspaceRole | null> {
    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  async requireRole(userId: string, workspaceId: string, required: WorkspaceRole): Promise<WorkspaceRole> {
    const role = await this.getRole(userId, workspaceId);
    if (!role) throw new NotFoundAppException('Workspace');
    if (!hasWorkspaceRole(role, required)) throw new ForbiddenAppException();
    return role;
  }

  requireMember(userId: string, workspaceId: string): Promise<WorkspaceRole> {
    return this.requireRole(userId, workspaceId, WorkspaceRole.VIEWER);
  }
}
