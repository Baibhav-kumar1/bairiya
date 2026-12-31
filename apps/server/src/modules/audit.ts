import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';

export async function logAudit(params: {
  actorId?: string;
  action: string;
  targetType: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
}) {
  await prisma.auditLog
    .create({
      data: {
        actorId: params.actorId ?? null,
        action: params.action,
        targetType: params.targetType,
        targetId: params.targetId ?? null,
        metadataJson: params.metadata as Prisma.InputJsonValue | undefined,
        ipAddress: params.ipAddress ?? null,
      },
    })
    .catch(() => {});
}

export async function logSecurityEvent(params: {
  userId?: string;
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  eventType: string;
  ipAddress?: string;
  details?: Record<string, unknown>;
}) {
  await prisma.securityEvent
    .create({
      data: {
        userId: params.userId ?? null,
        severity: params.severity,
        eventType: params.eventType,
        ipAddress: params.ipAddress ?? null,
        detailsJson: params.details as Prisma.InputJsonValue | undefined,
      },
    })
    .catch(() => {});
}
