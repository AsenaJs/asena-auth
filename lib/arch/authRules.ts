import { AUTH_PROVIDER_KEY, collectGuardMetadata } from '@asenajs/asena/auth';
import type { ArchComponent, ArchProject, ArchRoute, ArchRule } from '@asenajs/asena/arch';

const carriesGuardMark = (component: ArchComponent): boolean => {
  const collected = collectGuardMetadata(component.Class);

  return collected.classMark !== undefined || collected.methods.size > 0;
};

const routeName = (route: ArchRoute): string =>
  `${route.httpMethod} ${route.path} (${route.controller.name}.${route.handler})`;

/**
 * `@Protected`, `@Public` and `@Roles` marks sit only on `@Controller` classes.
 *
 * `AuthGuard` enforces the marks by rewriting a controller's route metadata; on any other component
 * (a service, a `@WebSocket` namespace, a frontend controller) they are ignored and the boot only logs
 * a warning, so the class looks guarded while nothing guards it. A WebSocket namespace authenticates
 * its upgrade with `AuthWebSocketMiddleware` in its `middlewares` instead.
 *
 * Requires `@asenajs/asena` >= 0.13.2.
 *
 * @example
 * ```typescript
 * import { loadArchProject } from '@asenajs/asena/arch';
 * import { guardMarksOnlyOnControllers } from '@asenajs/asena-auth/arch';
 *
 * const app = await loadArchProject();
 * guardMarksOnlyOnControllers(app).verify();
 * ```
 */
export const guardMarksOnlyOnControllers = (app: ArchProject): ArchRule =>
  app
    .rule(
      'auth guard marks are only placed on controllers',
      app.components().that('carries @Protected, @Public or @Roles', carriesGuardMark),
      (component) => {
        if (component.kind === 'controller') {
          return null;
        }

        return {
          message:
            `${component.name} is a ${component.kind} carrying @Protected/@Public/@Roles, which AuthGuard ignores: ` +
            'the marks guard @Controller routes only.',
          help:
            component.kind === 'websocket'
              ? `remove the marks and add AuthWebSocketMiddleware to the middlewares of ${component.name}`
              : `remove the marks from ${component.name} and mark the controller routes that reach it`,
        };
      },
    )
    .because('a guard mark outside a @Controller is ignored at runtime and leaves the component unguarded')
    .allowEmpty();

/**
 * Every protected route can be served by a registered auth provider: a provider named with
 * `@Protected({ provider })` is registered under that name, and a route that names none has at least
 * one provider to fall back to.
 *
 * Providers are the components registered under `AUTH_PROVIDER_KEY` (`@Auth`, `@BetterAuth`, `@TestAuth`
 * or `@Implements(AUTH_PROVIDER_KEY)`), matched by registered name. A provider declared in another
 * package must be passed to `loadArchProject` through `include`, or the rule cannot see it.
 * `AuthProviderRegistry` stops the boot on the same mistakes; this rule reports them without booting.
 * Which provider is primary is not checked: `primary` may come from an options thunk read at runtime.
 *
 * Requires `@asenajs/asena` >= 0.13.2.
 *
 * @example
 * ```typescript
 * import { loadArchProject } from '@asenajs/asena/arch';
 * import { protectedRoutesHaveProvider } from '@asenajs/asena-auth/arch';
 *
 * const app = await loadArchProject();
 * protectedRoutesHaveProvider(app).verify();
 * ```
 */
export const protectedRoutesHaveProvider = (app: ArchProject): ArchRule => {
  let providers: string[] | undefined;
  const registered = (): string[] => {
    providers ??= app
      .components()
      .implementing(AUTH_PROVIDER_KEY)
      .toArray()
      .map((component) => component.name);

    return providers;
  };

  return app
    .rule(
      'protected routes are served by a registered auth provider',
      app.routes().that('is protected', (route) => route.guard?.access === 'protected'),
      (route) => {
        const names = registered();
        const requested = route.guard?.provider;

        if (requested !== undefined) {
          return names.includes(requested)
            ? null
            : {
                message:
                  `${routeName(route)} asks for auth provider '${requested}', which is not registered. ` +
                  `Registered: ${names.join(', ') || 'none'}.`,
                help: `register a provider named '${requested}' or name one of the registered providers`,
              };
        }

        return names.length > 0
          ? null
          : {
              message: `${routeName(route)} is protected but no auth provider is registered.`,
              help: 'add an @Auth or @BetterAuth service',
            };
      },
    )
    .because('a protected route without a provider to serve it fails the boot in AuthProviderRegistry')
    .allowEmpty();
};

/**
 * Every route declares its access explicitly with `@Protected`, `@Roles` or `@Public`, on the route
 * or on its controller.
 *
 * Opt-in, not part of {@link authRules.recommended}: asena-auth has no protected-by-default mode, so an
 * unmarked route is public by design and a correct application may leave public routes unmarked.
 * Adopt this rule to make "public" a decision someone wrote down rather than a forgotten mark.
 *
 * Requires `@asenajs/asena` >= 0.13.2.
 *
 * @example
 * ```typescript
 * import { loadArchProject } from '@asenajs/asena/arch';
 * import { authRules, routesDeclareAccess } from '@asenajs/asena-auth/arch';
 *
 * const app = await loadArchProject();
 * app.verify([...authRules.recommended(app), routesDeclareAccess(app)]);
 * ```
 */
export const routesDeclareAccess = (app: ArchProject): ArchRule =>
  app
    .routes()
    .should()
    .declareAccess()
    .because('an unmarked route is public; mark it @Public() if that is intended, otherwise @Protected() or @Roles()')
    .allowEmpty();

/**
 * Architecture rules for applications using `@asenajs/asena-auth`.
 *
 * Requires `@asenajs/asena` >= 0.13.2.
 *
 * @example
 * ```typescript
 * import { loadArchProject, presets } from '@asenajs/asena/arch';
 * import { authRules } from '@asenajs/asena-auth/arch';
 *
 * const app = await loadArchProject();
 * app.verify([...presets.recommended(app), ...authRules.recommended(app)]);
 * ```
 */
export const authRules = {
  /**
   * Rules every application using asena-auth can adopt: {@link guardMarksOnlyOnControllers} and
   * {@link protectedRoutesHaveProvider}. {@link routesDeclareAccess} is opt-in and not included.
   *
   * @param app - Loaded architecture project
   * @returns The recommended auth rules
   */
  recommended(app: ArchProject): ArchRule[] {
    return [guardMarksOnlyOnControllers(app), protectedRoutesHaveProvider(app)];
  },
};
