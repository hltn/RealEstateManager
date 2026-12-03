// Kiểm chứng MCP trên backend e2e THẬT (do verify-e2e.mjs dựng): tạo Agent credential qua API thật, chạy server MCP
// qua stdio đúng như Claude Code sẽ chạy, gọi tool bằng SDK client, rồi chứng minh hai điều an toàn:
//   1. credential bị thu hồi thì bị từ chối;  2. đầu ra không chứa số điện thoại đầy đủ.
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
const WRITE_NAMES = ['create_care_log', 'create_reminder', 'propose_customer_status_change', 'propose_customer_criteria_change', 'propose_appointment'];
const readTools = tools.tools.filter((t) => !WRITE_NAMES.includes(t.name));
const writeTool = tools.tools.find((t) => t.name === 'create_care_log');
const reminderTool = tools.tools.find((t) => t.name === 'create_reminder');
console.log(`tools/list: ${tools.tools.length} tool, ${readTools.length} tool đọc readOnly=${readTools.every((t) => t.annotations?.readOnlyHint === true)}`);
check(tools.tools.length === 25 && readTools.length === 20, 'liệt kê đủ 25 tool (20 đọc gồm list_proposals + create_care_log + create_reminder + 3 tool propose_*)');
check(readTools.every((t) => t.annotations?.readOnlyHint === true), '20 tool đọc đều readOnlyHint=true');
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
// Quét nốt các tool còn lại bằng credential MANAGER: ghi lại tool nào backend từ chối (vd 403) để báo cáo khoảng hở.
const today = new Date().toISOString().slice(0, 10);
const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
const sweep = [
  ['count_customers', {}], ['get_customer_persona', { id: first.id }], ['get_customer_history', { id: first.id }],
  ['get_care_team', { id: first.id }], ['list_customer_assignees', {}], ['list_appointments', { from: today, to: inAWeek }],
  ['get_daily_tasks', {}], ['list_areas', {}], ['list_customer_statuses', {}], ['list_contact_results', {}],
  ['list_tags', {}],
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
const addTeamManagers = (...serviceUserIds) =>
  call('PATCH', `/teams/${state.teams.team1}`, { managerIds: [state.users.mgr1.id, cred.serviceUserId, ...serviceUserIds] });

// Credential có READ + WRITE_CARE_LOG, MANAGER của nhóm 1 (khách `first` thuộc nhóm 1).
const rw = await createCredential('MCP e2e ghi', ['READ', 'WRITE_CARE_LOG']);
await addTeamManagers(rw.serviceUserId);
const rwName = `Trợ lý AI - MCP e2e ghi`;
client = await connect(rw.token);

// (1) Ghi một nhật ký và thấy nó qua list_care_logs với tác giả là user dịch vụ.
const contentA = `Bước 2: gọi lại sau tư vấn, nhân viên Nam đã hẹn xem nhà (${marker}-A)`;
const outA = await run('create_care_log', { id: first.id, content: contentA, contactChannel: 'CALL' });
const logA = idOfResult(outA);
const listed = JSON.parse(await run('list_care_logs', { id: first.id, limit: 20 })).data;
const writtenLog = listed.find((l) => l.id === logA);
check(Boolean(writtenLog) && writtenLog.content === contentA, '(1) nhật ký vừa ghi hiện trong list_care_logs');
check(writtenLog?.author?.id === rw.serviceUserId && writtenLog?.author?.displayName === rwName, `(1) tác giả là user dịch vụ AI (author.displayName="${writtenLog?.author?.displayName}")`);

// (4) Audit: nguồn AI, người thực hiện là user dịch vụ.
const auditA = await auditOf(logA);
console.log(`audit row: action=${auditA?.action} source=${auditA?.source} actorId=${auditA?.actorId} actorName="${auditA?.actorName}" actorRole=${auditA?.actorRole}`);
check(auditA?.source === 'AI', '(4) audit nguồn = AI');
check(String(auditA?.actorId) === rw.serviceUserId && auditA?.actorName === rwName, '(4) audit actor là user dịch vụ');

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

// (6) Ngoài phạm vi: STAFF nhóm 2 và MANAGER nhóm 2 ghi cho khách nhóm 1 -> backend trả 404, MCP chuyển nguyên.
const outsiderStaff = await call('POST', '/agent-credentials', {
  name: 'MCP e2e staff ngoai', serviceUserDisplayName: 'Trợ lý AI - staff nhóm 2', role: 'STAFF', teamIds: [state.teams.team2], scopes: ['READ', 'WRITE_CARE_LOG'],
});
// MANAGER của nhóm 2 phải là thành viên nhóm 2 (không phải nhóm 1), nếu không sẽ nằm trong phạm vi khách nhóm 1.
const outsiderMgr = await call('POST', '/agent-credentials', {
  name: 'MCP e2e manager ngoai', serviceUserDisplayName: 'Trợ lý AI - manager nhóm 2', role: 'MANAGER', teamIds: [state.teams.team2], scopes: ['READ', 'WRITE_CARE_LOG'],
});
await call('PATCH', `/teams/${state.teams.team2}`, { managerIds: [outsiderMgr.serviceUserId] });
const denyCases = [];
for (const [label, c] of [['STAFF nhóm 2', outsiderStaff], ['MANAGER nhóm 2', outsiderMgr]]) {
  const cl = await connect(c.token);
  const res = await cl.callTool({ name: 'create_care_log', arguments: { id: first.id, content: `ngoài phạm vi ${marker}-X`, contactChannel: 'CALL' } });
  const out = text(res);
  show(`(6) create_care_log bởi ${label} cho khách nhóm 1`, out);
  denyCases.push({ label, out, isError: res.isError });
  await cl.close();
}
check(denyCases.every((d) => d.isError && /"statusCode":404/.test(d.out) && /"errorCode":"[A-Z_]+"/.test(d.out)), '(6) ngoài phạm vi: backend trả 404 kèm ErrorCode, MCP chuyển nguyên');
check((await careLogsOf(first.id, `${marker}-X`)).length === 0, '(6) không có bản ghi nào bị tạo ngoài phạm vi');

// README: user dịch vụ chỉ là THÀNH VIÊN nhóm (không nằm managerIds) thì không ghi được; vào care team của khách thì ghi được.
const memberOnly = await call('POST', '/agent-credentials', {
  name: 'MCP e2e staff care-team', serviceUserDisplayName: 'Trợ lý AI - staff care team', role: 'STAFF', teamIds: [state.teams.team1], scopes: ['READ', 'WRITE_CARE_LOG'],
});
const asMember = async (label) => {
  const cl = await connect(memberOnly.token);
  const res = await cl.callTool({ name: 'create_care_log', arguments: { id: first.id, content: `${label} ${marker}-M`, contactChannel: 'CALL' } });
  await cl.close();
  return { isError: Boolean(res.isError), out: text(res) };
};
const before = await asMember('trước khi vào care team');
check(before.isError && /"statusCode":404/.test(before.out), 'STAFF chỉ thuộc nhóm 1 (không trong care team của khách): 404');
await call('POST', `/crm/customers/${first.id}/care-team/members`, { userIds: [memberOnly.serviceUserId] });
const after = await asMember('sau khi vào care team');
check(!after.isError, 'cùng STAFF sau khi Admin thêm vào care team của khách: ghi được');

// (3) Credential KHÔNG có WRITE_CARE_LOG (chỉ READ) bị MCP chặn, không có bản ghi.
await client.close();
client = await connect(cred.token);
const noScope = await client.callTool({ name: 'create_care_log', arguments: { id: first.id, content: `không có scope ${marker}-N`, contactChannel: 'CALL' } });
show('(3) create_care_log với credential chỉ READ', text(noScope));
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

// Backend tự chặn theo scope (claim agentScopes trong JWT), không chỉ MCP: JWT đổi từ credential chỉ có READ
// gọi thẳng REST (bỏ qua MCP) để ghi nhật ký phải bị 403 AGENT_SCOPE_DENIED.
const ex = await fetch(`${api}/auth/agent-tokens/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: cred.token }) });
const exJson = await ex.json();
const direct = await fetch(`${api}/crm/customers/${first.id}/care-logs`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${(exJson.data ?? exJson).accessToken}` },
  body: JSON.stringify({ content: `gọi thẳng REST bằng JWT của credential chỉ READ (${marker}-D)`, contactChannel: 'CALL' }),
});
const directJson = await direct.json();
console.log(`POST thẳng REST bằng JWT của credential scope=${JSON.stringify(cred.scopes)} -> HTTP ${direct.status} ${directJson.errorCode ?? ''}`);
check(
  direct.status === 403 && directJson.errorCode === 'AGENT_SCOPE_DENIED',
  '(3) backend tự chặn: JWT credential chỉ READ gọi thẳng REST ghi nhật ký bị 403 AGENT_SCOPE_DENIED',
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
const rp = await createCredential('MCP e2e nhac', ['READ', 'PROPOSE']);
await addTeamManagers(rp.serviceUserId);
const rpName = 'Trợ lý AI - MCP e2e nhac';
const rpClient = await connect(rp.token);
const remind = async (args, expectError = false) => {
  const result = await rpClient.callTool({ name: 'create_reminder', arguments: args });
  const out = text(result);
  show(`create_reminder ${JSON.stringify(args).slice(0, 160)}${result.isError ? ' [isError]' : ''}`, out);
  check(Boolean(result.isError) === expectError, `create_reminder: ${expectError ? 'lỗi như mong đợi' : 'thành công'}`);
  return out;
};

// (R1) Tạo nhắc cho staff1 trong care team: backend ghi nhắc CUSTOM nguồn AI, người tạo là user dịch vụ, audit nguồn AI.
const remArgs = { customerId: first.id, assigneeUserId: staff1Id, message: `Gọi lại khách về lịch xem nhà (${remMarker}-A)`, remindAt };
const outR = JSON.parse(await remind({ ...remArgs, idempotencyKey: `verify-${remMarker}` })).data;
check(outR?.source === 'AI' && outR?.status === 'PENDING', `(R1) phản hồi gọn: source=${outR?.source} status=${outR?.status}`);
const rowR = await mdb.collection('reminders').findOne({ _id: oid(outR.id) });
check(
  rowR?.type === 'CUSTOM' && rowR?.source === 'AI' && String(rowR?.createdById) === rp.serviceUserId && rowR?.createdByName === rpName && String(rowR?.assigneeId) === staff1Id,
  `(R1) Mongo: type=${rowR?.type} source=${rowR?.source} createdByName="${rowR?.createdByName}" assignee=staff1`,
);
const auditR = await mdb.collection('crm_audit_logs').findOne({ entityId: oid(outR.id), action: 'REMINDER_CREATED' });
check(auditR?.source === 'AI' && String(auditR?.actorId) === rp.serviceUserId, `(R1) audit REMINDER_CREATED nguồn=${auditR?.source}, actor là user dịch vụ`);
check((await mdb.collection('care_logs').countDocuments({ content: { $regex: remMarker } })) === 0, '(R1) tool nhắc KHÔNG tạo nhật ký chăm sóc nào');

// (R2) Cùng idempotencyKey lần hai: cùng id, vẫn chỉ MỘT nhắc có dấu vết của lần gọi này.
const outR2 = JSON.parse(await remind({ ...remArgs, idempotencyKey: `verify-${remMarker}` })).data;
const rowsR = (await remindersOf(first.id, staff1Id)).filter((r) => String(r.message).includes(remMarker));
check(outR2?.id === outR?.id && rowsR.length === 1, `(R2) cùng idempotencyKey hai lần: cùng id (${outR2?.id === outR?.id}), ${rowsR.length} nhắc trong Mongo`);

// (R3) Người nhận ngoài nhóm chăm sóc (staff2 của nhóm 2) và chính tài khoản AI đều bị từ chối, không có nhắc mới.
const beforeCount = await mdb.collection('reminders').countDocuments({ customerId: oid(first.id), source: 'AI' });
const outOut = await remind({ ...remArgs, assigneeUserId: state.users.staff2.id, message: `ngoài nhóm (${remMarker}-B)` }, true);
check(/"statusCode":400/.test(outOut) && /USER_NOT_ASSIGNABLE/.test(outOut) && /NOT_IN_CARE_TEAM/.test(outOut), '(R3) người nhận ngoài nhóm: 400 USER_NOT_ASSIGNABLE (NOT_IN_CARE_TEAM)');
const outSelf = await remind({ ...remArgs, assigneeUserId: rp.serviceUserId, message: `tự nhắc mình (${remMarker}-C)` }, true);
check(/USER_NOT_ASSIGNABLE/.test(outSelf) && /SERVICE_ACCOUNT/.test(outSelf), '(R3) AI tự nhắc chính mình: USER_NOT_ASSIGNABLE (SERVICE_ACCOUNT)');
check((await mdb.collection('reminders').countDocuments({ customerId: oid(first.id), source: 'AI' })) === beforeCount, '(R3) không có nhắc nào được tạo thêm');

// Đầu vào xấu bị chặn trước backend.
await remind({ ...remArgs, message: 'dòng 1\ndòng 2' }, true);
await remind({ ...remArgs, message: `lộ token rem_${'a'.repeat(30)}` }, true);
await remind({ ...remArgs, remindAt: 'ngày mai' }, true);
await rpClient.close();

// (R4) Credential KHÔNG có PROPOSE bị MCP chặn (cred: READ; rw: READ + WRITE_CARE_LOG), không có nhắc nào mới.
for (const [label, c] of [['chỉ READ', cred], ['READ + WRITE_CARE_LOG', rw]]) {
  const cl = await connect(c.token);
  const res = await cl.callTool({ name: 'create_reminder', arguments: { ...remArgs, message: `không có PROPOSE (${remMarker}-N)` } });
  show(`(R4) create_reminder với credential ${label}`, text(res));
  check(Boolean(res.isError) && text(res).includes('MCP_SCOPE_DENIED'), `(R4) credential ${label}: MCP_SCOPE_DENIED`);
  await cl.close();
}
check((await mdb.collection('reminders').countDocuments({ message: { $regex: `${remMarker}-N` } })) === 0, '(R4) không có nhắc nào được tạo');

// (R5) Backend tự chặn theo scope: JWT đổi từ credential READ + WRITE_CARE_LOG gọi thẳng REST tạo nhắc bị 403.
const exRw = await fetch(`${api}/auth/agent-tokens/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: rw.token }) });
const exRwJson = await exRw.json();
const directRem = await fetch(`${api}/crm/reminders`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${(exRwJson.data ?? exRwJson).accessToken}`, 'x-idempotency-key': `verify-${remMarker}-direct` },
  body: JSON.stringify({ ...remArgs, message: `gọi thẳng REST (${remMarker}-D)` }),
});
const directRemJson = await directRem.json();
console.log(`POST thẳng /crm/reminders bằng JWT credential READ+WRITE_CARE_LOG -> HTTP ${directRem.status} ${directRemJson.errorCode ?? ''}`);
check(directRem.status === 403 && directRemJson.errorCode === 'AGENT_SCOPE_DENIED', '(R5) backend tự chặn: JWT không có PROPOSE gọi thẳng REST tạo nhắc bị 403 AGENT_SCOPE_DENIED');
check((await mdb.collection('reminders').countDocuments({ message: { $regex: `${remMarker}-D` } })) === 0, '(R5) không có nhắc nào được tạo');

