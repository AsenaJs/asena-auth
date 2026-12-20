import { describe, expect, test } from 'bun:test';
import { AUTH_PROVIDER_KEY, Protected, Public, Roles } from '@asenajs/asena/auth';
import type { AsenaAuthProvider, AuthSession } from '@asenajs/asena/auth';
import { loadArchProject } from '@asenajs/asena/arch';
import type { ArchProject, ArchRule } from '@asenajs/asena/arch';
import { Controller, Service, WebSocket } from '@asenajs/asena/decorators';
import { Delete, Get } from '@asenajs/asena/decorators/http';
import { Implements } from '@asenajs/asena/decorators/ioc';
import { AsenaWebSocketService } from '@asenajs/asena/web-socket';
import { authRules, guardMarksOnlyOnControllers, protectedRoutesHaveProvider, routesDeclareAccess } from '../../arch';
import { AsenaAuthService, Auth } from '../../index';

@Auth({})
class AppAuth extends AsenaAuthService {}

@Auth({ name: 'Partner' })
class PartnerAuth extends AsenaAuthService {}

@Service('ApiKeyAuth')
@Implements(AUTH_PROVIDER_KEY)
class ApiKeyAuth implements AsenaAuthProvider {
  async getSession(_request: Request): Promise<AuthSession | null> {
    return null;
  }

  getRoles(_session: AuthSession): string[] {
    return [];
  }
}

@Protected()
@Controller('/projects')
class ProjectController {
  @Get('/')
  list() {}

  @Roles('admin')
  @Delete('/:id')
  remove() {}

  @Public()
  @Get('/featured')
  featured() {}
}

@Protected({ provider: 'Partner' })
@Controller('/partner')
class PartnerController {
  @Get('/orders')
  orders() {}

  @Roles('admin')
  @Delete('/orders/:id')
  cancel() {}
}

@Protected({ provider: 'ApiKeyAuth' })
@Controller('/machine')
class MachineController {
  @Get('/status')
  status() {}
}

@Public()
@Controller('/auth')
class LoginController {
  @Get('/login')
  login() {}
}

@Controller('/mixed')
class MixedController {
  @Public()
  @Get('/open')
  open() {}

  @Protected()
  @Get('/secret')
  secret() {}

  @Get('/loose')
  loose() {}
}

@Controller('/health')
class HealthController {
  @Get('/')
  check() {}
}

@Service('ReportService')
class ReportService {
  build() {}
}

@WebSocket({ path: '/chat', name: 'ChatSocket' })
class ChatSocket extends AsenaWebSocketService<object> {}

@Protected()
@WebSocket({ path: '/guarded-chat', name: 'GuardedChatSocket' })
class GuardedChatSocket extends AsenaWebSocketService<object> {}

@Service('AuditService')
class AuditService {
  @Roles('auditor')
  export() {}
}

const load = (...components: (new (...args: any[]) => any)[]): Promise<ArchProject> => loadArchProject({ components });

const violationsOf = (rule: ArchRule) => rule.check().map(({ subject, message, help }) => ({ subject, message, help }));

describe('guardMarksOnlyOnControllers', () => {
  test('a guard mark on a @WebSocket namespace is reported, because AuthGuard ignores it and the upgrade stays open', async () => {
    const app = await load(GuardedChatSocket, ProjectController);

    expect(violationsOf(guardMarksOnlyOnControllers(app))).toEqual([
      {
        subject: 'GuardedChatSocket',
        message:
          'GuardedChatSocket is a websocket carrying @Protected/@Public/@Roles, which AuthGuard ignores: ' +
          'the marks guard @Controller routes only.',
        help: 'remove the marks and add AuthWebSocketMiddleware to the middlewares of GuardedChatSocket',
      },
    ]);
  });

  test('a method mark on a service is reported, because nothing enforces it outside a controller route', async () => {
    const app = await load(AuditService, ProjectController);

    expect(violationsOf(guardMarksOnlyOnControllers(app))).toEqual([
      {
        subject: 'AuditService',
        message:
          'AuditService is a service carrying @Protected/@Public/@Roles, which AuthGuard ignores: ' +
          'the marks guard @Controller routes only.',
        help: 'remove the marks from AuditService and mark the controller routes that reach it',
      },
    ]);
  });

  test('marks on controllers, at class and method level, pass', async () => {
    const app = await load(ProjectController, PartnerController, LoginController, ChatSocket, ReportService);

    expect(guardMarksOnlyOnControllers(app).check()).toEqual([]);
  });

  test('an app without any guard mark passes', async () => {
    const app = await load(HealthController, ReportService, ChatSocket);

    expect(() => guardMarksOnlyOnControllers(app).verify()).not.toThrow();
  });
});

