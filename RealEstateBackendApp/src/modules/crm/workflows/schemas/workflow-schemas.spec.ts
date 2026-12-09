import { model, Types } from 'mongoose';
import { CustomerSchema } from '../../customers/schemas/customer.schema';
import { CareLogSchema } from '../../care-logs/schemas/care-log.schema';
import { CareLogSource } from '../../care-logs/care-log.constants';
import { UserSchema } from '../../../users/schemas/user.schema';
import { CareWorkflowSchema } from './care-workflow.schema';
import { CareWorkflowVersionSchema } from './care-workflow-version.schema';
import { CustomerWorkflowProgressSchema } from './customer-workflow-progress.schema';
import {
  WorkflowStatus,
  WorkflowVersionStatus,
  WorkflowVisitedDelivery,
  WorkflowVisitedKind,
} from '../workflow.constants';

const Workflow = model('WorkflowSchemaSpec', CareWorkflowSchema);
const Version = model('WorkflowVersionSchemaSpec', CareWorkflowVersionSchema);
const Progress = model(
  'WorkflowProgressSchemaSpec',
  CustomerWorkflowProgressSchema,
);
const Customer = model('WorkflowCustomerSchemaSpec', CustomerSchema);
const User = model('WorkflowUserSchemaSpec', UserSchema);
const CareLog = model('WorkflowCareLogSchemaSpec', CareLogSchema);

const oid = () => new Types.ObjectId();
const indexKeys = (schema: {
  indexes(): [Record<string, unknown>, unknown][];
}) => schema.indexes().map(([key]) => Object.keys(key).join(','));

