import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { staffApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import {
  StaffAssignDto,
  StaffCloseDto,
  StaffFeedbackQueryDto,
  StaffFeedbackTicketIdDto,
  StaffNoteDto,
  StaffPriorityDto,
  StaffReplyDto,
  StaffReopenDto,
  StaffResolveDto,
} from './staff-feedback.dto';
import { StaffFeedbackService } from './staff-feedback.service';

@ApiTags('staff-feedback')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(staffApiPath('feedback/tickets'))
export class StaffFeedbackController {
  constructor(private readonly staff: StaffFeedbackService) {}

  @Get() list(@Query() query: StaffFeedbackQueryDto, @Req() req: RequestWithId) {
    return this.staff.list(req.authUser!.id, query);
  }
  @Get(':id') detail(@Param() path: StaffFeedbackTicketIdDto, @Req() req: RequestWithId) {
    return this.staff.detail(req.authUser!.id, path.id, req.requestId);
  }
  @Post(':id/claim') claim(@Param() path: StaffFeedbackTicketIdDto, @Req() req: RequestWithId) {
    return this.staff.claim(req.authUser!.id, path.id, req.requestId);
  }
  @Post(':id/assign') assign(
    @Param() path: StaffFeedbackTicketIdDto,
    @Body() body: StaffAssignDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.assign(req.authUser!.id, path.id, body, req.requestId);
  }
  @Post(':id/priority') priority(
    @Param() path: StaffFeedbackTicketIdDto,
    @Body() body: StaffPriorityDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.setPriority(req.authUser!.id, path.id, body, req.requestId);
  }
  @Post(':id/reply') reply(
    @Param() path: StaffFeedbackTicketIdDto,
    @Body() body: StaffReplyDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.reply(req.authUser!.id, path.id, body, req.requestId);
  }
  @Post(':id/notes') note(
    @Param() path: StaffFeedbackTicketIdDto,
    @Body() body: StaffNoteDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.note(req.authUser!.id, path.id, body, req.requestId);
  }
  @Post(':id/wait-user') waitUser(
    @Param() path: StaffFeedbackTicketIdDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.waitUser(req.authUser!.id, path.id, req.requestId);
  }
  @Post(':id/resolve') resolve(
    @Param() path: StaffFeedbackTicketIdDto,
    @Body() body: StaffResolveDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.resolve(req.authUser!.id, path.id, body, req.requestId);
  }
  @Post(':id/close') close(
    @Param() path: StaffFeedbackTicketIdDto,
    @Body() body: StaffCloseDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.close(req.authUser!.id, path.id, body, req.requestId);
  }
  @Post(':id/reopen') reopen(
    @Param() path: StaffFeedbackTicketIdDto,
    @Body() body: StaffReopenDto,
    @Req() req: RequestWithId,
  ) {
    return this.staff.reopen(req.authUser!.id, path.id, body, req.requestId);
  }
}
