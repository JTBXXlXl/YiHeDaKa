import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import {
  PersonalReminderRuleDto,
  ReminderActivityIdDto,
  ReminderPreferenceDto,
  ReminderSettingsDto,
  SubscriptionReceiptDto,
} from './notification.dto';
import { NotificationService } from './notification.service';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('activities'))
export class ActivityReminderController {
  constructor(private readonly notifications: NotificationService) {}

  @Get(':id/reminder-rule')
  rule(@Param() path: ReminderActivityIdDto, @Req() req: RequestWithId) {
    return this.notifications.rule(req.authUser!.id, path.id);
  }

  @Put(':id/reminder-rule')
  putRule(
    @Param() path: ReminderActivityIdDto,
    @Body() body: PersonalReminderRuleDto,
    @Req() req: RequestWithId,
  ) {
    return this.notifications.putRule(req.authUser!.id, path.id, body, req.requestId);
  }

  @Delete(':id/reminder-rule')
  deleteRule(@Param() path: ReminderActivityIdDto, @Req() req: RequestWithId) {
    return this.notifications.deleteRule(req.authUser!.id, path.id, req.requestId);
  }

  @Get(':id/reminder-settings')
  get(@Param() path: ReminderActivityIdDto, @Req() req: RequestWithId) {
    return this.notifications.settings(req.authUser!.id, path.id);
  }

  @Post(':id/reminder-settings')
  update(
    @Param() path: ReminderActivityIdDto,
    @Body() body: ReminderSettingsDto,
    @Req() req: RequestWithId,
  ) {
    return this.notifications.updateSettings(req.authUser!.id, path.id, body, req.requestId);
  }
}

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('notifications'))
export class NotificationController {
  constructor(private readonly notifications: NotificationService) {}

  @Post('wechat-subscriptions')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  subscribe(
    @Body() body: SubscriptionReceiptDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.notifications.recordSubscription(req.authUser!.id, body, key, req.requestId);
  }
}

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('me'))
export class MyReminderController {
  constructor(private readonly notifications: NotificationService) {}

  @Get('reminders')
  get(@Req() req: RequestWithId) {
    return this.notifications.me(req.authUser!.id);
  }

  @Post('reminder-preferences')
  preference(@Body() body: ReminderPreferenceDto, @Req() req: RequestWithId) {
    return this.notifications.preference(req.authUser!.id, body.incompleteOptOut, req.requestId);
  }

  @Post('reminders/test-send')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  testSend(
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.notifications.testSend(req.authUser!.id, key, req.requestId);
  }
}
