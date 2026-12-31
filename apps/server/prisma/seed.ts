import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import crypto from 'node:crypto';

const prisma = new PrismaClient();

function makeUniqueCode(prefix = 'BRY') {
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function main() {
  const passwordHash = await hash('Bairiya@2026!', {
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });

  const admin = await prisma.user.upsert({
    where: { email: 'admin@bairiya.app' },
    update: {},
    create: {
      uniqueCode: 'BRY-ADMIN1',
      email: 'admin@bairiya.app',
      phone: '+14155550100',
      username: 'bairiya_admin',
      displayName: 'Bairiya Security Admin',
      bio: 'Platform operations & trust safety (zero access to private messages).',
      passwordHash,
      role: 'ADMIN',
      emailVerified: true,
      phoneVerified: true,
      onboardingComplete: true,
    },
  });

  const aarav = await prisma.user.upsert({
    where: { email: 'aarav@bairiya.app' },
    update: {},
    create: {
      uniqueCode: 'BRY-AARAV1',
      email: 'aarav@bairiya.app',
      phone: '+919800000001',
      username: 'aarav',
      displayName: 'Aarav Mehta',
      bio: 'Distributed systems & cryptography enthusiast.',
      passwordHash,
      role: 'USER',
      emailVerified: true,
      onboardingComplete: true,
    },
  });

  const maya = await prisma.user.upsert({
    where: { email: 'maya@bairiya.app' },
    update: {},
    create: {
      uniqueCode: 'BRY-MAYA01',
      email: 'maya@bairiya.app',
      phone: '+919800000002',
      username: 'maya',
      displayName: 'Maya Sen',
      bio: 'Designing calm, private software.',
      passwordHash,
      role: 'USER',
      emailVerified: true,
      onboardingComplete: true,
    },
  });

  const kiran = await prisma.user.upsert({
    where: { email: 'kiran@bairiya.app' },
    update: {},
    create: {
      uniqueCode: makeUniqueCode(),
      email: 'kiran@bairiya.app',
      phone: '+919800000003',
      username: 'kiran',
      displayName: 'Kiran Verma',
      bio: 'Mobile & WebRTC engineering.',
      passwordHash,
      role: 'USER',
      emailVerified: true,
      onboardingComplete: true,
    },
  });

  // Mutual contacts
  const pairs: [string, string][] = [
    [aarav.id, maya.id],
    [maya.id, aarav.id],
    [aarav.id, kiran.id],
    [kiran.id, aarav.id],
  ];
  for (const [ownerId, contactUserId] of pairs) {
    await prisma.contact.upsert({
      where: { ownerId_contactUserId: { ownerId, contactUserId } },
      update: {},
      create: { ownerId, contactUserId },
    });
  }

  // Create a sample group (no fake plaintext messages — real E2EE messages are sent by clients!)
  const existingGroup = await prisma.conversation.findFirst({
    where: { type: 'GROUP', title: 'Bairiya Core Architecture' },
  });

  if (!existingGroup) {
    await prisma.conversation.create({
      data: {
        type: 'GROUP',
        title: 'Bairiya Core Architecture',
        description: 'End-to-end encrypted engineering channel for Bairiya.',
        announcement: 'All messages in this group are protected with ratcheted Sender Keys.',
        inviteCode: 'bairiya-core-' + crypto.randomBytes(4).toString('hex'),
        createdById: aarav.id,
        members: {
          create: [
            { userId: aarav.id, role: 'OWNER' },
            { userId: maya.id, role: 'ADMIN' },
            { userId: kiran.id, role: 'MEMBER' },
          ],
        },
      },
    });
  }

  await prisma.auditLog.create({
    data: {
      actorId: admin.id,
      action: 'SYSTEM_SEED',
      targetType: 'DATABASE',
      metadataJson: { seededUsers: 4 },
    },
  });

  console.log('Seed completed cleanly.');
  console.log('Test accounts (password: Bairiya@2026!):');
  console.log('  Admin: admin@bairiya.app (@bairiya_admin)');
  console.log('  User 1: aarav@bairiya.app (@aarav)');
  console.log('  User 2: maya@bairiya.app (@maya)');
  console.log('  User 3: kiran@bairiya.app (@kiran)');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
