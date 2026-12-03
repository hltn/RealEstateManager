// Kiểm chứng MCP trên backend e2e THẬT (do verify-e2e.mjs dựng): tạo Agent credential qua API thật, chạy server MCP
// qua stdio đúng như Claude Code sẽ chạy, gọi tool bằng SDK client, rồi chứng minh hai điều an toàn:
//   1. credential bị thu hồi thì bị từ chối;  2. đầu ra không chứa số điện thoại đầy đủ.
// Mọi token in ra đều bị che. Thoát mã khác 0 nếu bất kỳ khẳng định nào sai.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const api = process.env.BACKEND_URL;
const state = JSON.parse(readFileSync(process.env.E2E_STATE_FILE, 'utf8'));
const adminJwt = state.users.admin.accessToken;
const entry = path.resolve(import.meta.dirname, '../dist/stdio.js');

const mask = (text) =>
  String(text)
    .replace(/rem_[A-Za-z0-9_-]+/g, 'rem_***')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, 'jwt.***');
const show = (title, text, max = 700) => {
  const t = mask(text);
  console.log(`\n--- ${title}\n${t.length > max ? `${t.slice(0, max)} ...(${t.length} ký tự)` : t}`);
};
let failed = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'ĐẠT ' : 'HỎNG'} ${label}`);
  if (!ok) failed += 1;
};

const call = async (method, route, body, token = adminJwt) => {
  const res = await fetch(`${api}${route}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${mask(JSON.stringify(json)).slice(0, 300)}`);
  return json.data ?? json;
};

const createCredential = (name, scopes) =>
  call('POST', '/agent-credentials', {
    name,
    serviceUserDisplayName: `Trợ lý AI - ${name}`,
    role: 'MANAGER',
    teamIds: [state.teams.team1],
    scopes,
  });

/** Chạy server MCP qua stdio với đúng một token trong env (không dùng chung token toàn cục). */
const connect = async (token) => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', AGENT_TOKEN: token, BACKEND_URL: api },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'verify-surface', version: '0' });
  await client.connect(transport);
  return client;
};
const text = (result) => result.content.map((c) => c.text ?? '').join('');

const [first] = state.customers.staff1;
const allPhones = [...state.customers.staff1, ...state.customers.staff2].map((c) => c.phone);
const noFullPhone = (out) => !allPhones.some((p) => out.includes(p)) && !/(?<![\d])0\d{9,10}(?![\d])/.test(out);

// Tạo một nhật ký thật để list_care_logs có dữ liệu (bằng token Admin của seed, không phải của MCP).
await call('POST', `/crm/customers/${first.id}/care-logs`, { content: 'Gọi tư vấn lần đầu (verify MCP)', contactChannel: 'CALL' });

const cred = await createCredential('MCP e2e', ['READ']);
cred.id = cred._id;
// Phát hiện từ lần chạy thật: role MANAGER + teamIds chỉ làm user dịch vụ thành THÀNH VIÊN nhóm. Muốn thấy khách của
// cả nhóm, Admin phải đặt user đó vào managerIds của nhóm (giữ nguyên Quản lý hiện có). Đây là bước vận hành, ghi vào README.
await call('PATCH', `/teams/${state.teams.team1}`, { managerIds: [state.users.mgr1.id, cred.serviceUserId] });
console.log(`Đã tạo credential ${cred.id} (tiền tố ${cred.tokenPrefix}), scopes=${JSON.stringify(cred.scopes)}`);

let client = await connect(cred.token);
const tools = await client.listTools();
console.log(`tools/list: ${tools.tools.length} tool, tất cả readOnly=${tools.tools.every((t) => t.annotations?.readOnlyHint)}`);
check(tools.tools.length === 21, 'liệt kê đủ 21 tool');

const outputs = [];
const run = async (name, args, expectError = false) => {
  const result = await client.callTool({ name, arguments: args });
  const out = text(result);
  outputs.push(out);
  show(`${name} ${JSON.stringify(args)}${result.isError ? ' [isError]' : ''}`, out);
  check(Boolean(result.isError) === expectError, `${name}: ${expectError ? 'lỗi như mong đợi' : 'thành công'}`);
  return out;
};

const list = await run('list_customers', { limit: 5 });
check(list.includes(first.id), 'list_customers trả khách seed của nhóm 1');
const one = await run('get_customer', { id: first.id });
check(one.includes(first.fullName), 'get_customer trả đúng khách');
const logs = await run('list_care_logs', { id: first.id, limit: 5 });
check(logs.includes('verify MCP'), 'list_care_logs thấy nhật ký vừa tạo');
await run('list_lead_sources', {});
await run('list_projects', { limit: 5 });
await run('get_daily_tasks_summary', {});
await run('get_customer', { id: '../../auth/logout' }, true);
await run('get_customer', { id: 'bbbbbbbbbbbbbbbbbbbbbbbb' }, true);
// Quét nốt các tool còn lại bằng credential MANAGER: ghi lại tool nào backend từ chối (vd 403) để báo cáo khoảng hở.
const today = new Date().toISOString().slice(0, 10);
const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const sweep = [
  ['count_customers', {}], ['get_customer_persona', { id: first.id }], ['get_customer_history', { id: first.id }],
  ['get_care_team', { id: first.id }], ['list_customer_assignees', {}], ['list_appointments', { from: today, to: inAWeek }],
  ['get_daily_tasks', {}], ['list_areas', {}], ['list_customer_statuses', {}], ['list_contact_results', {}],
  ['list_tags', {}], ['list_knowledge_articles', {}],
];
console.log('\n--- Quét các tool còn lại (MANAGER của nhóm 1)');
for (const [name, args] of sweep) {
  const result = await client.callTool({ name, arguments: args });
  const out = text(result);
  outputs.push(out);
  const code = result.isError ? (/"errorCode":"(\w+)"/.exec(out)?.[1] ?? 'LOI') : 'OK';
  const status = result.isError ? (/"statusCode":(\d+)/.exec(out)?.[1] ?? '?') : '200';
  console.log(`${name.padEnd(26)} ${status} ${code}`);
}
check(outputs.every(noFullPhone), 'không đầu ra nào chứa số điện thoại đầy đủ (kể cả 4 số seed)');
check(outputs.every((o) => !/tokenHash|passwordHash|refreshToken|"accessToken"/.test(o)), 'không đầu ra nào chứa khóa bí mật');
await client.close();

// Nhóm khác: một credential chỉ có scope khác READ phải bị chặn ở MCP, không chạm dữ liệu.
const writeOnly = await createCredential('MCP e2e chi-ghi', ['WRITE_CARE_LOG']);
client = await connect(writeOnly.token);
const denied = await client.callTool({ name: 'list_customers', arguments: {} });
show('list_customers với credential không có scope READ', text(denied));
check(Boolean(denied.isError) && text(denied).includes('MCP_SCOPE_DENIED'), 'thiếu scope READ bị MCP chặn (MCP_SCOPE_DENIED)');
await client.close();

// Chế độ HTTP (cách Dify sẽ nối): token nằm ở header Authorization của từng request, không ở env của tiến trình.
const httpEntry = path.resolve(import.meta.dirname, '../dist/http.js');
const httpServer = spawn(process.execPath, [httpEntry], {
  env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', BACKEND_URL: api, MCP_HTTP_PORT: '3299' },
  stdio: 'ignore',
});
try {
  await new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = () =>
      fetch('http://127.0.0.1:3299/healthz').then(resolve, () =>
        Date.now() - started > 15_000 ? reject(new Error('http.js không lên')) : setTimeout(poll, 300),
      );
    poll();
  });
  const noAuth = await fetch('http://127.0.0.1:3299/mcp', { method: 'POST' });
  check(noAuth.status === 401, 'HTTP: thiếu Authorization thì 401');
  const httpClient = new Client({ name: 'verify-http', version: '0' });
  await httpClient.connect(
    new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3299/mcp'), {
      requestInit: { headers: { Authorization: `Bearer ${cred.token}` } },
    }),
  );
  const viaHttp = text(await httpClient.callTool({ name: 'list_customers', arguments: { limit: 2 } }));
  show('HTTP list_customers {"limit":2}', viaHttp, 400);
  check(viaHttp.includes(first.id) && noFullPhone(viaHttp), 'HTTP: gọi tool bằng Bearer của request, không lộ phone đầy đủ');
  await httpClient.close();
} finally {
  httpServer.kill();
}

// Thu hồi: tiến trình MCP mới dùng token cũ phải bị từ chối ngay ở bước đổi token.
await call('POST', `/agent-credentials/${cred.id}/revoke`, {});
client = await connect(cred.token);
const revoked = await client.callTool({ name: 'list_customers', arguments: {} });
show('list_customers sau khi THU HỒI credential', text(revoked));
check(Boolean(revoked.isError) && /401/.test(text(revoked)), 'credential bị thu hồi nhận lỗi 401 từ backend');
check(!text(revoked).includes(cred.token), 'thông điệp lỗi không chứa token');
await client.close();

console.log(failed === 0 ? '\nTẤT CẢ KHẲNG ĐỊNH ĐẠT' : `\n${failed} khẳng định HỎNG`);
process.exit(failed === 0 ? 0 : 1);