describe('schema workflow CSKH (W1)', () => {
  describe('care_workflows', () => {
    it('mặc định DRAFT, chưa có bản công bố, bộ đếm bản bằng 0', async () => {
      const doc = new Workflow({ name: 'Simona', ownerId: oid() });
      await expect(doc.validate()).resolves.toBeUndefined();
      expect(doc.status).toBe(WorkflowStatus.DRAFT);
      expect(doc.currentVersion).toBeNull();
      expect(doc.lastVersion).toBe(0);
      expect(doc.archivedAt).toBeNull();
    });

    it('bắt buộc có tên và chủ sở hữu, từ chối trạng thái lạ', async () => {
      await expect(new Workflow({ ownerId: oid() }).validate()).rejects.toThrow(
        /name/,
      );
      await expect(new Workflow({ name: 'A' }).validate()).rejects.toThrow(
        /ownerId/,
      );
      await expect(
        new Workflow({ name: 'A', ownerId: oid(), status: 'X' }).validate(),
      ).rejects.toThrow(/status/);
    });

    it('có index theo chủ sở hữu và trạng thái', () => {
      expect(indexKeys(CareWorkflowSchema)).toContain(
        'ownerId,status,updatedAt',
      );
    });
  });

  describe('care_workflow_versions', () => {
    const base = () => ({
      workflowId: oid(),
      version: 1,
      startNode: 'N01',
      createdBy: oid(),
      source: { fileName: 'a.json', sha256: 'abc', sizeBytes: 10 },
    });

    it('mặc định DRAFT, chưa công bố, giữ nguyên đồ thị Mixed', async () => {
      const doc = new Version({
        ...base(),
        nodes: [{ code: 'N01', title: 'A', kind: 'END' }],
        edges: [],
      });
      await expect(doc.validate()).resolves.toBeUndefined();
      expect(doc.status).toBe(WorkflowVersionStatus.DRAFT);
      expect(doc.publishedAt).toBeNull();
      expect(doc.nodes[0].code).toBe('N01');
      expect(doc.warnings).toEqual([]);
    });

    it('số bản phải từ 1 trở lên và có nguồn file', async () => {
      await expect(
        new Version({ ...base(), version: 0 }).validate(),
      ).rejects.toThrow(/version/);
      await expect(
        new Version({ ...base(), source: undefined }).validate(),
      ).rejects.toThrow(/source/);
    });

    it('có index unique (workflowId, version)', () => {
      const found = CareWorkflowVersionSchema.indexes().find(
        ([key]) => Object.keys(key).join(',') === 'workflowId,version',
      );
      expect(found?.[1]).toMatchObject({ unique: true });
    });
  });

  describe('customer_workflow_progress', () => {
    it('dòng mới đang mở: chưa kết thúc, visited rỗng', async () => {
      const doc = new Progress({
        customerId: oid(),
        workflowId: oid(),
        version: 1,
        assignedBy: oid(),
        currentNode: 'N01',
      });
      await expect(doc.validate()).resolves.toBeUndefined();
      expect(doc.endedAt).toBeNull();
      expect(doc.endedReason).toBeNull();
      expect(doc.visited).toHaveLength(0);
    });

    it('một lần đi qua nút có mặc định an toàn và từ chối kind lạ', async () => {
      const entry = {
        nodeCode: 'N01',
        at: new Date(),
        kind: WorkflowVisitedKind.REMINDER,
        delivery: WorkflowVisitedDelivery.NOTIFIED,
      };
      const ok = new Progress({
        customerId: oid(),
        workflowId: oid(),
        version: 1,
        assignedBy: oid(),
        currentNode: 'N01',
        visited: [entry],
      });
      await expect(ok.validate()).resolves.toBeUndefined();
      expect(ok.visited[0]).toMatchObject({
        text: '',
        conditionCode: null,
        careLogId: null,
        tokenName: null,
      });
      const bad = new Progress({
        customerId: oid(),
        workflowId: oid(),
        version: 1,
        assignedBy: oid(),
        currentNode: 'N01',
        visited: [{ ...entry, kind: 'LẠ' }],
      });
      await expect(bad.validate()).rejects.toThrow(/kind/);
    });

    it('index unique một phần cho dòng đang mở của mỗi khách', () => {
      const found = CustomerWorkflowProgressSchema.indexes().find(
        ([key]) => Object.keys(key).join(',') === 'customerId',
      );
      expect(found?.[1]).toMatchObject({
        unique: true,
        partialFilterExpression: { endedAt: null },
      });
    });
  });

  describe('trường thêm vào bảng cũ (tương thích ngược)', () => {
    it('khách cũ không có agentCare: đọc ra undefined, không ghi thêm gì', () => {
      const customer = new Customer({ fullName: 'A' });
      expect(customer.agentCare).toBeUndefined();
      expect(customer.toObject()).not.toHaveProperty('agentCare');
    });

    it('agentCare khi bật có đủ mặc định, autoSend tắt', async () => {
      const customer = new Customer({
        fullName: 'A',
        agentCare: { enabled: true },
      });
      expect(customer.agentCare).toMatchObject({
        enabled: true,
        workflowId: null,
        version: null,
        autoSend: false,
      });
    });

    it('có index một phần để lọc khách đang được AI theo dõi', () => {
      const found = CustomerSchema.indexes().find(
        ([key]) => 'agentCare.enabled' in key,
      );
      expect(found?.[1]).toMatchObject({
        partialFilterExpression: { 'agentCare.enabled': true },
      });
    });

    it('user mới mặc định agentAutoCare = false', () => {
      const user = new User({});
      expect(user.agentAutoCare).toBe(false);
    });

    it('nhật ký chăm sóc nhận nguồn AGENT_NOTICE và workflowRef, nhật ký cũ có workflowRef null', () => {
      const old = new CareLog({});
      expect(old.workflowRef ?? null).toBeNull();
      const ref = { workflowId: oid(), version: 2, nodeCode: 'N05' };
      const log = new CareLog({
        source: CareLogSource.AGENT_NOTICE,
        workflowRef: ref,
      });
      expect(log.source).toBe(CareLogSource.AGENT_NOTICE);
      expect(log.workflowRef).toMatchObject({ version: 2, nodeCode: 'N05' });
    });
  });
});