// ===== Bước 6: tool ĐỀ XUẤT (scope PROPOSE): AI đề xuất, NHÂN VIÊN THẬT xác nhận qua REST, khách mới đổi =====
console.log('\n=== propose_* (AI đề xuất, nhân viên xác nhận) ===');
const propMarker = `verify-propose-${Date.now()}`;
const staff1Token = state.users.staff1.accessToken;
const pc = await createCredential('MCP e2e de xuat', ['READ', 'PROPOSE']);
await addTeamManagers(pc.serviceUserId);
const pcName = 'Trợ lý AI - MCP e2e de xuat';
const pcClient = await connect(pc.token);
const toolsP = (await pcClient.listTools()).tools.map((t) => t.name);
check(
  ['propose_customer_status_change', 'propose_customer_criteria_change', 'propose_appointment', 'list_proposals'].every((n) => toolsP.includes(n)) &&
    !toolsP.some((n) => /confirm|reject|reveal/.test(n)),
  'tools/list có 4 tool đề xuất và KHÔNG có tool confirm/reject/reveal',
);
const mcp = async (name, args, expectError = false) => {
  const result = await pcClient.callTool({ name, arguments: args });
  const out = text(result);
  show(`${name} ${JSON.stringify(args).slice(0, 160)}${result.isError ? ' [isError]' : ''}`, out);
  check(Boolean(result.isError) === expectError, `${name}: ${expectError ? 'lỗi như mong đợi' : 'thành công'}`);
  return out;
};
/** REST như một người dùng thật (khác `call`: trả cả mã HTTP, không ném lỗi, gửi x-client-type). */
const human = async (method, route, body, token = staff1Token) => {
  const res = await fetch(`${api}${route}`, {
    method,
    // Fastify trả 400 nếu có Content-Type JSON mà thân rỗng (confirm không có thân), nên chỉ gửi kiểu nội dung khi có thân.
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${token}`, 'x-client-type': 'web' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};
const customerNow = async () => (await call('GET', `/crm/customers/${first.id}`)) ?? {};
const proposalRow = (id) => mdb.collection('agent_proposals').findOne({ _id: oid(id) });
const proposalsOfMarker = () => mdb.collection('agent_proposals').countDocuments({ reason: { $regex: propMarker } });

const custBefore = await customerNow();
const targetCode = custBefore.status?.code === 'INTERESTED' ? 'NET' : 'INTERESTED';
console.log(`Khách mẫu ${first.id}: tình trạng hiện tại ${custBefore.status?.code}, version ${custBefore.version}; đề xuất đổi sang ${targetCode}`);

// (P1) AI đề xuất đổi tình trạng: ghi PENDING nguồn AI, KHÔNG đổi khách.
const statusArgs = { customerId: first.id, statusCode: targetCode, version: custBefore.version, reason: `Khách nhắn muốn được tư vấn thêm (${propMarker}-S)` };
const outS = JSON.parse(await mcp('propose_customer_status_change', { ...statusArgs, idempotencyKey: `verify-${propMarker}-S` })).data;
check(outS?.status === 'PENDING' && outS?.kind === 'CUSTOMER_STATUS' && outS?.proposedBy?.displayName === pcName, `(P1) phản hồi: status=${outS?.status} kind=${outS?.kind} proposedBy="${outS?.proposedBy?.displayName}"`);
const afterPropose = await customerNow();
check(afterPropose.status?.code === custBefore.status?.code && afterPropose.version === custBefore.version, '(P1) khách KHÔNG đổi (tình trạng và version giữ nguyên) sau khi AI đề xuất');
const auditP = await mdb.collection('crm_audit_logs').findOne({ entityId: oid(outS.id), action: 'PROPOSAL_CREATED' });
check(auditP?.source === 'AI' && String(auditP?.actorId) === pc.serviceUserId, `(P1) audit PROPOSAL_CREATED nguồn=${auditP?.source}, actor là user dịch vụ`);

// (P2) Cùng idempotencyKey: cùng id, vẫn MỘT đề xuất.
const outS2 = JSON.parse(await mcp('propose_customer_status_change', { ...statusArgs, idempotencyKey: `verify-${propMarker}-S` })).data;
check(outS2?.id === outS?.id && (await proposalsOfMarker()) === 1, `(P2) cùng idempotencyKey hai lần: cùng id (${outS2?.id === outS?.id}), ${await proposalsOfMarker()} đề xuất trong Mongo`);

// (P3) Nhân viên thật (staff1) xác nhận qua REST: khách mới đổi, audit khách ghi NGƯỜI, kèm proposalId.
const conf = await human('POST', `/crm/agent-proposals/${outS.id}/confirm`);
console.log(`staff1 xác nhận ${outS.id} -> HTTP ${conf.status} status=${conf.json?.data?.status}`);
check(conf.status === 200 && conf.json?.data?.status === 'CONFIRMED' && conf.json?.data?.decidedBy?.id === state.users.staff1.id, '(P3) staff1 xác nhận: 200 CONFIRMED, người quyết định là staff1');
const afterConfirm = await customerNow();
check(afterConfirm.status?.code === targetCode && afterConfirm.version === custBefore.version + 1, `(P3) khách THỰC SỰ đổi: tình trạng ${afterConfirm.status?.code}, version ${afterConfirm.version}`);
const auditC = await mdb.collection('crm_audit_logs').findOne({ entityId: oid(first.id), action: 'STATUS_CHANGED', 'changes.field': 'proposalId' });
check(String(auditC?.actorId) === state.users.staff1.id && auditC?.changes?.some((c) => c.field === 'proposalId' && c.to === outS.id), '(P3) audit STATUS_CHANGED: actor là staff1, kèm proposalId');
const again = await human('POST', `/crm/agent-proposals/${outS.id}/confirm`);
check(again.status === 200 && (await customerNow()).version === custBefore.version + 1, '(P3) xác nhận lần hai: 200 và khách không đổi thêm (chỉ thực thi một lần)');

// (P4) Tiêu chí: đề xuất rồi xác nhận, tiêu chí thật sự đổi.
const v1 = (await customerNow()).version;
const outCr = JSON.parse(
  await mcp('propose_customer_criteria_change', {
    customerId: first.id,
    version: v1,
    demand: { isDone: true, description: `Căn 2 phòng ngủ (${propMarker})` },
    reason: `Khách nói rõ nhu cầu (${propMarker}-C)`,
  }),
).data;
check(outCr?.status === 'PENDING' && (await customerNow()).criteria?.demand?.description !== `Căn 2 phòng ngủ (${propMarker})`, '(P4) đề xuất tiêu chí PENDING, khách chưa đổi');
const confCr = await human('POST', `/crm/agent-proposals/${outCr.id}/confirm`);
check(confCr.status === 200 && (await customerNow()).criteria?.demand?.description === `Căn 2 phòng ngủ (${propMarker})`, '(P4) staff1 xác nhận: tiêu chí nhu cầu THỰC SỰ được cập nhật');

// (P5) Lịch hẹn: sau xác nhận, người tạo lịch là NGƯỜI XÁC NHẬN (staff1), không phải user dịch vụ.
const startAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
const outAp = JSON.parse(
  await mcp('propose_appointment', { customerId: first.id, type: 'SITE_VISIT', startAt, title: `Xem nhà mẫu (${propMarker})`, reason: `Khách hẹn đi xem nhà mẫu (${propMarker}-A)` }),
).data;
const apptCount = () => mdb.collection('appointments').countDocuments({ customerId: oid(first.id), title: `Xem nhà mẫu (${propMarker})` });
check(outAp?.status === 'PENDING' && (await apptCount()) === 0, '(P5) đề xuất lịch hẹn PENDING, CHƯA có lịch nào trong Mongo');
const confAp = await human('POST', `/crm/agent-proposals/${outAp.id}/confirm`);
const apptRow = await mdb.collection('appointments').findOne({ customerId: oid(first.id), title: `Xem nhà mẫu (${propMarker})` });
check(confAp.status === 200 && (await apptCount()) === 1 && String(apptRow?.createdBy) === state.users.staff1.id, `(P5) staff1 xác nhận: có đúng 1 lịch hẹn, createdBy=staff1 (${String(apptRow?.createdBy) === state.users.staff1.id})`);
check(confAp.json?.data?.resultRef?.entityType === 'APPOINTMENT' && confAp.json?.data?.resultRef?.entityId === String(apptRow?._id), '(P5) resultRef trỏ tới lịch hẹn vừa tạo');

// (P6) AI không tự xác nhận/từ chối được: JWT của chính credential có PROPOSE bị 403, đề xuất vẫn PENDING.
const outPend = JSON.parse(
  await mcp('propose_appointment', { customerId: first.id, type: 'MEETING', startAt, title: `Gặp tư vấn (${propMarker})`, reason: `Khách muốn gặp tư vấn (${propMarker}-M)` }),
).data;
const exPc = await (await fetch(`${api}/auth/agent-tokens/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: pc.token }) })).json();
const pcJwt = (exPc.data ?? exPc).accessToken;
for (const action of ['confirm', 'reject']) {
  const r = await human('POST', `/crm/agent-proposals/${outPend.id}/${action}`, action === 'reject' ? {} : undefined, pcJwt);
  check(r.status === 403 && r.json?.errorCode === 'AGENT_SCOPE_DENIED', `(P6) JWT Agent gọi thẳng ${action}: HTTP ${r.status} ${r.json?.errorCode ?? ''}`);
}
check((await proposalRow(outPend.id))?.status === 'PENDING', '(P6) đề xuất vẫn PENDING sau khi AI thử tự duyệt');

