/**
 * Data encryption and cleanup policies for Outlook Assistant
 * Implements requirements 6.1, 6.3, 6.4 for data security and privacy
 */

export interface DataRetentionPolicy {
  emailRetentionDays: number;
  attachmentRetentionDays: number;
  userDataRetentionDays: number;
  cleanupSchedule: string; // Cron expression
  enableAutomaticCleanup: boolean;
}

export interface EncryptionPolicy {
  encryptionAtRest: boolean;
  encryptionInTransit: boolean;
  keyRotationDays: number;
  encryptionAlgorithm: string;
}

export interface PrivacyPolicy {
  minimizeDataCollection: boolean;
  anonymizeProcessingLogs: boolean;
  enableDataExport: boolean;
  enableDataDeletion: boolean;
  consentRequired: boolean;
}

/**
 * Default data retention policy
 */
export const defaultDataRetentionPolicy: DataRetentionPolicy = {
  emailRetentionDays: 90,
  attachmentRetentionDays: 30,
  userDataRetentionDays: 365,
  cleanupSchedule: '0 2 * * 0', // Weekly on Sunday at 2 AM
  enableAutomaticCleanup: true,
};

/**
 * Default encryption policy
 */
export const defaultEncryptionPolicy: EncryptionPolicy = {
  encryptionAtRest: true,
  encryptionInTransit: true,
  keyRotationDays: 90,
  encryptionAlgorithm: 'AES-256',
};

/**
 * Default privacy policy
 */
export const defaultPrivacyPolicy: PrivacyPolicy = {
  minimizeDataCollection: true,
  anonymizeProcessingLogs: true,
  enableDataExport: true,
  enableDataDeletion: true,
  consentRequired: true,
};

/**
 * Data classification levels
 */
export enum DataClassification {
  PUBLIC = 'public',
  INTERNAL = 'internal',
  CONFIDENTIAL = 'confidential',
  RESTRICTED = 'restricted',
}

/**
 * Data handling rules based on classification
 */
export const dataHandlingRules: Record<DataClassification, {
  encryptionRequired: boolean;
  accessLoggingRequired: boolean;
  retentionDays: number;
  allowCrossRegion: boolean;
}> = {
  [DataClassification.PUBLIC]: {
    encryptionRequired: false,
    accessLoggingRequired: false,
    retentionDays: 365,
    allowCrossRegion: true,
  },
  [DataClassification.INTERNAL]: {
    encryptionRequired: true,
    accessLoggingRequired: true,
    retentionDays: 180,
    allowCrossRegion: true,
  },
  [DataClassification.CONFIDENTIAL]: {
    encryptionRequired: true,
    accessLoggingRequired: true,
    retentionDays: 90,
    allowCrossRegion: false,
  },
  [DataClassification.RESTRICTED]: {
    encryptionRequired: true,
    accessLoggingRequired: true,
    retentionDays: 30,
    allowCrossRegion: false,
  },
};

/**
 * Email data classification based on content
 */
export function classifyEmailData(emailContent: string, attachments: any[]): DataClassification {
  // Simple classification logic - in production, this would be more sophisticated
  const confidentialKeywords = [
    'confidential', 'private', 'secret', 'internal only',
    'ssn', 'social security', 'credit card', 'password',
    'api key', 'token', 'credentials'
  ];

  const restrictedKeywords = [
    'classified', 'top secret', 'restricted',
    'legal privilege', 'attorney-client'
  ];

  const content = emailContent.toLowerCase();

  if (restrictedKeywords.some(keyword => content.includes(keyword))) {
    return DataClassification.RESTRICTED;
  }

  if (confidentialKeywords.some(keyword => content.includes(keyword))) {
    return DataClassification.CONFIDENTIAL;
  }

  // Check for sensitive attachments
  const hasSensitiveAttachments = attachments.some(attachment => {
    const fileName = attachment.name?.toLowerCase() || '';
    return fileName.includes('confidential') || 
           fileName.includes('private') ||
           fileName.includes('secret');
  });

  if (hasSensitiveAttachments) {
    return DataClassification.CONFIDENTIAL;
  }

  return DataClassification.INTERNAL;
}

/**
 * Get retention period based on data classification
 */
export function getRetentionPeriod(classification: DataClassification): number {
  return dataHandlingRules[classification].retentionDays;
}

/**
 * Check if encryption is required for data classification
 */
export function isEncryptionRequired(classification: DataClassification): boolean {
  return dataHandlingRules[classification].encryptionRequired;
}

/**
 * Check if access logging is required for data classification
 */
export function isAccessLoggingRequired(classification: DataClassification): boolean {
  return dataHandlingRules[classification].accessLoggingRequired;
}

/**
 * Validate data retention policy
 */
export function validateDataRetentionPolicy(policy: DataRetentionPolicy): string[] {
  const errors: string[] = [];

  if (policy.emailRetentionDays < 1 || policy.emailRetentionDays > 2555) { // Max ~7 years
    errors.push('Email retention days must be between 1 and 2555');
  }

  if (policy.attachmentRetentionDays < 1 || policy.attachmentRetentionDays > 365) {
    errors.push('Attachment retention days must be between 1 and 365');
  }

  if (policy.userDataRetentionDays < 30 || policy.userDataRetentionDays > 2555) {
    errors.push('User data retention days must be between 30 and 2555');
  }

  // Validate cron expression format (basic validation)
  const cronRegex = /^(\*|[0-5]?\d) (\*|[01]?\d|2[0-3]) (\*|[01]?\d|[12]\d|3[01]) (\*|[01]?\d) (\*|[0-6])$/;
  if (!cronRegex.test(policy.cleanupSchedule)) {
    errors.push('Invalid cron expression format for cleanup schedule');
  }

  return errors;
}

/**
 * Validate encryption policy
 */
export function validateEncryptionPolicy(policy: EncryptionPolicy): string[] {
  const errors: string[] = [];

  if (policy.keyRotationDays < 30 || policy.keyRotationDays > 365) {
    errors.push('Key rotation days must be between 30 and 365');
  }

  const supportedAlgorithms = ['AES-256', 'AES-128', 'ChaCha20-Poly1305'];
  if (!supportedAlgorithms.includes(policy.encryptionAlgorithm)) {
    errors.push(`Encryption algorithm must be one of: ${supportedAlgorithms.join(', ')}`);
  }

  return errors;
}

/**
 * Generate data handling summary for audit purposes
 */
export function generateDataHandlingSummary(
  classification: DataClassification,
  retentionPolicy: DataRetentionPolicy,
  encryptionPolicy: EncryptionPolicy
): {
  classification: DataClassification;
  encryptionEnabled: boolean;
  retentionDays: number;
  automaticCleanup: boolean;
  complianceNotes: string[];
} {
  const rules = dataHandlingRules[classification];
  const complianceNotes: string[] = [];

  if (rules.encryptionRequired && !encryptionPolicy.encryptionAtRest) {
    complianceNotes.push('WARNING: Encryption at rest is required but not enabled');
  }

  if (rules.accessLoggingRequired) {
    complianceNotes.push('Access logging is required for this data classification');
  }

  if (!rules.allowCrossRegion) {
    complianceNotes.push('Cross-region data transfer is not allowed for this classification');
  }

  return {
    classification,
    encryptionEnabled: encryptionPolicy.encryptionAtRest,
    retentionDays: Math.min(rules.retentionDays, retentionPolicy.emailRetentionDays),
    automaticCleanup: retentionPolicy.enableAutomaticCleanup,
    complianceNotes,
  };
}