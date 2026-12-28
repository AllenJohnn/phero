import { describe, it, expect } from 'vitest';
import { migrateSettings, migrateHandoffRecord, CURRENT_SCHEMA_VERSION } from '../../src/core/storage/migrations.js';

describe('Schema version migrations (v0.2 / v0.3 -> v0.4+)', () => {
  it('migrates v0.2 settings keys and stamps current schemaVersion', () => {
    const migrated = migrateSettings({
      deliveryMode: 'text',
      includeTools: true,
      onboardingComplete: true
    });
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.defaultDeliveryMode).toBe('text');
    expect(migrated.includeToolAndSystem).toBe(true);
    expect(migrated.onboardingDismissed).toBe(true);
    expect(migrated.verboseDiagnostics).toBe(false);
    expect(migrated.theme).toBe('system');
    expect(migrated.deliveryMode).toBeUndefined();
    expect(migrated.includeTools).toBeUndefined();
  });

  it('migrates v0.3 settings preserving user choices', () => {
    const migrated = migrateSettings({
      schemaVersion: 1,
      defaultDeliveryMode: 'file',
      includeToolAndSystem: true,
      partSizeBytes: 512 * 1024
    });
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.defaultDeliveryMode).toBe('file');
    expect(migrated.includeToolAndSystem).toBe(true);
    expect(migrated.partSizeBytes).toBe(512 * 1024);
    expect(migrated.verboseDiagnostics).toBe(false);
  });

  it('migrates legacy v0.2 handoff records', () => {
    const migrated = migrateHandoffRecord({
      handoffId: 'h-legacy',
      source: 'chatgpt',
      destination: 'claude',
      isComplete: false
    });
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.sourceProvider).toBe('chatgpt');
    expect(migrated.destinationProvider).toBe('claude');
    expect(migrated.completeness).toBe('PARTIAL');
  });
});
