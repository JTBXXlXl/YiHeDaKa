import { MePlatformRolesController } from '../src/modules/platform/platform.controller';
import type { PlatformRoleService } from '../src/modules/platform/platform-role.service';
import type { RequestWithId } from '../src/common/http/request-id.middleware';

describe('MePlatformRolesController capabilities (V-01 / B8-25)', () => {
  function req(userId: string): RequestWithId {
    return { authUser: { id: userId, status: 'ACTIVE' } } as RequestWithId;
  }

  it('omits retired feedbackStaff and enables SUPER ops capabilities', async () => {
    const roles = {
      listRoles: jest.fn().mockResolvedValue(['PLATFORM_SUPER']),
    } as unknown as PlatformRoleService;
    const controller = new MePlatformRolesController(roles);
    const body = await controller.list(req('super-1'));
    expect(body.roles).toEqual(['PLATFORM_SUPER']);
    expect(body.capabilities).toEqual({
      moderation: true,
      helpWrite: true,
      exportPlatform: true,
      roleAdmin: true,
      platformOpsEntry: true,
    });
    expect(body.capabilities).not.toHaveProperty('feedbackStaff');
  });

  it('enables platformOpsEntry for SUPPORT without advertising feedbackStaff', async () => {
    const roles = {
      listRoles: jest.fn().mockResolvedValue(['PLATFORM_SUPPORT']),
    } as unknown as PlatformRoleService;
    const controller = new MePlatformRolesController(roles);
    const body = await controller.list(req('support-1'));
    expect(body.capabilities).toEqual({
      moderation: false,
      helpWrite: false,
      exportPlatform: false,
      roleAdmin: false,
      platformOpsEntry: true,
    });
    expect(body.capabilities).not.toHaveProperty('feedbackStaff');
  });

  it('returns empty capabilities for users without platform roles', async () => {
    const roles = {
      listRoles: jest.fn().mockResolvedValue([]),
    } as unknown as PlatformRoleService;
    const controller = new MePlatformRolesController(roles);
    const body = await controller.list(req('user-1'));
    expect(body.capabilities).toEqual({
      moderation: false,
      helpWrite: false,
      exportPlatform: false,
      roleAdmin: false,
      platformOpsEntry: false,
    });
  });
});
