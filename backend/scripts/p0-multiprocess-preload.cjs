// Test-only checkpoints in real child processes. Never changes business results.
require('reflect-metadata');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const target = new URL(process.env.DATABASE_URL || 'http://invalid');
if (
  process.env.QA_MULTIPROCESS !== '1' ||
  target.hostname !== '127.0.0.1' ||
  !/^\/easyhe_mp_[a-f0-9]{8}$/.test(target.pathname)
)
  throw new Error('Multiprocess preload requires an isolated loopback test database');

const mode = process.env.QA_MP_FAULT || 'observe';
const selected = process.env.QA_MP_TARGET;
const send = (value) => {
  if (process.connected) process.send({ ...value, pid: process.pid });
};
async function checkpoint(stage, fields) {
  send({ type: 'checkpoint', stage, ...fields });
  // Keep the actual Worker/transaction/lock alive until the parent terminates us.
  await new Promise(() => {});
}
const load = (file) => require(path.join(root, 'dist/src', file));
const { StorageGateway } = load('modules/file/storage.gateway.js');
const put = StorageGateway.prototype.putExport;
StorageGateway.prototype.putExport = async function (id, source, attemptId) {
  const key = await put.call(this, id, source, attemptId);
  if (mode === 'export-uploaded' && id === selected)
    await checkpoint('export-uploaded', { id, objectKey: key });
  return key;
};
const { ExportWorker } = load('modules/export/export.worker.js');
const exportProcess = ExportWorker.prototype.process;
ExportWorker.prototype.process = async function (job) {
  const result = await exportProcess.call(this, job);
  if (mode === 'export-committed' && job.data.id === selected)
    await checkpoint('export-committed', { id: job.data.id });
  return result;
};
const { OutboxRelayService } = load('infrastructure/outbox/outbox-relay.service.js');
const publish = OutboxRelayService.prototype.publish;
OutboxRelayService.prototype.publish = async function (event) {
  if (mode === 'outbox-claimed' && event.id === selected)
    await checkpoint('outbox-claimed', { eventId: event.id });
  return publish.call(this, event);
};
const { EventHandlerRegistry } = load('infrastructure/outbox/event-handler.registry.js');
const dispatch = EventHandlerRegistry.prototype.dispatch;
EventHandlerRegistry.prototype.dispatch = async function (event, tx) {
  const result = await dispatch.call(this, event, tx);
  if (mode === 'outbox-uncommitted' && event.eventId === selected)
    await checkpoint('outbox-uncommitted', { eventId: event.eventId });
  return result;
};
const { DomainEventProcessor } = load('infrastructure/outbox/domain-event.processor.js');
const processEvent = DomainEventProcessor.prototype.process;
DomainEventProcessor.prototype.process = async function (job) {
  const result = await processEvent.call(this, job);
  if (job.data.eventId === selected) {
    send({ type: 'domain-result', eventId: selected, duplicate: result.duplicate });
    if (mode === 'outbox-committed') await checkpoint('outbox-committed', { eventId: selected });
  }
  return result;
};
