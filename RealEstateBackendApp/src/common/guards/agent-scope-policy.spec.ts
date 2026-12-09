import { AgentScope } from '../../modules/agent-credentials/agent-credential.constants';
import { AGENT_READ_ROUTES, isAgentRequestAllowed } from './agent-scope-policy';

const ID = '65e1f0a1b2c3d4e5f6a7b8c9';
const CARE_LOGS = `/api/v1/crm/customers/${ID}/care-logs`;
const READ = [AgentScope.READ];
const WRITE = [AgentScope.WRITE_CARE_LOG];
const BOTH = [AgentScope.READ, AgentScope.WRITE_CARE_LOG];
const PROPOSE = [AgentScope.PROPOSE];
const REMINDERS = '/api/v1/crm/reminders';

describe('isAgentRequestAllowed (bảng scope của Agent credential)', () => {
  describe('GET chỉ cần READ', () => {
    it.each([
      [READ, true],
      [BOTH, true],
      [WRITE, false],
      [[AgentScope.PROPOSE], false],
      [[], false],
      [undefined, false],
    ])('scopes %j -> %s', (scopes, isAllowed) => {
      expect(
        isAgentRequestAllowed(scopes, 'GET', '/api/v1/crm/customers?limit=5'),
      ).toBe(isAllowed);
    });

    it('method viết thường vẫn được hiểu là GET (không phải đường vòng)', () => {
      expect(isAgentRequestAllowed(READ, 'get', '/api/v1/crm/tags')).toBe(true);
      expect(isAgentRequestAllowed(WRITE, 'get', '/api/v1/crm/tags')).toBe(
        false,
      );
    });
  });

  describe('POST care-logs chỉ cho WRITE_CARE_LOG', () => {
    it.each([
      [WRITE, true],
      [BOTH, true],
      [READ, false],
      [[AgentScope.PROPOSE], false],
      [[], false],
      [undefined, false],
    ])('scopes %j -> %s', (scopes, isAllowed) => {
      expect(isAgentRequestAllowed(scopes, 'POST', CARE_LOGS)).toBe(isAllowed);
    });

    it('query string không làm đổi route (khớp) và không giúp route khác lọt qua', () => {
      expect(isAgentRequestAllowed(WRITE, 'POST', `${CARE_LOGS}?x=1`)).toBe(
        true,
      );
      expect(
        isAgentRequestAllowed(
          WRITE,
          'POST',
          `/api/v1/crm/customers/${ID}/phone-views?/care-logs`,
        ),
      ).toBe(false);
      expect(
        isAgentRequestAllowed(
          WRITE,
          'POST',
          `/api/v1/crm/customers/${ID}/phone-views#/care-logs`,
        ),
      ).toBe(false);
    });

    it('method viết thường vẫn khớp như POST', () => {
      expect(isAgentRequestAllowed(WRITE, 'post', CARE_LOGS)).toBe(true);
    });
  });

  describe('POST reminders chỉ cho PROPOSE', () => {
    it.each([
      [PROPOSE, true],
      [[AgentScope.READ, AgentScope.PROPOSE], true],
      [[AgentScope.WRITE_CARE_LOG, AgentScope.PROPOSE], true],
      [READ, false],
      [WRITE, false],
      [BOTH, false],
      [[], false],
      [undefined, false],
    ])('scopes %j -> %s', (scopes, isAllowed) => {
      expect(isAgentRequestAllowed(scopes, 'POST', REMINDERS)).toBe(isAllowed);
    });

    it('token READ + WRITE_CARE_LOG không tạo được nhắc việc', () => {
      expect(isAgentRequestAllowed(BOTH, 'POST', REMINDERS)).toBe(false);
    });

    it('token chỉ có PROPOSE không ghi được nhật ký và không đọc (GET) được', () => {
      expect(isAgentRequestAllowed(PROPOSE, 'POST', CARE_LOGS)).toBe(false);
      expect(
        isAgentRequestAllowed(PROPOSE, 'GET', '/api/v1/crm/customers'),
      ).toBe(false);
      expect(isAgentRequestAllowed(PROPOSE, 'GET', REMINDERS)).toBe(false);
    });

    it('PROPOSE + READ mới đọc được', () => {
      expect(
        isAgentRequestAllowed(
          [AgentScope.READ, AgentScope.PROPOSE],
          'GET',
          '/api/v1/crm/customers',
        ),
      ).toBe(true);
    });

    it('POST workflow/steps chỉ cho PROPOSE (W7)', () => {
      const steps = `/api/v1/crm/customers/${ID}/workflow/steps`;
      expect(isAgentRequestAllowed(PROPOSE, 'POST', steps)).toBe(true);
      for (const scopes of [READ, WRITE, BOTH, [], undefined]) {
        expect(isAgentRequestAllowed(scopes, 'POST', steps)).toBe(false);
      }
      // Các route workflow khác (bật/tắt theo dõi, đổi bản) vẫn đóng với agent.
      for (const [method, url] of [
        ['PUT', `/api/v1/crm/customers/${ID}/agent-care`],
        ['POST', `/api/v1/crm/customers/${ID}/agent-care/switch-version`],
        ['POST', `/api/v1/crm/customers/${ID}/workflow/steps/`],
        ['PUT', steps],
      ]) {
        expect(isAgentRequestAllowed(PROPOSE, method, url)).toBe(false);
      }
    });

    it('PROPOSE không mở thêm route ghi nào khác', () => {
      for (const [method, url] of [
        ['POST', '/api/v1/crm/customers'],
        ['POST', `/api/v1/crm/customers/${ID}/phone-views`],
        ['PATCH', `${REMINDERS}/${ID}`],
        ['DELETE', `${REMINDERS}/${ID}`],
        ['PUT', REMINDERS],
        ['POST', `${REMINDERS}/${ID}`],
        ['POST', `${REMINDERS}/`],
        ['POST', `/api/v1/crm/Reminders`],
        ['POST', `/api/v1/crm//reminders`],
        ['POST', '/crm/reminders'],
        ['POST', '/api/v1/auth/logout'],
      ]) {
        expect(isAgentRequestAllowed(PROPOSE, method, url)).toBe(false);
      }
    });

    it('query string không đổi route và không giúp route khác lọt qua', () => {
      expect(isAgentRequestAllowed(PROPOSE, 'POST', `${REMINDERS}?x=1`)).toBe(
        true,
      );
      expect(
        isAgentRequestAllowed(
          PROPOSE,
          'POST',
          `/api/v1/crm/customers?/reminders`,
        ),
      ).toBe(false);
    });
  });

  describe('POST workflow/appointments chỉ cho WRITE_APPOINTMENT (W7b)', () => {
    const APPOINTMENTS = `/api/v1/crm/customers/${ID}/workflow/appointments`;
    const WRITE_APPOINTMENT = [AgentScope.WRITE_APPOINTMENT];

    it('chỉ token có đúng scope mới gọi được; mọi scope khác (kể cả PROPOSE, WRITE_CARE_LOG) bị từ chối', () => {
      expect(
        isAgentRequestAllowed(WRITE_APPOINTMENT, 'POST', APPOINTMENTS),
      ).toBe(true);
      expect(
        isAgentRequestAllowed(
          [AgentScope.READ, AgentScope.WRITE_APPOINTMENT],
          'POST',
          APPOINTMENTS,
        ),
      ).toBe(true);
      for (const scopes of [READ, WRITE, PROPOSE, BOTH, [], undefined]) {
        expect(isAgentRequestAllowed(scopes, 'POST', APPOINTMENTS)).toBe(false);
      }
    });

    it('scope này không mở route nào khác: không đọc, không ghi bước, không tạo lịch hẹn thô', () => {
      for (const [method, url] of [
        ['GET', APPOINTMENTS],
        ['PUT', APPOINTMENTS],
        ['POST', `${APPOINTMENTS}/`],
        ['POST', '/api/v1/crm/appointments'],
        ['PATCH', `/api/v1/crm/appointments/${ID}`],
        ['POST', `/api/v1/crm/customers/${ID}/workflow/steps`],
        ['POST', CARE_LOGS],
        ['POST', REMINDERS],
        ['GET', '/api/v1/crm/customers'],
      ]) {
        expect(isAgentRequestAllowed(WRITE_APPOINTMENT, method, url)).toBe(
          false,
        );
      }
    });
  });

  describe('mọi thứ ngoài bảng bị từ chối, kể cả khi có đủ scope', () => {
    it.each([
      ['dấu / ở cuối', 'POST', `${CARE_LOGS}/`],
      [
        'hai dấu // giữa đường dẫn',
        'POST',
        `/api/v1/crm//customers/${ID}/care-logs`,
      ],
      ['hai dấu // đầu đường dẫn', 'POST', `/${CARE_LOGS}`],
      ['viết hoa đường dẫn', 'POST', `/api/v1/CRM/customers/${ID}/care-logs`],
      ['viết hoa tiền tố', 'POST', `/API/V1/crm/customers/${ID}/care-logs`],
      [
        'viết hoa segment cuối',
        'POST',
        `/api/v1/crm/customers/${ID}/Care-Logs`,
      ],
      [
        '.. thoát khỏi route',
        'POST',
        `/api/v1/crm/customers/${ID}/../${ID}/care-logs`,
      ],
      ['.. thay cho id', 'POST', '/api/v1/crm/customers/../care-logs'],
      ['id không phải ObjectId', 'POST', '/api/v1/crm/customers/abc/care-logs'],
      ['id dài hơn 24 ký tự', 'POST', `/api/v1/crm/customers/${ID}0/care-logs`],
      [
        'id mã hóa phần trăm',
        'POST',
        `/api/v1/crm/customers/%36${ID.slice(1)}/care-logs`,
      ],
      ['thiếu tiền tố /api/v1', 'POST', `/crm/customers/${ID}/care-logs`],
      ['tiền tố khác', 'POST', `/api/v2/crm/customers/${ID}/care-logs`],
      ['URL tuyệt đối', 'POST', `http://localhost${CARE_LOGS}`],
      [
        'sub-route khác của khách (phone-views)',
        'POST',
        `/api/v1/crm/customers/${ID}/phone-views`,
      ],
      [
        'sub-route khác của khách (persona)',
        'POST',
        `/api/v1/crm/customers/${ID}/persona`,
      ],
      ['sửa nhật ký (PATCH)', 'PATCH', `${CARE_LOGS}/${ID}`],
      ['xóa nhật ký (DELETE)', 'DELETE', `${CARE_LOGS}/${ID}`],
      ['PUT care-logs', 'PUT', CARE_LOGS],
      ['DELETE care-logs', 'DELETE', CARE_LOGS],
      ['ảnh đính kèm của nhật ký', 'POST', `${CARE_LOGS}/${ID}/attachments`],
      ['đăng xuất', 'POST', '/api/v1/auth/logout'],
      ['tạo khách', 'POST', '/api/v1/crm/customers'],
      ['xóa khách', 'DELETE', `/api/v1/crm/customers/${ID}`],
      ['tạo Agent credential', 'POST', '/api/v1/agent-credentials'],
      ['OPTIONS', 'OPTIONS', CARE_LOGS],
    ])('%s: %s -> từ chối', (_name, method, url) => {
      expect(isAgentRequestAllowed(BOTH, method, url)).toBe(false);
    });
  });

  describe('GET chỉ qua danh sách cho phép (token mang role của chủ, có thể là Admin)', () => {
    const ALL = Object.values(AgentScope);
    const concrete = (route: string) => `/api/v1${route.replace(':id', ID)}`;

    it.each(AGENT_READ_ROUTES.map((route) => [route]))(
      'GET %s được phép khi có READ',
      (route) => {
        expect(isAgentRequestAllowed(READ, 'GET', concrete(route))).toBe(true);
        expect(isAgentRequestAllowed(WRITE, 'GET', concrete(route))).toBe(
          false,
        );
      },
    );

    it.each([
      ['danh sách token của tôi', `/api/v1/me/agent-tokens`],
      ['tạo/xoay vòng token của tôi', `/api/v1/me/agent-tokens/${ID}/rotate`],
      ['token của người khác (Admin)', `/api/v1/users/${ID}/agent-tokens`],
      ['danh sách người dùng', '/api/v1/users'],
      ['hồ sơ người dùng', `/api/v1/users/${ID}`],
      ['nhóm', '/api/v1/teams'],
      ['audit toàn CRM', '/api/v1/crm/audit-logs'],
      ['cấu hình CRM', '/api/v1/crm/settings'],
      ['danh sách workflow CSKH', '/api/v1/crm/workflows'],
      ['chi tiết workflow CSKH', `/api/v1/crm/workflows/${ID}`],
      [
        'tải file hướng dẫn workflow',
        '/api/v1/crm/workflows/guide/files/schema',
      ],
      ['cấu hình hệ thống', '/api/v1/settings'],
      ['xác thực', '/api/v1/auth/me'],
      [
        'số điện thoại khách (route đọc ngoài bảng)',
        `/api/v1/crm/customers/${ID}/phone`,
      ],
      ['thông báo', '/api/v1/notifications'],
      ['nhắc việc (chỉ POST)', '/api/v1/crm/reminders'],
      ['không có tiền tố /api/v1', '/crm/customers'],
      ['segment lạ sau route hợp lệ', `/api/v1/crm/customers/${ID}/persona/x`],
      ['dấu / ở cuối', '/api/v1/crm/customers/'],
      ['id không phải ObjectId', '/api/v1/crm/customers/abc'],
    ])('GET %s bị từ chối dù có đủ scope', (_name, url) => {
      expect(isAgentRequestAllowed(ALL, 'GET', url)).toBe(false);
    });

    it('POST vào vùng workflow CSKH (tạo, công bố, lưu trữ) bị từ chối dù có đủ scope', () => {
      for (const path of [
        '/api/v1/crm/workflows',
        `/api/v1/crm/workflows/${ID}/versions`,
        `/api/v1/crm/workflows/${ID}/publish`,
        `/api/v1/crm/workflows/${ID}/archive`,
      ]) {
        expect(isAgentRequestAllowed(ALL, 'POST', path)).toBe(false);
      }
    });

    it('agent chỉ ĐỌC được workflow của khách; bật/tắt theo dõi và đổi bản là việc của phụ trách chính (người)', () => {
      const base = `/api/v1/crm/customers/${ID}`;
      expect(isAgentRequestAllowed(READ, 'GET', `${base}/workflow`)).toBe(true);
      expect(isAgentRequestAllowed(WRITE, 'GET', `${base}/workflow`)).toBe(
        false,
      );
      expect(isAgentRequestAllowed(ALL, 'PUT', `${base}/agent-care`)).toBe(
        false,
      );
      expect(
        isAgentRequestAllowed(ALL, 'POST', `${base}/agent-care/switch-version`),
      ).toBe(false);
      expect(isAgentRequestAllowed(ALL, 'PUT', `${base}/workflow`)).toBe(false);
    });

    it('vùng cấm chặn cả ghi, kể cả khi scope được thêm route trùng tiền tố sau này', () => {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
        expect(
          isAgentRequestAllowed(ALL, method, `/api/v1/me/agent-tokens/${ID}`),
        ).toBe(false);
        expect(
          isAgentRequestAllowed(
            ALL,
            method,
            `/api/v1/users/${ID}/agent-tokens`,
          ),
        ).toBe(false);
      }
    });

    it('khớp tiền tố theo segment: /users-x không phải vùng /users (và cũng không nằm trong bảng cho phép)', () => {
      expect(isAgentRequestAllowed(ALL, 'GET', '/api/v1/users-x')).toBe(false);
    });
  });
});