describe('protectedRoutesHaveProvider', () => {
  test('a route naming an unregistered provider is reported, because AuthProviderRegistry fails the boot on it', async () => {
    const app = await load(AppAuth, PartnerController);

    expect(violationsOf(protectedRoutesHaveProvider(app))).toEqual([
      {
        subject: 'DELETE /partner/orders/:id (PartnerController.cancel)',
        message:
          "DELETE /partner/orders/:id (PartnerController.cancel) asks for auth provider 'Partner', which is not registered. " +
          'Registered: AppAuth.',
        help: "register a provider named 'Partner' or name one of the registered providers",
      },
      {
        subject: 'GET /partner/orders (PartnerController.orders)',
        message:
          "GET /partner/orders (PartnerController.orders) asks for auth provider 'Partner', which is not registered. " +
          'Registered: AppAuth.',
        help: "register a provider named 'Partner' or name one of the registered providers",
      },
    ]);
  });

  test('the class provider flows down to a @Roles method mark, so that route is checked against it too', async () => {
    const app = await load(AppAuth, PartnerController);

    expect(
      protectedRoutesHaveProvider(app)
        .check()
        .map((violation) => violation.subject),
    ).toContain('DELETE /partner/orders/:id (PartnerController.cancel)');
  });

  test('a protected route with no provider registered at all is reported', async () => {
    const app = await load(ProjectController);

    expect(violationsOf(protectedRoutesHaveProvider(app))).toEqual([
      {
        subject: 'DELETE /projects/:id (ProjectController.remove)',
        message: 'DELETE /projects/:id (ProjectController.remove) is protected but no auth provider is registered.',
        help: 'add an @Auth or @BetterAuth service',
      },
      {
        subject: 'GET /projects/ (ProjectController.list)',
        message: 'GET /projects/ (ProjectController.list) is protected but no auth provider is registered.',
        help: 'add an @Auth or @BetterAuth service',
      },
    ]);
  });

  test('a @Public route is not checked, because the registry only validates protected routes', async () => {
    const app = await load(ProjectController);

    expect(
      protectedRoutesHaveProvider(app)
        .check()
        .map((violation) => violation.subject),
    ).not.toContain('GET /projects/featured (ProjectController.featured)');
  });

  test('routes served by @Auth, a named @Auth and a third-party @Implements provider pass', async () => {
    const app = await load(AppAuth, PartnerAuth, ApiKeyAuth, ProjectController, PartnerController, MachineController);

    expect(protectedRoutesHaveProvider(app).check()).toEqual([]);
  });

  test('an app without protected routes passes, even without any provider', async () => {
    const app = await load(HealthController, LoginController, ReportService);

    expect(() => protectedRoutesHaveProvider(app).verify()).not.toThrow();
  });
});

describe('routesDeclareAccess (opt-in)', () => {
  test('an unmarked route is reported, because it is public without anyone having decided so', async () => {
    const app = await load(HealthController, ProjectController);

    expect(violationsOf(routesDeclareAccess(app))).toEqual([
      {
        subject: 'GET /health/ (HealthController.check)',
        message: 'GET /health/ (HealthController.check) declares neither @Protected nor @Public',
        help: undefined,
      },
    ]);
  });

  test('routes marked on the class or the method pass', async () => {
    const app = await load(ProjectController, PartnerController, LoginController);

    expect(routesDeclareAccess(app).check()).toEqual([]);
  });

  test('method marks count without a class mark, so only the unmarked route of the controller is reported', async () => {
    const app = await load(MixedController);

    expect(violationsOf(routesDeclareAccess(app))).toEqual([
      {
        subject: 'GET /mixed/loose (MixedController.loose)',
        message: 'GET /mixed/loose (MixedController.loose) declares neither @Protected nor @Public',
        help: undefined,
      },
    ]);
  });

  test('an app without routes passes', async () => {
    const app = await load(ReportService, ChatSocket);

    expect(() => routesDeclareAccess(app).verify()).not.toThrow();
  });
});

describe('authRules.recommended', () => {
  test('a well-formed app passes every recommended rule', async () => {
    const app = await load(
      AppAuth,
      PartnerAuth,
      ApiKeyAuth,
      ProjectController,
      PartnerController,
      MachineController,
      LoginController,
      ChatSocket,
      ReportService,
    );

    expect(authRules.recommended(app).flatMap((rule) => rule.check())).toEqual([]);
    expect(() => app.verify(authRules.recommended(app))).not.toThrow();
  });

  test('it carries both rules, so an app breaking each of them gets a violation from each', async () => {
    const app = await load(AppAuth, PartnerController, GuardedChatSocket);
    const violations = authRules.recommended(app).flatMap((rule) => rule.check());

    expect(violations.map(({ rule, subject }) => ({ rule, subject }))).toEqual([
      {
        rule: expect.stringContaining('auth guard marks are only placed on controllers'),
        subject: 'GuardedChatSocket',
      },
      {
        rule: expect.stringContaining('protected routes are served by a registered auth provider'),
        subject: 'DELETE /partner/orders/:id (PartnerController.cancel)',
      },
      {
        rule: expect.stringContaining('protected routes are served by a registered auth provider'),
        subject: 'GET /partner/orders (PartnerController.orders)',
      },
    ]);
    expect(() => app.verify(authRules.recommended(app))).toThrow();
  });

  test('an unmarked route does not fail it, because asena-auth leaves unmarked routes public by design', async () => {
    const app = await load(AppAuth, HealthController);

    expect(authRules.recommended(app).flatMap((rule) => rule.check())).toEqual([]);
  });

  test('an app that does not use asena-auth passes', async () => {
    const app = await load(HealthController, ReportService, ChatSocket);

    expect(() => app.verify(authRules.recommended(app))).not.toThrow();
  });
});
