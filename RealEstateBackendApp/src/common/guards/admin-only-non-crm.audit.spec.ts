/**
 * FR-21 (T-49) — route chỉ ADMIN NGOÀI CRM phải đọc role từ DB (`@AdminOnly()` = `@Roles(ADMIN)` + `ActiveAdminGuard`),
 * không tin bản chụp role trong JWT (sống tới 15 phút). Route `@Roles(ADMIN, EDITOR)` giữ nguyên, không thêm guard.
 *
 * Quét metadata THẬT của controller (Reflect) + nguồn `.ts` (không còn `@Roles(UserRole.ADMIN)` đơn lẻ) + module có
 * import `CrmCommonModule` (nếu thiếu, Nest không dựng được `ActiveAdminGuard` khi khởi động).
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AgentCredentialsModule } from '../../modules/agent-credentials/agent-credentials.module';
import { AdminAgentTokensController } from '../../modules/agent-credentials/admin-agent-tokens.controller';
import { ExternalLogController } from '../../modules/external-log/controllers/external-log.controller';
import { ExternalLogModule } from '../../modules/external-log/external-log.module';
import { KnowledgeArticlesController } from '../../modules/knowledge-articles/knowledge-articles.controller';
import { KnowledgeArticlesModule } from '../../modules/knowledge-articles/knowledge-articles.module';
import { NewsFireCrawlManagerController } from '../../modules/news-fire-crawl-manager/news-fire-crawl-manager.controller';
import { NewsFireCrawlManagerModule } from '../../modules/news-fire-crawl-manager/news-fire-crawl-manager.module';
import { SettingsController } from '../../modules/settings/settings.controller';
import { SettingsModule } from '../../modules/settings/settings.module';
import { ActiveAdminGuard } from '../../modules/crm/common/access/active-admin.guard';
import { CrmCommonModule } from '../../modules/crm/common/crm-common.module';
import { AgentScope } from '../../modules/agent-credentials/agent-credential.constants';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { UserRole } from '../enums/user-role.enum';
import { isAgentRequestAllowed } from './agent-scope-policy';

// jsdom là ESM, Jest không parse được; không dùng tới trong test này (chỉ cần metadata).
jest.mock('jsdom', () => ({}));

type ControllerClass = { prototype: Record<string, object> };

/** Tên các handler HTTP (có metadata route) của một controller. */
const handlersOf = (controller: ControllerClass): string[] =>
  Object.getOwnPropertyNames(controller.prototype).filter(
    (name) =>
      name !== 'constructor' &&
      typeof controller.prototype[name] === 'function' &&
      Reflect.getMetadata(PATH_METADATA, controller.prototype[name]) !==
        undefined,
  );

/** Guard gắn trên handler hoặc class. */
const guardsOf = (controller: ControllerClass, handler: string): unknown[] => [
  ...(Reflect.getMetadata(GUARDS_METADATA, controller.prototype[handler]) ??
    []),
  ...(Reflect.getMetadata(GUARDS_METADATA, controller) ?? []),
];

const rolesOf = (controller: ControllerClass, handler: string): unknown =>
  Reflect.getMetadata(ROLES_KEY, controller.prototype[handler]) ??
  Reflect.getMetadata(ROLES_KEY, controller);

const importsOf = (module: unknown): unknown[] =>
  Reflect.getMetadata(MODULE_METADATA.IMPORTS, module as object) ?? [];

