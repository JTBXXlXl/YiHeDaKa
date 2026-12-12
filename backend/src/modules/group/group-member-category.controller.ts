import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { miniProgramApiPath } from '../../common/http/api-paths';
import type { RequestWithId } from '../../common/http/request-id.middleware';
import { AccessGuard } from '../auth/access.guard';

import { GroupMemberCategoryService } from './group-member-category.service';

class GroupPath {
  @IsUUID() id!: string;
}
class CategoryPath extends GroupPath {
  @IsUUID() categoryId!: string;
}
class CategoryMemberPath extends CategoryPath {
  @IsUUID() userId!: string;
}
class CreateCategoryDto {
  @ApiProperty({ minLength: 1, maxLength: 40 })
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name!: string;
}
class CategoryDraftPath extends GroupPath {
  @IsUUID() draftId!: string;
}

@ApiTags('group-member-categories')
@ApiBearerAuth()
@UseGuards(AccessGuard)
@Controller(miniProgramApiPath('groups'))
export class GroupMemberCategoryController {
  constructor(private readonly categories: GroupMemberCategoryService) {}

  @Get(':id/member-categories')
  @ApiOperation({ summary: '查询圈内成员分组' })
  list(@Param() path: GroupPath, @Req() req: RequestWithId) {
    return this.categories.list(req.authUser!.id, path.id);
  }

  @Post(':id/member-categories')
  @ApiOperation({ summary: 'OWNER/ADMIN 创建成员分组' })
  create(@Param() path: GroupPath, @Body() body: CreateCategoryDto, @Req() req: RequestWithId) {
    return this.categories.create(req.authUser!.id, path.id, body.name, req.requestId);
  }

  @Post(':id/member-categories/drafts/:draftId/update')
  @HttpCode(200)
  updateDraft(
    @Param() path: CategoryDraftPath,
    @Body() body: CreateCategoryDto,
    @Req() req: RequestWithId,
  ) {
    return this.categories.updateCreateDraft(req.authUser!.id, path.id, path.draftId, body.name);
  }

  @Post(':id/member-categories/drafts/:draftId/retry')
  @HttpCode(200)
  retryDraft(@Param() path: CategoryDraftPath, @Req() req: RequestWithId) {
    return this.categories.retryCreateDraft(req.authUser!.id, path.id, path.draftId, req.requestId);
  }

  @Post(':id/member-categories/:categoryId/members/:userId')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 将有效成员加入分组' })
  assign(@Param() path: CategoryMemberPath, @Req() req: RequestWithId) {
    return this.categories.assign(
      req.authUser!.id,
      path.id,
      path.categoryId,
      path.userId,
      req.requestId,
      true,
    );
  }

  @Delete(':id/member-categories/:categoryId/members/:userId')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 将成员移出分组' })
  unassign(@Param() path: CategoryMemberPath, @Req() req: RequestWithId) {
    return this.categories.assign(
      req.authUser!.id,
      path.id,
      path.categoryId,
      path.userId,
      req.requestId,
      false,
    );
  }

  @Delete(':id/member-categories/:categoryId')
  @HttpCode(200)
  @ApiOperation({ summary: 'OWNER/ADMIN 删除成员分组' })
  remove(@Param() path: CategoryPath, @Req() req: RequestWithId) {
    return this.categories.remove(req.authUser!.id, path.id, path.categoryId, req.requestId);
  }
}
