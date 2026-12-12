import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function configureOpenApi(app: INestApplication, publicApiBaseUrl = ''): void {
  const builder = new DocumentBuilder()
    .setTitle('EasyHe API')
    .setDescription(
      '成功和错误响应均包含 requestId；前端依赖稳定 code，不解析 message。平台运营走 /api/v1/staff/* + 微信用户平台角色；密码 admin 后台已停用。',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .addTag('health', '基础设施健康检查')
    .addTag('auth', '身份与会话')
    .addTag('groups', '群组')
    .addTag('activities', '活动')
    .addTag('checkins', '打卡与签到')
    .addTag('files', '文件')
    .addTag('history', '历史')
    .addTag('statistics', '统计')
    .addTag('staff-books', '平台书本运营')
    .addTag('staff-files', '平台文件合规');

  const trimmed = publicApiBaseUrl.trim().replace(/\/$/, '');
  if (trimmed) {
    builder.addServer(trimmed, 'Public API');
  }

  const document = SwaggerModule.createDocument(app, builder.build());
  SwaggerModule.setup('docs', app, document, {
    jsonDocumentUrl: 'docs-json',
    customSiteTitle: 'EasyHe OpenAPI',
  });
}
