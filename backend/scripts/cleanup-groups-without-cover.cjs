/**
 * 解散所有未上传封面（coverFileId 为空）且尚未解散的圈子。
 *
 * 用法（在 backend 目录）：
 *   node scripts/cleanup-groups-without-cover.cjs --dry-run
 *   node scripts/cleanup-groups-without-cover.cjs
 */
const { PrismaClient, GroupStatus } = require('@prisma/client');

const DRY_RUN = process.argv.includes('--dry-run');

async function main() {
  const prisma = new PrismaClient();
  try {
    const targets = await prisma.group.findMany({
      where: {
        status: { not: GroupStatus.DISSOLVED },
        coverFileId: null,
      },
      select: { id: true, name: true, status: true, visibility: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const withCover = await prisma.group.count({
      where: {
        status: { not: GroupStatus.DISSOLVED },
        coverFileId: { not: null },
      },
    });
    console.log(`未解散圈子：无封面 ${targets.length}，有封面 ${withCover}`);
    for (const row of targets) {
      console.log(`- ${row.status}\t${row.visibility}\t${row.name}\t${row.id}`);
    }
    if (!targets.length) return;
    if (DRY_RUN) {
      console.log('dry-run：未写入。去掉 --dry-run 执行解散。');
      return;
    }
    const result = await prisma.group.updateMany({
      where: { id: { in: targets.map((row) => row.id) } },
      data: { status: GroupStatus.DISSOLVED },
    });
    console.log(`已解散 ${result.count} 个无封面圈子。`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
