// Kiểm chứng MCP trên backend e2e THẬT (do verify-e2e.mjs dựng): tạo token AI THEO TÀI KHOẢN qua API thật (chủ tự tạo ở
// /me/agent-tokens, hoặc Admin tạo hộ ở /users/:id/agent-tokens), chạy server MCP qua stdio đúng như Claude Code sẽ chạy,
// gọi tool bằng SDK client, rồi chứng minh các điều an toàn:
//   1. token bị xóa/tắt thì bị từ chối;  2. đầu ra không chứa số điện thoại đầy đủ;
//   3. AI chạy bằng danh tính + vai trò của CHỦ token (không còn user dịch vụ), audit ghi rõ token nào đã làm thay chủ.
// Mọi token in ra đều bị che. Thoát mã khác 0 nếu bất kỳ khẳng định nào sai.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const api = process.env.BACKEND_URL;
const state = JSON.parse(readFileSync(process.env.E2E_STATE_FILE, 'utf8'));
const adminJwt = state.users.admin.accessToken;
const entry = path.resolve(import.meta.dirname, '../dist/stdio.js');
// Driver Mongo lấy từ node_modules của backend (gói MCP không phụ thuộc mongodb); chỉ đọc Mongo tạm của stack e2e.
const { MongoClient, ObjectId } = createRequire(path.resolve(import.meta.dirname, '../../RealEstateBackendApp/package.json'))('mongodb');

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
    // Không gửi content-type khi không có body (Fastify trả 400 với DELETE rỗng mà vẫn khai JSON).
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${mask(JSON.stringify(json)).slice(0, 300)}`);
  return json.data ?? json;
};

/**
 * Token AI THUỘC một tài khoản: chủ (mgr1/staff1/staff2 của seed) tự tạo bằng JWT của chính họ. AI chạy với danh tính và
 * vai trò của chủ, nên không còn bước "đặt user dịch vụ vào managerIds của nhóm" như mô hình cũ.
 */
const createToken = (ownerKey, name, scopes) => call('POST', '/me/agent-tokens', { name, scopes }, state.users[ownerKey].accessToken);
/** Admin tạo hộ token cho một tài khoản khác (đường `/users/:userId/agent-tokens`). */
const adminCreateToken = (ownerKey, name, scopes) => call('POST', `/users/${state.users[ownerKey].id}/agent-tokens`, { name, scopes });
const displayNameOf = (ownerKey) => ({ mgr1: 'Quản lý Một', staff1: 'Nhân viên Một', staff2: 'Nhân viên Hai' })[ownerKey];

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

// Chủ token = mgr1 (Quản lý nhóm 1): thấy khách cả nhóm 1 nhờ chính vai trò của mgr1, không cần cấu hình thêm gì.
const cred = await createToken('mgr1', 'MCP e2e', ['READ']);
cred.id = cred._id;
console.log(`Đã tạo token ${cred.id} của mgr1 (tiền tố ${cred.tokenPrefix}), scopes=${JSON.stringify(cred.scopes)}`);
check(cred.ownerId === state.users.mgr1.id && !('serviceUserId' in cred), 'token thuộc tài khoản mgr1, không còn user dịch vụ');

let client = await connect(cred.token);
const tools = await client.listTools();
const WRITE_NAMES = ['create_care_log', 'create_reminder'];
const readTools = tools.tools.filter((t) => !WRITE_NAMES.includes(t.name));
const writeTool = tools.tools.find((t) => t.name === 'create_care_log');
const reminderTool = tools.tools.find((t) => t.name === 'create_reminder');
console.log(`tools/list: ${tools.tools.length} tool, ${readTools.length} tool đọc readOnly=${readTools.every((t) => t.annotations?.readOnlyHint === true)}`);
check(tools.tools.length === 21 && readTools.length === 19, 'liệt kê đủ 21 tool (19 đọc + create_care_log + create_reminder)');
check(readTools.every((t) => t.annotations?.readOnlyHint === true), '19 tool đọc đều readOnlyHint=true');
check(
  writeTool?.annotations?.readOnlyHint === false && writeTool?.annotations?.destructiveHint === false && writeTool?.annotations?.idempotentHint === true,
  'create_care_log: readOnlyHint=false, destructiveHint=false, idempotentHint=true',
);
check(
  reminderTool?.annotations?.readOnlyHint === false && reminderTool?.annotations?.destructiveHint === false && reminderTool?.annotations?.idempotentHint === true,
  'create_reminder: readOnlyHint=false, destructiveHint=false, idempotentHint=true',
);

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
// Quét nốt các tool còn lại bằng token của MANAGER: ghi lại tool nào backend từ chối (vd 403) để báo cáo khoảng hở.
const today = new Date().toISOString().slice(0, 10);
const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const sweep = [
  ['count_customers', {}], ['get_customer_persona', { id: first.id }], ['get_customer_history', { id: first.id }],
  ['get_care_team', { id: first.id }], ['list_customer_assignees', {}], ['list_appointments', { from: today, to: inAWeek }],
  ['get_daily_tasks', {}], ['list_areas', {}], ['list_customer_statuses', {}], ['list_contact_results', {}],
  ['list_tags', {}],
];
console.log('\n--- Quét các tool còn lại (token của mgr1, MANAGER nhóm 1)');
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

// Nhóm khác: một token chỉ có scope khác READ phải bị chặn ở MCP, không chạm dữ liệu.
const writeOnly = await createToken('mgr1', 'MCP e2e chi-ghi', ['WRITE_CARE_LOG']);
client = await connect(writeOnly.token);
const denied = await client.callTool({ name: 'list_customers', arguments: {} });
show('list_customers với token không có scope READ', text(denied));
check(Boolean(denied.isError) && text(denied).includes('MCP_SCOPE_DENIED'), 'thiếu scope READ bị MCP chặn (MCP_SCOPE_DENIED)');
await client.close();

// ===== Bước 4: tool GHI create_care_log trên backend thật =====
console.log('\n=== create_care_log (tool ghi) ===');
const mongo = new MongoClient(state.mongoUri);
await mongo.connect();
const mdb = mongo.db('e2e');
const oid = (id) => new ObjectId(id);
const careLogsOf = (customerId, marker) =>
  mdb.collection('care_logs').find({ customerId: oid(customerId), content: { $regex: marker } }).toArray();
const auditOf = (logId) => mdb.collection('crm_audit_logs').findOne({ entityId: oid(logId), action: 'CARE_LOG_CREATED' });
const marker = `verify-write-${Date.now()}`;
const idOfResult = (out) => JSON.parse(out).data.id;

// Token có READ + WRITE_CARE_LOG của mgr1 (khách `first` thuộc nhóm 1).
const rw = await createToken('mgr1', 'MCP e2e ghi', ['READ', 'WRITE_CARE_LOG']);
const ownerId = state.users.mgr1.id;
const ownerName = displayNameOf('mgr1');
client = await connect(rw.token);

// (1) Ghi một nhật ký và thấy nó qua list_care_logs với tác giả là CHỦ token (mgr1).
const contentA = `Bước 2: gọi lại sau tư vấn, nhân viên Nam đã hẹn xem nhà (${marker}-A)`;
const outA = await run('create_care_log', { id: first.id, content: contentA, contactChannel: 'CALL' });
const logA = idOfResult(outA);
const listed = JSON.parse(await run('list_care_logs', { id: first.id, limit: 20 })).data;
const writtenLog = listed.find((l) => l.id === logA);
check(Boolean(writtenLog) && writtenLog.content === contentA, '(1) nhật ký vừa ghi hiện trong list_care_logs');
check(writtenLog?.author?.id === ownerId && writtenLog?.author?.displayName === ownerName, `(1) tác giả là chủ token (author.displayName="${writtenLog?.author?.displayName}")`);

// (4) Audit: nguồn AI, người thực hiện là chủ token, kèm id + tên token đã làm thay chủ.
const auditA = await auditOf(logA);
console.log(`audit row: action=${auditA?.action} source=${auditA?.source} actorId=${auditA?.actorId} actorName="${auditA?.actorName}" actorRole=${auditA?.actorRole}`);
check(auditA?.source === 'AI', '(4) audit nguồn = AI');
check(String(auditA?.actorId) === ownerId && auditA?.actorName === ownerName, '(4) audit actor là chủ token');
check(String(auditA?.agentCredentialId) === rw._id && auditA?.agentCredentialName === rw.name, `(4) audit ghi token đã làm thay chủ (agentCredentialName="${auditA?.agentCredentialName}")`);

// (2) Cùng idempotencyKey hai lần: một bản ghi. Đối chứng: không khóa thì MCP tự sinh khóa khác nhau, ra hai bản ghi.
const contentB = `Bước 3: gửi bảng giá cho khách, nhân viên Lan phụ trách (${marker}-B)`;
const keyed = { id: first.id, content: contentB, contactChannel: 'ZALO', idempotencyKey: `verify-${marker}` };
const b1 = idOfResult(await run('create_care_log', keyed));
const b2 = idOfResult(await run('create_care_log', keyed));
const rowsB = await careLogsOf(first.id, `${marker}-B`);
check(b1 === b2 && rowsB.length === 1, `(2) cùng idempotencyKey hai lần: cùng id (${b1 === b2}), ${rowsB.length} bản ghi trong Mongo`);
const contentC = `Bước 4: đối chứng không khóa (${marker}-C)`;
await run('create_care_log', { id: first.id, content: contentC, contactChannel: 'OTHER' });
await run('create_care_log', { id: first.id, content: contentC, contactChannel: 'OTHER' });
const rowsC = await careLogsOf(first.id, `${marker}-C`);
check(rowsC.length === 2, `(2) đối chứng: không truyền khóa thì mỗi lần gọi là một lần ghi mới (${rowsC.length} bản ghi)`);

// Đầu vào xấu bị chặn trước backend: không có bản ghi nào mang nội dung đó.
await run('create_care_log', { id: first.id, content: '   ', contactChannel: 'CALL' }, true);
await run('create_care_log', { id: first.id, content: 'x'.repeat(5001), contactChannel: 'CALL' }, true);
await run('create_care_log', { id: first.id, content: `lộ token rem_${'a'.repeat(30)} ${marker}-S`, contactChannel: 'CALL' }, true);
check((await careLogsOf(first.id, `${marker}-S`)).length === 0, 'nội dung chứa token bị chặn, không có bản ghi nào');

// (6) Ngoài phạm vi: STAFF nhóm 2 ghi cho khách nhóm 1 -> backend trả 404, MCP chuyển nguyên.
// Chủ token là staff2 (STAFF nhóm 2), một token do chính staff2 tạo và một token do ADMIN tạo hộ: cả hai chạy bằng quyền
// của staff2 nên đều ngoài phạm vi khách nhóm 1.
const outsiderStaff = await createToken('staff2', 'MCP e2e staff ngoai', ['READ', 'WRITE_CARE_LOG']);
const outsiderByAdmin = await adminCreateToken('staff2', 'MCP e2e staff ngoai (admin tao ho)', ['READ', 'WRITE_CARE_LOG']);
check(outsiderByAdmin.ownerId === state.users.staff2.id, 'Admin tạo hộ token cho staff2: chủ token là staff2');
const denyCases = [];
for (const [label, c] of [['STAFF nhóm 2 (tự tạo)', outsiderStaff], ['STAFF nhóm 2 (Admin tạo hộ)', outsiderByAdmin]]) {
  const cl = await connect(c.token);
  const res = await cl.callTool({ name: 'create_care_log', arguments: { id: first.id, content: `ngoài phạm vi ${marker}-X`, contactChannel: 'CALL' } });
  const out = text(res);
  show(`(6) create_care_log bởi ${label} cho khách nhóm 1`, out);
  denyCases.push({ label, out, isError: res.isError });
  await cl.close();
}
check(denyCases.every((d) => d.isError && /"statusCode":404/.test(d.out) && /"errorCode":"[A-Z_]+"/.test(d.out)), '(6) ngoài phạm vi: backend trả 404 kèm ErrorCode, MCP chuyển nguyên');
check((await careLogsOf(first.id, `${marker}-X`)).length === 0, '(6) không có bản ghi nào bị tạo ngoài phạm vi');

// Chủ token là STAFF (staff1, người phụ trách khách `first`): ghi được, tác giả + audit là staff1 (không phải mgr1).
const staffTok = await createToken('staff1', 'MCP e2e staff1', ['READ', 'WRITE_CARE_LOG']);
{
  const cl = await connect(staffTok.token);
  const res = await cl.callTool({ name: 'create_care_log', arguments: { id: first.id, content: `staff1 ghi qua token của mình ${marker}-M`, contactChannel: 'CALL' } });
  await cl.close();
  check(!res.isError, 'token của STAFF phụ trách khách: ghi được');
  const row = res.isError ? null : await auditOf(idOfResult(text(res)));
  check(row?.source === 'AI' && String(row?.actorId) === state.users.staff1.id && row?.actorName === displayNameOf('staff1'), 'audit: actor là staff1 (chủ token), nguồn AI');
}

// (3) Token KHÔNG có WRITE_CARE_LOG (chỉ READ) bị MCP chặn, không có bản ghi.
await client.close();
client = await connect(cred.token);
const noScope = await client.callTool({ name: 'create_care_log', arguments: { id: first.id, content: `không có scope ${marker}-N`, contactChannel: 'CALL' } });
show('(3) create_care_log với token chỉ READ', text(noScope));
check(Boolean(noScope.isError) && text(noScope).includes('MCP_SCOPE_DENIED'), '(3) thiếu WRITE_CARE_LOG: MCP_SCOPE_DENIED');
check((await careLogsOf(first.id, `${marker}-N`)).length === 0, '(3) không có bản ghi nào được tạo');
await client.close();

// (5) Đăng nhập web thường (Admin, STAFF) gửi X-Client-Type: ai: audit phải là WEB, không phải AI.
for (const who of ['admin', 'staff1']) {
  const res = await fetch(`${api}/crm/customers/${first.id}/care-logs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${state.users[who].accessToken}`, 'x-client-type': 'ai' },
    body: JSON.stringify({ content: `web ${who} giả header ai (${marker}-W-${who})`, contactChannel: 'CALL' }),
  });
  const json = await res.json();
  const row = res.ok ? await auditOf(json.data.id) : null;
  console.log(`web ${who} + X-Client-Type: ai -> HTTP ${res.status}, audit source=${row?.source}, actorName="${row?.actorName}"`);
  check(res.status === 201 && row?.source === 'WEB', `(5) ${who} gửi X-Client-Type: ai được ghi là WEB`);
}

// Backend tự chặn theo scope (claim agentScopes trong JWT), không chỉ MCP: JWT đổi từ token chỉ có READ
// gọi thẳng REST (bỏ qua MCP) để ghi nhật ký phải bị 403 AGENT_SCOPE_DENIED.
const ex = await fetch(`${api}/auth/agent-tokens/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: cred.token }) });
const exJson = await ex.json();
const direct = await fetch(`${api}/crm/customers/${first.id}/care-logs`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${(exJson.data ?? exJson).accessToken}` },
  body: JSON.stringify({ content: `gọi thẳng REST bằng JWT của token chỉ READ (${marker}-D)`, contactChannel: 'CALL' }),
});
const directJson = await direct.json();
console.log(`POST thẳng REST bằng JWT của token scope=${JSON.stringify(cred.scopes)} -> HTTP ${direct.status} ${directJson.errorCode ?? ''}`);
check(
  direct.status === 403 && directJson.errorCode === 'AGENT_SCOPE_DENIED',
  '(3) backend tự chặn: JWT token chỉ READ gọi thẳng REST ghi nhật ký bị 403 AGENT_SCOPE_DENIED',
);

// ===== Bước 5: tool GHI create_reminder (scope PROPOSE: AI chỉ NHẮC nhân viên) trên backend thật =====
console.log('\n=== create_reminder (AI nhắc nhân viên) ===');
const remMarker = `verify-remind-${Date.now()}`;
const remindersOf = (customerId, assigneeId) =>
  mdb.collection('reminders').find({ customerId: oid(customerId), assigneeId: oid(assigneeId), source: 'AI' }).toArray();
const remindAt = new Date(Date.now() + 86_400_000).toISOString();
const staff1Id = state.users.staff1.id;
// Người nhận phải thuộc nhóm chăm sóc của khách: thêm staff1 (đã ở đó thì backend trả 409, bỏ qua).
await call('POST', `/crm/customers/${first.id}/care-team/members`, { userIds: [staff1Id] }).catch((e) => {
  if (!/ALREADY_IN_CARE_TEAM/.test(String(e))) throw e;
});
const rp = await createToken('mgr1', 'MCP e2e nhac', ['READ', 'PROPOSE']);
const rpClient = await connect(rp.token);
const remind = async (args, expectError = false) => {
  const result = await rpClient.callTool({ name: 'create_reminder', arguments: args });
  const out = text(result);
  show(`create_reminder ${JSON.stringify(args).slice(0, 160)}${result.isError ? ' [isError]' : ''}`, out);
  check(Boolean(result.isError) === expectError, `create_reminder: ${expectError ? 'lỗi như mong đợi' : 'thành công'}`);
  return out;
};

// (R1) Tạo nhắc cho staff1 trong care team: backend ghi nhắc CUSTOM nguồn AI, người tạo là chủ token (mgr1), audit nguồn AI.
const remArgs = { customerId: first.id, assigneeUserId: staff1Id, message: `Gọi lại khách về lịch xem nhà (${remMarker}-A)`, remindAt };
const outR = JSON.parse(await remind({ ...remArgs, idempotencyKey: `verify-${remMarker}` })).data;
check(outR?.source === 'AI' && outR?.status === 'PENDING', `(R1) phản hồi gọn: source=${outR?.source} status=${outR?.status}`);
const rowR = await mdb.collection('reminders').findOne({ _id: oid(outR.id) });
check(
  rowR?.type === 'CUSTOM' && rowR?.source === 'AI' && String(rowR?.createdById) === ownerId && rowR?.createdByName === ownerName && String(rowR?.assigneeId) === staff1Id,
  `(R1) Mongo: type=${rowR?.type} source=${rowR?.source} createdByName="${rowR?.createdByName}" assignee=staff1`,
);
const auditR = await mdb.collection('crm_audit_logs').findOne({ entityId: oid(outR.id), action: 'REMINDER_CREATED' });
check(auditR?.source === 'AI' && String(auditR?.actorId) === ownerId, `(R1) audit REMINDER_CREATED nguồn=${auditR?.source}, actor là chủ token`);
check(String(auditR?.agentCredentialId) === rp._id && auditR?.agentCredentialName === rp.name, '(R1) audit REMINDER_CREATED ghi id + tên token đã làm thay chủ');
check((await mdb.collection('care_logs').countDocuments({ content: { $regex: remMarker } })) === 0, '(R1) tool nhắc KHÔNG tạo nhật ký chăm sóc nào');

// (R2) Cùng idempotencyKey lần hai: cùng id, vẫn chỉ MỘT nhắc có dấu vết của lần gọi này.
const outR2 = JSON.parse(await remind({ ...remArgs, idempotencyKey: `verify-${remMarker}` })).data;
const rowsR = (await remindersOf(first.id, staff1Id)).filter((r) => String(r.message).includes(remMarker));
check(outR2?.id === outR?.id && rowsR.length === 1, `(R2) cùng idempotencyKey hai lần: cùng id (${outR2?.id === outR?.id}), ${rowsR.length} nhắc trong Mongo`);

// (R3) Người nhận ngoài nhóm chăm sóc (staff2 của nhóm 2) bị từ chối, không có nhắc mới.
const beforeCount = await mdb.collection('reminders').countDocuments({ customerId: oid(first.id), source: 'AI' });
const outOut = await remind({ ...remArgs, assigneeUserId: state.users.staff2.id, message: `ngoài nhóm (${remMarker}-B)` }, true);
check(/"statusCode":400/.test(outOut) && /USER_NOT_ASSIGNABLE/.test(outOut) && /NOT_IN_CARE_TEAM/.test(outOut), '(R3) người nhận ngoài nhóm: 400 USER_NOT_ASSIGNABLE (NOT_IN_CARE_TEAM)');
check((await mdb.collection('reminders').countDocuments({ customerId: oid(first.id), source: 'AI' })) === beforeCount, '(R3) không có nhắc nào được tạo thêm');

// Đầu vào xấu bị chặn trước backend.
await remind({ ...remArgs, message: 'dòng 1\ndòng 2' }, true);
await remind({ ...remArgs, message: `lộ token rem_${'a'.repeat(30)}` }, true);
await remind({ ...remArgs, remindAt: 'ngày mai' }, true);
await rpClient.close();

// (R4) Token KHÔNG có PROPOSE bị MCP chặn (cred: READ; rw: READ + WRITE_CARE_LOG), không có nhắc nào mới.
for (const [label, c] of [['chỉ READ', cred], ['READ + WRITE_CARE_LOG', rw]]) {
  const cl = await connect(c.token);
  const res = await cl.callTool({ name: 'create_reminder', arguments: { ...remArgs, message: `không có PROPOSE (${remMarker}-N)` } });
  show(`(R4) create_reminder với token ${label}`, text(res));
  check(Boolean(res.isError) && text(res).includes('MCP_SCOPE_DENIED'), `(R4) token ${label}: MCP_SCOPE_DENIED`);
  await cl.close();
}
check((await mdb.collection('reminders').countDocuments({ message: { $regex: `${remMarker}-N` } })) === 0, '(R4) không có nhắc nào được tạo');

// (R5) Backend tự chặn theo scope: JWT đổi từ token READ + WRITE_CARE_LOG gọi thẳng REST tạo nhắc bị 403.
const exRw = await fetch(`${api}/auth/agent-tokens/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: rw.token }) });
const exRwJson = await exRw.json();
const directRem = await fetch(`${api}/crm/reminders`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${(exRwJson.data ?? exRwJson).accessToken}`, 'x-idempotency-key': `verify-${remMarker}-direct` },
  body: JSON.stringify({ ...remArgs, message: `gọi thẳng REST (${remMarker}-D)` }),
});
const directRemJson = await directRem.json();
console.log(`POST thẳng /crm/reminders bằng JWT token READ+WRITE_CARE_LOG -> HTTP ${directRem.status} ${directRemJson.errorCode ?? ''}`);
check(directRem.status === 403 && directRemJson.errorCode === 'AGENT_SCOPE_DENIED', '(R5) backend tự chặn: JWT không có PROPOSE gọi thẳng REST tạo nhắc bị 403 AGENT_SCOPE_DENIED');
check((await mdb.collection('reminders').countDocuments({ message: { $regex: `${remMarker}-D` } })) === 0, '(R5) không có nhắc nào được tạo');

await mongo.close();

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

// Tắt rồi bật lại: token bị tắt phải nhận 401 ngay ở bước đổi token, bật lại thì dùng được (cùng chuỗi token).
const mgrJwt = state.users.mgr1.accessToken;
await call('POST', `/me/agent-tokens/${cred.id}/disable`, {}, mgrJwt);
client = await connect(cred.token);
const disabled = await client.callTool({ name: 'list_customers', arguments: {} });
show('list_customers sau khi TẮT token', text(disabled));
check(Boolean(disabled.isError) && /401/.test(text(disabled)), 'token bị tắt nhận lỗi 401 từ backend');
await client.close();
await call('POST', `/me/agent-tokens/${cred.id}/enable`, {}, mgrJwt);
client = await connect(cred.token);
const reenabled = await client.callTool({ name: 'list_customers', arguments: { limit: 1 } });
check(!reenabled.isError, 'token bật lại dùng được');
await client.close();

// Xóa (mềm): tiến trình MCP mới dùng token cũ phải bị từ chối ngay ở bước đổi token.
await call('DELETE', `/me/agent-tokens/${cred.id}`, undefined, mgrJwt);
client = await connect(cred.token);
const revoked = await client.callTool({ name: 'list_customers', arguments: {} });
show('list_customers sau khi XÓA token', text(revoked));
check(Boolean(revoked.isError) && /401/.test(text(revoked)), 'token đã xóa nhận lỗi 401 từ backend');
check(!text(revoked).includes(cred.token), 'thông điệp lỗi không chứa token');
await client.close();

// Người khác không đụng được token của chủ: staff1 xóa token của mgr1 phải nhận 404 (như không tồn tại).
const victim = await createToken('mgr1', 'MCP e2e nan nhan', ['READ']);
const crossDelete = await fetch(`${api}/me/agent-tokens/${victim._id}`, { method: 'DELETE', headers: { authorization: `Bearer ${state.users.staff1.accessToken}` } });
check(crossDelete.status === 404, `staff1 xóa token của mgr1: ${crossDelete.status} (mong đợi 404)`);

console.log(failed === 0 ? '\nTẤT CẢ KHẲNG ĐỊNH ĐẠT' : `\n${failed} khẳng định HỎNG`);
process.exit(failed === 0 ? 0 : 1);
