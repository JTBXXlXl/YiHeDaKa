import { PrismaClient, UserStatus } from '@prisma/client';

const prisma = new PrismaClient();

const DEVELOPMENT_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  openid: 'easyhe_development_user',
  nickname: 'EasyHe 开发示例用户',
  status: UserStatus.ACTIVE,
} as const;

async function main(): Promise<void> {
  const byOpenid = await prisma.user.findUnique({
    where: { openid: DEVELOPMENT_USER.openid },
  });
  if (byOpenid) {
    await prisma.user.update({
      where: { openid: DEVELOPMENT_USER.openid },
      data: {
        nickname: DEVELOPMENT_USER.nickname,
        status: DEVELOPMENT_USER.status,
      },
    });
    return;
  }

  const byId = await prisma.user.findUnique({
    where: { id: DEVELOPMENT_USER.id },
  });
  if (byId) {
    // 固定示例 id 已被其它 openid 占用时，不抢 id；仅保证开发 openid 存在。
    await prisma.user.create({
      data: {
        openid: DEVELOPMENT_USER.openid,
        nickname: DEVELOPMENT_USER.nickname,
        status: DEVELOPMENT_USER.status,
      },
    });
    return;
  }

  await prisma.user.create({
    data: DEVELOPMENT_USER,
  });
}

main()
  .catch((error: unknown) => {
    console.error('数据库种子执行失败', error instanceof Error ? error.message : 'UNKNOWN_ERROR');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