// (P7) list_proposals thấy đúng trạng thái: PENDING còn 1, CONFIRMED có 3; rồi nhân viên từ chối cái còn lại.
const pend = JSON.parse(await mcp('list_proposals', { customerId: first.id, status: 'PENDING' }));
check(pend.data?.length === 1 && pend.data[0].id === outPend.id && pend.meta?.total === 1, `(P7) list_proposals status=PENDING: ${pend.data?.length} đề xuất, đúng cái đang chờ`);
const done = JSON.parse(await mcp('list_proposals', { customerId: first.id, status: 'CONFIRMED' }));
check(done.data?.length === 3, `(P7) list_proposals status=CONFIRMED: ${done.data?.length} đề xuất (tình trạng, tiêu chí, lịch hẹn)`);
const rej = await human('POST', `/crm/agent-proposals/${outPend.id}/reject`, { reason: 'Chưa cần gặp lúc này' });
check(rej.status === 200 && rej.json?.data?.status === 'REJECTED' && (await proposalRow(outPend.id))?.status === 'REJECTED', '(P7) staff1 từ chối: REJECTED');
const rejAgain = await human('POST', `/crm/agent-proposals/${outPend.id}/confirm`);
check(rejAgain.status === 409 && rejAgain.json?.errorCode === 'AGENT_PROPOSAL_NOT_PENDING', '(P7) xác nhận đề xuất đã bị từ chối: 409 AGENT_PROPOSAL_NOT_PENDING');