describe('FR-21 — route ADMIN-only ngoài CRM đọc role từ DB (@AdminOnly)', () => {
  describe.each([
    ['KnowledgeArticlesController', KnowledgeArticlesController],
    ['ExternalLogController', ExternalLogController],
    ['SettingsController', SettingsController],
    ['AdminAgentTokensController', AdminAgentTokensController],
  ])('%s: mọi handler là ADMIN-only', (_label, controller) => {
    const handlers = handlersOf(controller as unknown as ControllerClass);

    it('FR-21: có handler để kiểm (tránh test rỗng)', () => {
      expect(handlers.length).toBeGreaterThan(0);
    });

    it('FR-21: mọi handler có @Roles(ADMIN) + ActiveAdminGuard', () => {
      for (const handler of handlers) {
        const target = controller as unknown as ControllerClass;
        expect({ handler, roles: rolesOf(target, handler) }).toEqual({
          handler,
          roles: [UserRole.ADMIN],
        });
        expect({
          handler,
          hasGuard: guardsOf(target, handler).includes(ActiveAdminGuard),
        }).toEqual({ handler, hasGuard: true });
      }
    });
  });

  describe('NewsFireCrawlManagerController', () => {
    const target = NewsFireCrawlManagerController as unknown as ControllerClass;

    it.each(['getCronConfig', 'updateCronConfig'])(
      'FR-21: %s (cron) là ADMIN-only theo DB',
      (handler) => {
        expect(rolesOf(target, handler)).toEqual([UserRole.ADMIN]);
        expect(guardsOf(target, handler)).toContain(ActiveAdminGuard);
      },
    );

    it.each(['getPrompts', 'updatePrompts'])(
      'FR-21: %s (ADMIN, EDITOR) không đổi và KHÔNG thêm ActiveAdminGuard (EDITOR vẫn vào được)',
      (handler) => {
        expect(rolesOf(target, handler)).toEqual([
          UserRole.ADMIN,
          UserRole.EDITOR,
        ]);
        expect(guardsOf(target, handler)).not.toContain(ActiveAdminGuard);
      },
    );

    it('FR-21: các route còn lại (mặc định ADMIN/EDITOR) không bị thêm @Roles hay guard', () => {
      const special = [
        'getCronConfig',
        'updateCronConfig',
        'getPrompts',
        'updatePrompts',
      ];
      const others = handlersOf(target).filter(
        (handler) => !special.includes(handler),
      );
      expect(others.length).toBeGreaterThan(10);
      for (const handler of others) {
        expect({ handler, roles: rolesOf(target, handler) }).toEqual({
          handler,
          roles: undefined,
        });
        expect({
          handler,
          guards: guardsOf(target, handler).length,
        }).toEqual({ handler, guards: 0 });
      }
    });
  });

  it.each([
    ['KnowledgeArticlesModule', KnowledgeArticlesModule],
    ['ExternalLogModule', ExternalLogModule],
    ['SettingsModule', SettingsModule],
    ['NewsFireCrawlManagerModule', NewsFireCrawlManagerModule],
    ['AgentCredentialsModule', AgentCredentialsModule],
  ])(
    'FR-21: %s import CrmCommonModule (cung cấp CrmActorService cho ActiveAdminGuard)',
    (_label, module) => {
      expect(importsOf(module)).toContain(CrmCommonModule);
    },
  );

  it('FR-21: nguồn 4 controller không còn @Roles(UserRole.ADMIN) đơn lẻ (phải dùng @AdminOnly)', () => {
    const modulesRoot = path.resolve(__dirname, '..', '..', 'modules');
    const files = [
      'knowledge-articles/knowledge-articles.controller.ts',
      'external-log/controllers/external-log.controller.ts',
      'news-fire-crawl-manager/news-fire-crawl-manager.controller.ts',
      'settings/settings.controller.ts',
      'agent-credentials/admin-agent-tokens.controller.ts',
    ];
    for (const file of files) {
      const source = fs
        .readFileSync(path.join(modulesRoot, file), 'utf8')
        // Bỏ chú thích để JSDoc nhắc tên decorator không gây dương tính giả.
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect({
        file,
        hit: /@Roles\(\s*UserRole\.ADMIN\s*\)/.test(source),
      }).toEqual({
        file,
        hit: false,
      });
    }
  });
});

/**
 * Token AI mang role của CHỦ (có thể là Admin) nên chính sách agent phải tự chặn mọi route chỉ Admin. Quét MỌI
 * controller trong `modules/` (không chỉ danh sách cố định ở trên): route Admin-only nào mới thêm mà lọt vào bảng cho
 * phép của agent sẽ làm spec này đỏ.
 */
describe('Agent JWT bị từ chối ở mọi route Admin-only', () => {
  const ALL_SCOPES = Object.values(AgentScope);
  const OBJECT_ID = '65e1f0a1b2c3d4e5f6a7b8c9';
  const METHOD_NAMES = Object.fromEntries(
    Object.entries(RequestMethod).filter(
      ([, value]) => typeof value === 'number',
    ),
  ) as Record<string, number>;

  const controllerFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return controllerFiles(full);
      return entry.name.endsWith('.controller.ts') ? [full] : [];
    });

  const adminRoutes = (): Array<{ method: string; url: string }> => {
    const modulesRoot = path.resolve(__dirname, '..', '..', 'modules');
    const routes: Array<{ method: string; url: string }> = [];
    for (const file of controllerFiles(modulesRoot)) {
      const exported = require(file) as Record<string, unknown>;
      for (const value of Object.values(exported)) {
        if (typeof value !== 'function') continue;
        const controller = value as unknown as ControllerClass;
        const base = Reflect.getMetadata(PATH_METADATA, value) as
          | string
          | undefined;
        if (base === undefined) continue;
        for (const handler of handlersOf(controller)) {
          if (
            JSON.stringify(rolesOf(controller, handler)) !==
            JSON.stringify([UserRole.ADMIN])
          ) {
            continue;
          }
          const fn = controller.prototype[handler];
          const sub = Reflect.getMetadata(PATH_METADATA, fn) as string;
          const method = Object.keys(METHOD_NAMES).find(
            (name) =>
              METHOD_NAMES[name] === Reflect.getMetadata(METHOD_METADATA, fn),
          );
          const url = `/api/v1/${[base, sub].filter(Boolean).join('/')}`
            .replace(/:[A-Za-z]+/g, OBJECT_ID)
            .replace(/\/+/g, '/')
            .replace(/(.)\/$/, '$1');
          routes.push({ method: method ?? 'GET', url });
        }
      }
    }
    return routes;
  };

  it('có route Admin-only để kiểm (tránh test rỗng) và agent đủ scope vẫn bị từ chối tất cả', () => {
    const routes = adminRoutes();
    expect(routes.length).toBeGreaterThan(10);
    const allowed = routes.filter((route) =>
      isAgentRequestAllowed(ALL_SCOPES, route.method, route.url),
    );
    expect(allowed).toEqual([]);
  });

  it('gồm route quản lý token AI của người khác (AI không tự cấp token)', () => {
    const urls = adminRoutes().map((route) => `${route.method} ${route.url}`);
    expect(urls).toContain(`POST /api/v1/users/${OBJECT_ID}/agent-tokens`);
  });
});
