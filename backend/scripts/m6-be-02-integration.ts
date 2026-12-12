/**
 * M6-BE-02 本机沙箱联调：个人提醒扫描 → PERSONAL_REMINDER SENT → NDJSON 证据。
 * 用法（须先停 start:worker:dev，避免争抢意图）：
 *   $env:WECHAT_NOTIFICATION_MODE='sandbox'
 *   $env:WECHAT_REMINDER_TEMPLATE_ID='sandbox-tmpl-m6-dev'
 *   npx ts-node --transpile-only scripts/m6-be-02-integration.ts
 *
 * 不等于微信真机实发；不得宣称 M6-QA Accepted。
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import type { EnvironmentVariables } from '../src/config/environment';
import { PrismaService } from '../src/database/prisma.service';
import { AuditService } from '../src/infrastructure/audit/audit.service';
import { captureActivityRuleVersion } from '../src/modules/activity/activity-rule-version';
import { NotificationGateway } from '../src/modules/notification/notification.gateway';
import { NudgeService } from '../src/modules/notification/nudge.service';
import { NotificationWorker } from '../src/modules/notification/notification.worker';

type Row = { ok: boolean; name: string; detail?: string };

function evidencePath() {
  return (
    process.env.WECHAT_NOTIFICATION_SANDBOX_LOG ||
    join(process.cwd(), 'storage', 'notification-sandbox', 'deliveries.ndjson')
  );
}

function print(rows: Row[]) {
  for (const row of rows) {
    console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.name}${row.detail ? `  ${row.detail}` : ''}`);
  }
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\nM6-BE-02 sandbox integrate: ${rows.length - failed}/${rows.length} passed`);
  return failed === 0;
}

async function main() {
  const results: Row[] = [];
  const mode = String(process.env.WECHAT_NOTIFICATION_MODE || '').toLowerCase();
  const templateId = process.env.WECHAT_REMINDER_TEMPLATE_ID || 'sandbox-tmpl-m6-dev';
  process.env.WECHAT_NOTIFICATION_MODE = mode === 'sandbox' ? 'sandbox' : 'sandbox';
  process.env.WECHAT_REMINDER_TEMPLATE_ID = templateId;

  if (mode && mode !== 'sandbox') {
    results.push({
      ok: false,
      name: 'mode',
      detail: `expected sandbox, got ${mode}`,
    });
  } else {
    results.push({ ok: true, name: 'mode', detail: 'sandbox' });
  }

  const db = new PrismaClient();
  const ownerId = randomUUID();
  const memberId = randomUUID();
  const activityId = randomUUID();
  const at = new Date('2026-11-22T12:00:00Z'); // Asia/Shanghai 20:00
  const evidenceFile = evidencePath();
  const beforeSize = existsSync(evidenceFile) ? statSync(evidenceFile).size : 0;

  const config = {
    get: (key: string) => (key === 'WECHAT_REMINDER_TEMPLATE_ID' ? templateId : ''),
  } as ConfigService<EnvironmentVariables, true>;
  const prisma = db as unknown as PrismaService;
  const gateway = new NotificationGateway(config, prisma);
  const nudges = new NudgeService(prisma, new AuditService(prisma), gateway);
  const worker = new NotificationWorker(prisma, config, gateway, nudges);

  try {
    await db.$connect();
    results.push({ ok: true, name: 'db-connect' });
  } catch (error) {
    results.push({
      ok: false,
      name: 'db-connect',
      detail: error instanceof Error ? error.message : String(error),
    });
    process.exit(print(results) ? 0 : 1);
  }

  try {
    await db.user.createMany({
      data: [ownerId, memberId].map((id) => ({ id, openid: `m6be02-${id}` })),
    });
    await db.activity.create({
      data: {
        id: activityId,
        ownerId,
        type: 'CHECKIN',
        title: 'M6-BE-02 沙箱个人提醒',
        timezone: 'Asia/Shanghai',
        status: 'PUBLISHED',
        startAt: new Date('2026-11-17T00:00:00Z'),
        publishedAt: new Date('2026-11-17T00:00:00Z'),
        members: {
          create: {
            userId: memberId,
            status: 'ACTIVE',
            joinedAt: new Date('2026-11-17T00:00:00Z'),
          },
        },
        rule: {
          create: {
            frequencyType: 'DAILY',
            dailyStartTime: '18:00',
            dailyEndTime: '20:00',
            contentRule: {
              text: { enabled: true, required: false, maxLength: 100 },
              minimumContentTypes: 1,
            },
          },
        },
      },
    });
    await db.$transaction(async (tx) => captureActivityRuleVersion(tx, activityId, false));
    await db.activityRuleVersion.updateMany({
      where: { activityId },
      data: { effectiveBusinessDate: new Date('2026-11-17T00:00:00Z') },
    });
    await db.$executeRaw`INSERT INTO wechat_subscription_grants (user_id,template_id,grant_status,available_count)
      VALUES (${memberId}::uuid,${templateId},'ACCEPT',3)`;
    await db.$executeRaw`INSERT INTO reminder_rules (id,user_id,activity_id,enabled,remind_time,timezone,weekdays,skip_when_completed)
      VALUES (${randomUUID()}::uuid,${memberId}::uuid,${activityId}::uuid,true,'20:00'::time,'Asia/Shanghai',ARRAY[]::smallint[],true)`;
    results.push({ ok: true, name: 'fixture', detail: `activity=${activityId}` });
  } catch (error) {
    results.push({
      ok: false,
      name: 'fixture',
      detail: error instanceof Error ? error.message : String(error),
    });
    await db.$disconnect();
    process.exit(print(results) ? 0 : 1);
  }

  try {
    await worker.run(at);
    const [intent] = await db.$queryRaw<
      Array<{ purpose: string; status: string; business_date: Date }>
    >`
      SELECT purpose,status,business_date FROM notification_intents
      WHERE activity_id=${activityId}::uuid AND user_id=${memberId}::uuid
        AND purpose='PERSONAL_REMINDER' AND business_date='2026-11-22'::date`;
    if (!intent) {
      results.push({ ok: false, name: 'personal-intent', detail: 'missing' });
    } else if (intent.status !== 'SENT') {
      results.push({
        ok: false,
        name: 'personal-intent',
        detail: `status=${intent.status}`,
      });
    } else {
      results.push({ ok: true, name: 'personal-intent', detail: 'PERSONAL_REMINDER SENT' });
    }

    const afterSize = existsSync(evidenceFile) ? statSync(evidenceFile).size : 0;
    if (afterSize <= beforeSize) {
      results.push({
        ok: false,
        name: 'sandbox-evidence-growth',
        detail: `file=${evidenceFile} before=${beforeSize} after=${afterSize}`,
      });
    } else {
      const added = readFileSync(evidenceFile, 'utf8')
        .slice(beforeSize)
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, string>;
          } catch {
            return null;
          }
        })
        .filter(Boolean) as Array<Record<string, string>>;
      const hit = added.find(
        (row) =>
          row.purpose === 'PERSONAL_REMINDER' &&
          row.result === 'SENT' &&
          row.userId === memberId &&
          row.activityId === activityId,
      );
      if (!hit) {
        results.push({
          ok: false,
          name: 'sandbox-evidence-row',
          detail: `added=${added.length}`,
        });
      } else {
        results.push({
          ok: true,
          name: 'sandbox-evidence-row',
          detail: `businessDate=${hit.businessDate}`,
        });
      }
    }

    // Same-day dedupe: second run must not create another PERSONAL_REMINDER SENT
    await worker.run(at);
    const intents = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM notification_intents
      WHERE activity_id=${activityId}::uuid AND user_id=${memberId}::uuid
        AND purpose='PERSONAL_REMINDER' AND business_date='2026-11-22'::date`;
    if (intents.length === 1) {
      results.push({ ok: true, name: 'same-day-dedupe', detail: '1 intent' });
    } else {
      results.push({ ok: false, name: 'same-day-dedupe', detail: `count=${intents.length}` });
    }
  } catch (error) {
    results.push({
      ok: false,
      name: 'worker-run',
      detail: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await db.$executeRaw`DELETE FROM notification_attempts WHERE intent_id IN (SELECT id FROM notification_intents WHERE activity_id=${activityId}::uuid)`;
    await db.$executeRaw`DELETE FROM notification_intents WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM wechat_subscription_grants WHERE user_id=${memberId}::uuid`;
    await db.$executeRaw`DELETE FROM reminder_rules WHERE activity_id=${activityId}::uuid`;
    await db.$executeRaw`DELETE FROM activity_rule_versions WHERE activity_id=${activityId}::uuid`;
    await db.activityMember.deleteMany({ where: { activityId } });
    await db.activityRule.deleteMany({ where: { activityId } }).catch(() => undefined);
    await db.activity.delete({ where: { id: activityId } }).catch(() => undefined);
    await db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } });
    await db.$disconnect();
  }

  process.exit(print(results) ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
