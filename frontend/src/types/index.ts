// Email-related types
export interface Email {
  id: string;
  subject: string;
  body: string;
  sender: string;
  recipients: string[];
  timestamp: string;
  classification?: Classification;
  summary?: Summary;
  deadlines?: Deadline[];
  attachments?: Attachment[];
  isRead: boolean;
  isArchived: boolean;
}

export interface EmailInput {
  subject: string;
  body: string;
  sender: string;
  recipients: string[];
  timestamp: string;
  attachments?: AttachmentInput[];
}

export interface EmailData {
  id: string;
  subject: string;
  body: string;
  sender: string;
  recipients: string[];
  timestamp: Date;
  attachments: AttachmentInfo[];
}

export interface AttachmentInfo {
  id: string;
  name: string;
  size: number;
  contentType: string;
  url?: string;
}

export interface Attachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  url: string;
}

export interface AttachmentInput {
  filename: string;
  contentType: string;
  content: string; // base64 encoded
}

export interface ProcessedAttachment extends Attachment {
  extractedText?: string;
  summary?: Summary;
  processingStatus: 'processing' | 'completed' | 'failed';
  processingTimestamp: string;
}

export interface Classification {
  isActionable: boolean;
  confidence: number;
  categories: string[];
  suggestedActions: string[];
  timestamp: string;
}

export interface EmailClassification {
  isActionable: boolean;
  confidence: number;
  categories: string[];
  suggestedActions: string[];
}

export interface Summary {
  keyPoints: string[];
  actionItems: string[];
  summary: string;
  wordCount: number;
  timestamp: string;
}

export interface EmailSummary {
  keyPoints: string[];
  actionItems: string[];
  summary: string;
  wordCount: number;
}

export interface Deadline {
  id: string;
  date: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  emailId: string;
  reminderScheduled: boolean;
  status: 'pending' | 'reminded' | 'completed' | 'overdue';
}

export interface FollowUp {
  id: string;
  emailId: string;
  type: 'internal' | 'external';
  originalDate: string;
  reminderDate: string;
  status: 'pending' | 'reminded' | 'resolved';
  reminderCount: number;
  description: string;
}

export interface Notification {
  id: string;
  type: 'deadline' | 'followup' | 'classification' | 'summary';
  title: string;
  message: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  isRead: boolean;
  timestamp: string;
}

export interface NotificationPreferences {
  emailNotifications: boolean;
  pushNotifications: boolean;
  deadlineReminders: boolean;
  followupReminders: boolean;
  classificationAlerts: boolean;
  summaryNotifications: boolean;
  reminderIntervals: number[];
  quietHours: {
    enabled: boolean;
    startTime: string;
    endTime: string;
  };
}

export interface ProcessedEmail {
  id: string;
  subject: string;
  body: string;
  sender: string;
  recipients: string[];
  timestamp: string;
  classification: Classification;
  summary?: Summary;
  deadlines: Deadline[];
  attachments: ProcessedAttachment[];
  isRead: boolean;
  isArchived: boolean;
  processingStatus: 'processing' | 'completed' | 'failed';
  processingTimestamp: string;
}

// User and Auth types
export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  timezone: string;
  preferences: NotificationPreferences;
  microsoftTokens?: {
    accessToken: string;
    refreshToken: string;
    expiresAt: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface UserInput {
  firstName: string;
  lastName: string;
  timezone: string;
  preferences: NotificationPreferences;
}

export interface UserSettings {
  notifications: {
    emailNotifications: boolean;
    pushNotifications: boolean;
    deadlineReminders: boolean;
    followUpReminders: boolean;
  };
  processing: {
    summaryThreshold: number;
    classificationSensitivity: number;
    reminderInterval: number;
    followUpInterval: number;
  };
  privacy: {
    localProcessingOnly: boolean;
    dataRetentionDays: number;
    encryptLocalStorage: boolean;
  };
}

// API Response types
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}