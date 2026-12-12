import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import {
  CreateFeedbackMessageDto,
  CreateFeedbackTicketDto,
  FeedbackTicketIdDto,
  FeedbackTicketQueryDto,
  ReopenFeedbackTicketDto,
} from './feedback.dto';
import { FeedbackService } from './feedback.service';

@ApiTags('feedback')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('feedback/tickets'))
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  create(
    @Body() body: CreateFeedbackTicketDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: RequestWithId,
  ) {
    return this.feedback.create(req.authUser!.id, body, key ?? '', req.requestId);
  }

  @Get()
  list(@Query() query: FeedbackTicketQueryDto, @Req() req: RequestWithId) {
    return this.feedback.list(req.authUser!.id, query);
  }

  @Get(':id')
  detail(@Param() path: FeedbackTicketIdDto, @Req() req: RequestWithId) {
    return this.feedback.detail(req.authUser!.id, path.id);
  }

  @Post(':id/messages')
  addMessage(
    @Param() path: FeedbackTicketIdDto,
    @Body() body: CreateFeedbackMessageDto,
    @Req() req: RequestWithId,
  ) {
    return this.feedback.addMessage(req.authUser!.id, path.id, body, req.requestId);
  }

  @Post(':id/cancel')
  cancel(@Param() path: FeedbackTicketIdDto, @Req() req: RequestWithId) {
    return this.feedback.cancel(req.authUser!.id, path.id, req.requestId);
  }

  @Post(':id/reopen')
  reopen(
    @Param() path: FeedbackTicketIdDto,
    @Body() body: ReopenFeedbackTicketDto,
    @Req() req: RequestWithId,
  ) {
    return this.feedback.reopen(req.authUser!.id, path.id, body, req.requestId);
  }
}
