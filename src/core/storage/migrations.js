export const CURRENT_SCHEMA_VERSION = 3;

/**
 * Migrates stored settings from v0.2/v0.3 (no schemaVersion or schemaVersion: 1) to current schema.
 */
export function migrateSettings(raw = {}, defaults = {}) {
  if (!raw || typeof raw !== 'object') {
    return { ...defaults, verboseDiagnostics: false, schemaVersion: CURRENT_SCHEMA_VERSION };
  }
  const version = Number(raw.schemaVersion) || 0;
  let next = { ...defaults, ...raw };

  // v0.2 -> v0.3: legacy key renames and defaults
  if (version < 1) {
    if (next.deliveryMode && !raw.defaultDeliveryMode) {
      next.defaultDeliveryMode = next.deliveryMode;
    }
    if (typeof next.includeTools === 'boolean' && raw.includeToolAndSystem === undefined) {
      next.includeToolAndSystem = next.includeTools;
    }
    if (next.onboardingComplete && raw.onboardingDismissed === undefined) {
      next.onboardingDismissed = Boolean(next.onboardingComplete);
    }
    delete next.deliveryMode;
    delete next.includeTools;
    delete next.onboardingComplete;
  }

  // v0.3 -> v0.4+: ensure verboseDiagnostics, strictVerification, and schemaVersion exist
  if (version < 2) {
    if (typeof next.verboseDiagnostics !== 'boolean') {
      next.verboseDiagnostics = false;
    }
  }
  if (typeof next.strictVerification !== 'boolean') {
    next.strictVerification = true;
  }
  // v0.5 -> v0.6: ensure theme preference ('system' | 'dark' | 'light')
  if (version < 3 || !['system', 'dark', 'light'].includes(next.theme)) {
    next.theme = ['system', 'dark', 'light'].includes(raw.theme) ? raw.theme : 'system';
  }
  next.schemaVersion = CURRENT_SCHEMA_VERSION;

  return next;
}

/**
 * Migrates stored handoff metadata record from v0.2/v0.3 to current schema.
 */
export function migrateHandoffRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const version = Number(raw.schemaVersion) || 0;
  const next = { ...raw };
  if (version < 1) {
    if (next.destination && !next.destinationProvider) {
      next.destinationProvider = next.destination;
      delete next.destination;
    }
    if (next.source && !next.sourceProvider) {
      next.sourceProvider = next.source;
      delete next.source;
    }
    if (typeof next.isComplete === 'boolean' && !next.completeness) {
      next.completeness = next.isComplete ? 'COMPLETE' : 'PARTIAL';
    }
  }
  if (version < 2) {
    next.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  return next;
}
