import { ContentSafetyDraftService } from '../src/modules/content-safety/content-safety-draft.service';
import { GroupController } from '../src/modules/group/group.controller';
import { GroupLeaderboardService } from '../src/modules/group/group-leaderboard.service';
import { GroupService } from '../src/modules/group/group.service';
import { RequestWithId } from '../src/common/http/request-id.middleware';

describe('M8 group edit draft routes', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const groupId = '22222222-2222-4222-8222-222222222222';
  const draftId = '33333333-3333-4333-8333-333333333333';
  const request = { authUser: { id: userId }, requestId: 'req_retry' } as RequestWithId;
  const path = { id: groupId, draftId };

  it('retries only an owned draft targeting the selected group', async () => {
    const update = jest.fn().mockResolvedValue({ id: groupId });
    const detail = jest.fn().mockResolvedValue({
      kind: 'GROUP_EDIT',
      targetId: groupId,
      snapshot: { name: '新名称' },
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const controller = new GroupController(
      { update } as unknown as GroupService,
      {} as GroupLeaderboardService,
      { detail } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft(path, request)).resolves.toEqual({ id: groupId });
    expect(detail).toHaveBeenCalledWith(userId, draftId);
    expect(update).toHaveBeenCalledWith(
      userId,
      groupId,
      { name: '新名称' },
      'req_retry',
      expect.objectContaining({ id: draftId }),
    );
  });

  it.each([
    { targetId: '44444444-4444-4444-8444-444444444444', snapshot: { name: '新名称' } },
    { targetId: groupId, snapshot: { name: null } },
    { targetId: groupId, snapshot: { name: '新名称', extra: 'unreviewed' } },
  ])('hides a mismatched or invalid draft snapshot', async ({ targetId, snapshot }) => {
    const update = jest.fn();
    const controller = new GroupController(
      { update } as unknown as GroupService,
      {} as GroupLeaderboardService,
      {
        detail: jest.fn().mockResolvedValue({ kind: 'GROUP_EDIT', targetId, snapshot }),
      } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryDraft(path, request)).rejects.toMatchObject({ status: 404 });
    expect(update).not.toHaveBeenCalled();
  });

  it('retries an owned group creation draft with a stable creation key', async () => {
    const create = jest.fn().mockResolvedValue({ id: groupId });
    const detail = jest.fn().mockResolvedValue({
      kind: 'GROUP_EDIT',
      targetId: null,
      snapshot: {
        name: '新圈子',
        description: null,
        tags: [],
        visibility: 'PRIVATE',
        joinPolicy: 'APPROVAL',
        showMemberList: false,
        coverFileId: null,
      },
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const controller = new GroupController(
      { create } as unknown as GroupService,
      {} as GroupLeaderboardService,
      { detail } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryCreateDraft({ draftId }, request)).resolves.toEqual({
      id: groupId,
    });
    expect(create).toHaveBeenCalledWith(
      userId,
      expect.objectContaining({ name: '新圈子' }),
      'req_retry',
      `draft_${draftId}`,
      expect.objectContaining({ id: draftId }),
    );
  });

  it('edits only the owned creation draft and returns its refreshed detail', async () => {
    const body = { name: '修改后的圈子' };
    const replaceGroupCreate = jest.fn().mockResolvedValue(undefined);
    const detail = jest.fn().mockResolvedValue({ id: draftId, snapshot: body });
    const controller = new GroupController(
      {} as GroupService,
      {} as GroupLeaderboardService,
      { replaceGroupCreate, detail } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.editCreateDraft({ draftId }, body, request)).resolves.toEqual({
      id: draftId,
      snapshot: body,
    });
    expect(replaceGroupCreate).toHaveBeenCalledWith(userId, draftId, body);
    expect(detail).toHaveBeenCalledWith(userId, draftId);
  });

  it('hides a creation draft with another target or invalid fields', async () => {
    const create = jest.fn();
    const detail = jest
      .fn()
      .mockResolvedValue({ kind: 'GROUP_EDIT', targetId: groupId, snapshot: { name: '新圈子' } });
    const controller = new GroupController(
      { create } as unknown as GroupService,
      {} as GroupLeaderboardService,
      { detail } as unknown as ContentSafetyDraftService,
    );
    await expect(controller.retryCreateDraft({ draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    detail.mockResolvedValue({
      kind: 'GROUP_EDIT',
      targetId: null,
      snapshot: { name: '新圈子', unexpected: 'unsafe' },
    });
    await expect(controller.retryCreateDraft({ draftId }, request)).rejects.toMatchObject({
      status: 404,
    });
    expect(create).not.toHaveBeenCalled();
  });
});
