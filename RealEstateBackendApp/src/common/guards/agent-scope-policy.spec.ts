import { AgentScope } from '../../modules/agent-credentials/agent-credential.constants';
import { isAgentRequestAllowed } from './agent-scope-policy';

const ID = '65e1f0a1b2c3d4e5f6a7b8c9';
const CARE_LOGS = `/api/v1/crm/customers/${ID}/care-logs`;
const READ = [AgentScope.READ];
const WRITE = [AgentScope.WRITE_CARE_LOG];
const BOTH = [AgentScope.READ, AgentScope.WRITE_CARE_LOG];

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
});