// (P8) Đầu vào sai: backend chặn payload sai (400), version cũ (409), MCP chặn lý do chứa token; không có đề xuất mới.
const countBefore = await mdb.collection('agent_proposals').countDocuments({});
const outBadCode = await mcp('propose_customer_status_change', { ...statusArgs, statusCode: 'KHONG_CO', version: (await customerNow()).version }, true);
check(/"statusCode":400/.test(outBadCode) && /VALIDATION_FAILED/.test(outBadCode), '(P8) mã tình trạng không có: 400 VALIDATION_FAILED');
const outStale = await mcp('propose_customer_status_change', { ...statusArgs, version: 0 }, true);
check(/"statusCode":409/.test(outStale) && /VERSION_CONFLICT/.test(outStale), '(P8) version cũ: 409 VERSION_CONFLICT');
await mcp('propose_customer_status_change', { ...statusArgs, reason: `lộ token rem_${'a'.repeat(30)}` }, true);
const outNoCustomer = await mcp('propose_appointment', { customerId: 'bbbbbbbbbbbbbbbbbbbbbbbb', type: 'MEETING', startAt, reason: 'khách không tồn tại' }, true);
check(/CUSTOMER_NOT_FOUND/.test(outNoCustomer), '(P8) khách không thấy/không tồn tại: 404 CUSTOMER_NOT_FOUND');
check((await mdb.collection('agent_proposals').countDocuments({})) === countBefore, '(P8) không có đề xuất nào được tạo thêm');
await pcClient.close();

