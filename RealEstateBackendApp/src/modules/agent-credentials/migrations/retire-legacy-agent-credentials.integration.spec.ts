/**
 * INTEGRATION — migration 007 (xóa mềm token mô hình cũ) trên MongoDB thật (mongodb-memory-server) + kiểm tra hàng rào
 * "chỉ chạy trên Mongo cục bộ". Chạy bằng `npm run test:integration` (không nằm trong `npm test`).
 */
import { MongoClient, ObjectId } from 'mongodb';
import type { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createMemoryReplSet } from '../../../shared/database/memory-replset.fixture';
import {
  isLoopbackMongoUri,
  retireLegacyAgentCredentials,
} from './retire-legacy-agent-credentials';

jest.setTimeout(240_000);

describe('retireLegacyAgentCredentials', () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;

  beforeAll(async () => {
    replSet = await createMemoryReplSet();
    client = new MongoClient(replSet.getUri());
    await client.connect();
  });

  afterAll(async () => {
    await client?.close();
    await replSet?.stop();
  });

  const credentials = () => client.db().collection('agent_credentials');
  const row = (name: string, over: Record<string, unknown> = {}) => ({
    _id: new ObjectId(),
    name,
    tokenHash: `hash-${name}`,
    tokenPrefix: 'rem_abcd',
    scopes: ['READ'],
    status: 'ACTIVE',
    deletedAt: null,
    createdBy: new ObjectId(),
    ...over,
  });

  beforeEach(async () => {
    await credentials().deleteMany({});
  });

  it('dry-run: đếm + liệt kê token cũ (thiếu hoặc null ownerId), không ghi gì', async () => {
    await credentials().insertMany([
      row('cũ-thiếu-owner', { serviceUserId: new ObjectId() }),
      row('cũ-null-owner', { ownerId: null, serviceUserId: new ObjectId() }),
      row('mới', { ownerId: new ObjectId() }),
    ]);
    const before = await credentials().find({}).toArray();

    const result = await retireLegacyAgentCredentials(client.db(), false);

    expect(result.retired).toBe(2);
    expect(result.names.sort()).toEqual(['cũ-null-owner', 'cũ-thiếu-owner']);
    expect(await credentials().find({}).toArray()).toEqual(before);
  });

  it('apply: xóa mềm + DISABLED chỉ token cũ; token mới và token cũ đã xóa không đổi; không xóa cứng', async () => {
    const earlier = new Date('2026-01-01T00:00:00.000Z');
    const newOwner = new ObjectId();
    const [legacy, fresh, alreadyDeleted] = [
      row('cũ'),
      row('mới', { ownerId: newOwner }),
      row('cũ đã xóa', { deletedAt: earlier }),
    ];
    await credentials().insertMany([legacy, fresh, alreadyDeleted]);
    const now = new Date('2026-12-09T00:00:00.000Z');

    const result = await retireLegacyAgentCredentials(client.db(), true, now);

    expect(result).toEqual({ retired: 1, names: ['cũ'] });
    expect(await credentials().countDocuments({})).toBe(3);
    expect(await credentials().findOne({ _id: legacy._id })).toMatchObject({
      deletedAt: now,
      status: 'DISABLED',
    });
    expect(await credentials().findOne({ _id: fresh._id })).toMatchObject({
      deletedAt: null,
      status: 'ACTIVE',
      ownerId: newOwner,
    });
    expect(
      (await credentials().findOne({ _id: alreadyDeleted._id }))?.deletedAt,
    ).toEqual(earlier);
  });

  it('chạy lại apply: không đổi gì (idempotent)', async () => {
    await credentials().insertOne(row('cũ'));
    await retireLegacyAgentCredentials(client.db(), true);
    const after = await credentials().find({}).toArray();

    const again = await retireLegacyAgentCredentials(client.db(), true);

    expect(again).toEqual({ retired: 0, names: [] });
    expect(await credentials().find({}).toArray()).toEqual(after);
  });

  it('không có dữ liệu: trả 0', async () => {
    expect(await retireLegacyAgentCredentials(client.db(), true)).toEqual({
      retired: 0,
      names: [],
    });
  });
});

describe('isLoopbackMongoUri (hàng rào chỉ chạy trên dev)', () => {
  it.each([
    'mongodb://localhost:27017/mongodb?directConnection=true',
    'mongodb://127.0.0.1:27017/app',
    'mongodb://user:p%40ss@localhost:27017,127.0.0.1:27018/app?replicaSet=rs0',
    'mongodb://[::1]:27017/app',
    'mongodb://LOCALHOST/app',
  ])('cho phép %s', (uri) => {
    expect(isLoopbackMongoUri(uri)).toBe(true);
  });

  it.each([
    'mongodb://mongo.example.com:27017/app',
    'mongodb://10.0.0.5:27017/app',
    'mongodb://localhost:27017,prod-db:27017/app',
    'mongodb+srv://cluster0.abc.mongodb.net/app',
    'mongodb://user:localhost@evil.example.com/app',
    'mongodb://localhost.evil.com:27017/app',
    '',
    'not-a-uri',
  ])('từ chối %s', (uri) => {
    expect(isLoopbackMongoUri(uri)).toBe(false);
  });
});
