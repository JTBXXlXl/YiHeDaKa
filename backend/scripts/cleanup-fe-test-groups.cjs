/**
 * 将联调脚本创建的测试圈子解散（status -> DISSOLVED）。
 * 匹配名称以 M5 / M9 / M10 / M11 / M12 / M13 / M14 / M15 开头的圈子
 *（如 M14FE01完成…、M10FE01五维圈、M5FE04导出群 等）。
 *
 * 用法（在 backend 目录）：
 *   node scripts/cleanup-fe-test-groups.cjs --dry-run
 *   node scripts/cleanup-fe-test-groups.cjs
 */
const { PrismaClient, GroupStatus } = require('@prisma/client');

const DRY_RUN = process.argv.includes('--dry-run');
/** 联调种子圈名：M5… / M9… / M10…～M15… */
const TEST_NAME_RE = /^M(5|9|1[0-5])(\D|$)/i;

async function main() {
  const prisma = new PrismaClient();
  try {
    const candidates = await prisma.group.findMany({
      where: {
        status: { not: GroupStatus.DISSOLVED },
      },
      select: { id: true, name: true, status: true, visibility: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    const targets = candidates.filter((row) => TEST_NAME_RE.test(row.name || ''));
    console.log(`匹配到 ${targets.length} 个未解散测试圈子（模式 /^M(5|9|10-15)/）`);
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
    console.log(`已解散 ${result.count} 个圈子（不再出现在搜索/推荐）。`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