// (P9) Credential KHÔNG có PROPOSE bị MCP chặn (cred: READ; rw: READ + WRITE_CARE_LOG); backend cũng chặn REST trực tiếp.
for (const [label, c] of [['chỉ READ', cred], ['READ + WRITE_CARE_LOG', rw]]) {
  const cl = await connect(c.token);
  const res = await cl.callTool({ name: 'propose_customer_status_change', arguments: { ...statusArgs, reason: `không có PROPOSE (${propMarker}-N)` } });
  show(`(P9) propose_customer_status_change với credential ${label}`, text(res));
  check(Boolean(res.isError) && text(res).includes('MCP_SCOPE_DENIED'), `(P9) credential ${label}: MCP_SCOPE_DENIED`);
  await cl.close();
}
const exRw2 = await (await fetch(`${api}/auth/agent-tokens/exchange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: rw.token }) })).json();
const directProp = await fetch(`${api}/crm/agent-proposals`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${(exRw2.data ?? exRw2).accessToken}`, 'x-idempotency-key': `verify-${propMarker}-direct` },
  body: JSON.stringify({ kind: 'CUSTOMER_STATUS', customerId: first.id, payload: { statusCode: targetCode, version: 0 }, reason: `gọi thẳng REST (${propMarker}-D)` }),
});
const directPropJson = await directProp.json();
console.log(`POST thẳng /crm/agent-proposals bằng JWT credential READ+WRITE_CARE_LOG -> HTTP ${directProp.status} ${directPropJson.errorCode ?? ''}`);
check(directProp.status === 403 && directPropJson.errorCode === 'AGENT_SCOPE_DENIED', '(P9) backend tự chặn: JWT không có PROPOSE gọi thẳng REST bị 403 AGENT_SCOPE_DENIED');
check((await mdb.collection('agent_proposals').countDocuments({ reason: { $regex: `${propMarker}-(N|D)` } })) === 0, '(P9) không có đề xuất nào được tạo');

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
