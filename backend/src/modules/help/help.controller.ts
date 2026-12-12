import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';
import {
  CreateHelpArticleDto,
  GuideStatusDto,
  HelpArticleQueryDto,
  HelpIdDto,
  HelpManageQueryDto,
  UpdateHelpArticleDto,
  UpdateHelpCategoryDto,
} from './help.dto';
import { HelpService } from './help.service';

@ApiTags('help')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('help'))
export class HelpController {
  constructor(private readonly help: HelpService) {}

  @Get('categories') categories() {
    return this.help.categories();
  }
  @Get('articles') articles(@Query() query: HelpArticleQueryDto) {
    return this.help.articles(query);
  }
  @Get('articles/:id') article(@Param() path: HelpIdDto) {
    return this.help.article(path.id);
  }

  @Get('manage/categories') manageCategories(@Req() req: RequestWithId) {
    return this.help.manageCategories(req.authUser!.id);
  }
  @Patch('manage/categories/:id') updateCategory(
    @Param() path: HelpIdDto,
    @Body() body: UpdateHelpCategoryDto,
    @Req() req: RequestWithId,
  ) {
    return this.help.updateCategory(req.authUser!.id, path.id, body, req.requestId);
  }
  @Get('manage/articles') manageArticles(
    @Query() query: HelpManageQueryDto,
    @Req() req: RequestWithId,
  ) {
    return this.help.manageArticles(req.authUser!.id, query);
  }
  @Get('manage/articles/:id') manageArticle(@Param() path: HelpIdDto, @Req() req: RequestWithId) {
    return this.help.manageArticle(req.authUser!.id, path.id);
  }
  @Post('manage/articles') createArticle(
    @Body() body: CreateHelpArticleDto,
    @Req() req: RequestWithId,
  ) {
    return this.help.createArticle(req.authUser!.id, body, req.requestId);
  }
  @Patch('manage/articles/:id') updateArticle(
    @Param() path: HelpIdDto,
    @Body() body: UpdateHelpArticleDto,
    @Req() req: RequestWithId,
  ) {
    return this.help.updateArticle(req.authUser!.id, path.id, body, req.requestId);
  }
  @Post('manage/articles/:id/drafts/:draftId/update') updateArticleDraft(
    @Param('id') id: string, @Param('draftId') draftId: string,
    @Body() body: UpdateHelpArticleDto, @Req() req: RequestWithId,
  ) {
    return this.help.updateArticleDraft(req.authUser!.id, id, draftId, body);
  }
  @Post('manage/articles/:id/drafts/:draftId/retry') retryArticleDraft(
    @Param('id') id: string, @Param('draftId') draftId: string, @Req() req: RequestWithId,
  ) {
    return this.help.retryArticleDraft(req.authUser!.id, id, draftId, req.requestId);
  }
}

@ApiTags('onboarding-guide')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('me/onboarding-guide'))
export class OnboardingGuideController {
  constructor(private readonly help: HelpService) {}
  @Get() get(@Req() req: RequestWithId) {
    return this.help.guide(req.authUser!.id);
  }
  @Put() put(@Body() body: GuideStatusDto, @Req() req: RequestWithId) {
    return this.help.putGuide(req.authUser!.id, body);
  }
}
