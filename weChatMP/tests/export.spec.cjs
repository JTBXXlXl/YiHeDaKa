const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  EXPORT_POLL_MS,
  canCancelExport,
  canDownloadExport,
  defaultFieldsForType,
  exportTypesForScope,
  fieldsRequireSensitiveConfirm,
  formatExportProgress,
  formatExportStatus,
  isTerminalExportStatus,
  mapExportError,
  resolveExportDownloadUrl,
  shouldPollExportJobs,
  validateCreateExportInput,
  validateExportRange,
} = require('../.test-build/services/export.js');
const { AppError } = require('../.test-build/services/http.js');

describe('M5-FE-04 export helpers', () => {
  it('limits types by scope and defaults fields without masked phone', () => {
    assert.deepEqual(exportTypesForScope('GROUP'), ['ACTIVITY', 'GROUP_COMPLETION']);
    assert.deepEqual(exportTypesForScope('ACTIVITY'), ['MEMBER', 'DATE', 'RECORD']);
    assert.ok(!defaultFieldsForType('MEMBER').includes('PHONE_MASKED'));
    assert.ok(!defaultFieldsForType('RECORD').includes('PHONE_MASKED'));
    assert.ok(defaultFieldsForType('GROUP_COMPLETION').includes('VALID_SUBMISSION_COUNT'));
    assert.ok(!defaultFieldsForType('GROUP_COMPLETION').includes('NICKNAME'));
    assert.equal(fieldsRequireSensitiveConfirm(['NICKNAME', 'PHONE_MASKED']), true);
    assert.equal(fieldsRequireSensitiveConfirm(['NICKNAME']), false);
  });

  it('validates range, scope and sensitive confirm before create', () => {
    assert.equal(validateExportRange('2026-11-01', '2026-11-16'), '');
    assert.match(validateExportRange('2025-01-01', '2026-12-31'), /366/);
    assert.match(
      validateCreateExportInput(
        {
          activityId: 'a1',
          exportType: 'MEMBER',
          from: '2026-11-01',
          to: '2026-11-10',
          fields: [],
        },
        'ACTIVITY',
      ),
      /字段/,
    );
    assert.match(
      validateCreateExportInput(
        {
          activityId: 'a1',
          exportType: 'MEMBER',
          from: '2026-11-01',
          to: '2026-11-10',
          fields: ['NICKNAME', 'PHONE_MASKED'],
        },
        'ACTIVITY',
      ),
      /二次确认/,
    );
    assert.equal(
      validateCreateExportInput(
        {
          activityId: 'a1',
          exportType: 'MEMBER',
          from: '2026-11-01',
          to: '2026-11-10',
          fields: ['NICKNAME', 'PHONE_MASKED'],
          sensitiveConfirmed: true,
        },
        'ACTIVITY',
      ),
      '',
    );
    assert.match(
      validateCreateExportInput(
        {
          groupId: 'g1',
          exportType: 'MEMBER',
          from: '2026-11-01',
          to: '2026-11-10',
          fields: ['NICKNAME'],
        },
        'GROUP',
      ),
      /不支持/,
    );
    assert.equal(
      validateCreateExportInput(
        {
          groupId: 'g1',
          exportType: 'GROUP_COMPLETION',
          scopeType: 'GROUP',
          periodType: 'WEEK',
          from: '2026-11-01',
          to: '2026-11-10',
          fields: ['FROM', 'TO', 'VALID_SUBMISSION_COUNT'],
        },
        'GROUP',
      ),
      '',
    );
    assert.match(
      validateCreateExportInput(
        {
          groupId: 'g1',
          exportType: 'GROUP_COMPLETION',
          scopeType: 'TASK',
          periodType: 'DAY',
          from: '2026-11-01',
          to: '2026-11-10',
          fields: ['FROM', 'TO'],
        },
        'GROUP',
      ),
      /scopeId/,
    );
  });

  it('gates cancel/download/poll and maps errors', () => {
    assert.equal(EXPORT_POLL_MS >= 5000 && EXPORT_POLL_MS <= 10000, true);
    assert.equal(canCancelExport('PENDING'), true);
    assert.equal(canCancelExport('SUCCEEDED'), false);
    assert.equal(canDownloadExport('SUCCEEDED'), true);
    assert.equal(canDownloadExport('EXPIRED'), false);
    assert.equal(isTerminalExportStatus('EXPIRED'), true);
    assert.equal(shouldPollExportJobs([{ status: 'PROCESSING' }]), true);
    assert.equal(shouldPollExportJobs([{ status: 'SUCCEEDED' }, { status: 'FAILED' }]), false);
    assert.match(formatExportStatus('EXPIRED'), /过期/);
    assert.match(
      formatExportProgress({
        id: '1',
        status: 'PROCESSING',
        progress: 40,
        rowCount: null,
        expiresAt: null,
        errorCode: null,
        createdAt: '',
        finishedAt: null,
      }),
      /40%/,
    );
    assert.match(mapExportError(new AppError('x', 'FORBIDDEN')), /敏感|二次/);
    assert.match(mapExportError(new AppError('文件已过期', 'CONFLICT')), /过期/);
    assert.match(mapExportError(new AppError('x', 'RESOURCE_NOT_FOUND')), /权限/);
    assert.match(
      resolveExportDownloadUrl('/api/v1/export-jobs/local/abc?token=xyz'),
      /^https?:\/\/.+\/api\/v1\/export-jobs\/local\/abc\?token=xyz$/,
    );
    assert.equal(
      resolveExportDownloadUrl('https://cos.example/obj?sign=1'),
      'https://cos.example/obj?sign=1',
    );
  });
});
