// Core type definitions for Outlook Assistant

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
  contentType: string;
  size: number;
  downloadUrl?: string;
}

export interface EmailClassification {
  isActionable: boolean;
  confidence: number;
  categories: string[];
  suggestedActions: string[];
}

export interface EmailSummary {
  keyPoints: string[];
  actionItems: string[];
  summary: string;
  wordCount: number;
}

export interface ProcessedEmail {
  originalEmail: EmailData;
  classification: EmailClassification;
  summary?: EmailSummary;
  deadlines: Deadline[];
  followUpRequired: boolean;
  lastProcessed: Date;
}

export interface Deadline {
  date: Date;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  emailId: string;
  reminderScheduled: boolean;
}

export interface UserConfiguration {
  apiCredentials: {
    clientId: string;
    tenantId: string;
    scopes: string[];
  };
  preferences: {
    summaryThreshold: number; // words
    reminderIntervals: number[]; // hours
    notificationTypes: string[];
    notificationChannels: ('email' | 'push' | 'sms')[];
    minNotificationPriority: 'low' | 'medium' | 'high' | 'urgent';
    classificationSensitivity: number;
    quietHours?: {
      enabled: boolean;
      startTime: string; // HH:MM format
      endTime: string; // HH:MM format
      timezone: string;
    };
  };
  privacy: {
    localProcessingOnly: boolean;
    dataRetentionDays: number;
    encryptLocalStorage: boolean;
  };
}

export interface FollowUpItem {
  emailId: string;
  originalDate: Date;
  reminderDate: Date;
  status: 'pending' | 'reminded' | 'resolved';
  reminderCount: number;
}

// DynamoDB Item interfaces
export interface UserItem {
  userId: string;
  email: string;
  phoneNumber?: string;
  givenName: string;
  familyName: string;
  configuration: UserConfiguration;
  microsoftAccessToken?: string;
  microsoftRefreshToken?: string;
  microsoftTokenExpiry?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmailItem {
  userId: string;
  emailId: string;
  subject: string;
  sender: string;
  timestamp: string;
  classification: string;
  isActionable: boolean;
  classificationConfidence?: number;
  categories?: string[];
  suggestedActions?: string[];
  summary?: string;
  keyPoints?: string[];
  actionItems?: string[];
  wordCount?: number;
  summarizedAt?: string;
  deadlines: Deadline[];
  followUpRequired: boolean;
  processedAt: string;
  classifiedAt?: string;
  attachmentSummaries?: AttachmentProcessingResult[];
  attachmentsProcessedAt?: string;
}

export interface AttachmentProcessingResult {
  attachmentId: string;
  extractedText: string;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  confidence: number;
  processingMethod: 'textract' | 'fallback';
  wordCount: number;
}

export interface AttachmentSummary {
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  wordCount: number;
}

// API Response interfaces
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  nextToken?: string;
  count: number;
}

// Lambda Event interfaces
export interface EmailProcessorEvent {
  emailId: string;
  userId: string;
  action: 'process' | 'classify' | 'summarize' | 'extract_deadlines';
}

export interface NotificationEvent {
  id: string;
  userId: string;
  type: 'deadline_reminder' | 'follow_up_reminder' | 'classification_complete' | 'external_response_needed';
  emailId?: string;
  message: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  timestamp: string;
  emailSubject?: string;
  emailSender?: string;
  emailDate?: string;
  deadline?: Deadline;
  processedCount?: number;
  actionableCount?: number;
  nonActionableCount?: number;
}

export interface NotificationPreferences {
  notificationTypes: string[];
  notificationChannels: ('email' | 'push' | 'sms')[];
  minNotificationPriority: 'low' | 'medium' | 'high' | 'urgent';
  quietHours?: {
    enabled: boolean;
    startTime: string; // HH:MM format
    endTime: string; // HH:MM format
    timezone: string;
  };
}

export interface NotificationTemplate {
  subject: string;
  htmlTemplate: string;
  textTemplate: string;
}

export interface NotificationDeliveryResult {
  channel: 'email' | 'push' | 'sms';
  success: boolean;
  error?: string;
  timestamp: string;
}

// Authentication types
export interface AuthenticationState {
  isAuthenticated: boolean;
  user: AuthUser | null;
  isLoading: boolean;
  error: string | null;
}

export interface AuthUser {
  userId: string;
  email: string;
  givenName: string;
  familyName: string;
  accessToken: string;
  idToken: string;
  refreshToken: string;
}

export interface SignUpRequest {
  email: string;
  password: string;
  givenName: string;
  familyName: string;
}

export interface SignInRequest {
  email: string;
  password: string;
}

// Microsoft OAuth types
export interface MicrosoftOAuthCredentials {
  clientId: string;
  clientSecret: string;
  tenantId: string;
}

export interface MicrosoftTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
}

// Outlook API types
export interface OutlookEmail {
  id: string;
  subject: string;
  bodyPreview: string;
  body: {
    contentType: string;
    content: string;
  };
  from: {
    emailAddress: {
      name: string;
      address: string;
    };
  };
  toRecipients: Array<{
    emailAddress: {
      name: string;
      address: string;
    };
  }>;
  receivedDateTime: string;
  hasAttachments: boolean;
  importance: string;
  isRead: boolean;
  webLink: string;
}