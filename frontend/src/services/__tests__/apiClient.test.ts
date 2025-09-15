import { get, post, put, del } from '@aws-amplify/api';
import { apiClient, ApiClient } from '../apiClient';
import { EmailInput, NotificationPreferences } from '../../types';

// Mock AWS Amplify API
jest.mock('@aws-amplify/api', () => ({
  get: jest.fn(() => ({ response: Promise.resolve({ body: { json: () => Promise.resolve({}) } }) })),
  post: jest.fn(() => ({ response: Promise.resolve({ body: { json: () => Promise.resolve({}) } }) })),
  put: jest.fn(() => ({ response: Promise.resolve({ body: { json: () => Promise.resolve({}) } }) })),
  del: jest.fn(() => ({ response: Promise.resolve({ body: { json: () => Promise.resolve({}) } }) })),
}));

import { get, post, put, del } from '@aws-amplify/api';
const mockGet = get as jest.MockedFunction<typeof get>;
const mockPost = post as jest.MockedFunction<typeof post>;
const mockPut = put as jest.MockedFunction<typeof put>;
const mockDel = del as jest.MockedFunction<typeof del>;

describe('ApiClient', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Email endpoints', () => {
    it('should get emails with pagination', async () => {
      const mockResponse = {
        emails: [
          {
            id: '1',
            subject: 'Test Email',
            body: 'Test content',
            sender: 'test@example.com',
            recipients: ['user@example.com'],
            timestamp: '2023-01-01T00:00:00Z',
          },
        ],
        total: 1,
        hasMore: false,
      };

      mockAPI.get.mockResolvedValue(mockResponse);

      const result = await apiClient.getEmails({ limit: 10, offset: 0 });

      expect(mockAPI.get).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/emails',
        {
          headers: { 'Content-Type': 'application/json' },
          queryStringParameters: { limit: 10, offset: 0 },
        }
      );

      expect(result.data).toEqual(mockResponse);
      expect(result.error).toBeUndefined();
    });

    it('should process new email', async () => {
      const emailInput: EmailInput = {
        subject: 'New Email',
        body: 'Email content',
        sender: 'sender@example.com',
        recipients: ['recipient@example.com'],
        timestamp: '2023-01-01T00:00:00Z',
      };

      const mockResponse = {
        id: '123',
        ...emailInput,
        classification: { isActionable: true, confidence: 0.9 },
      };

      mockAPI.post.mockResolvedValue(mockResponse);

      const result = await apiClient.processEmail(emailInput);

      expect(mockAPI.post).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/emails',
        {
          headers: { 'Content-Type': 'application/json' },
          body: emailInput,
        }
      );

      expect(result.data).toEqual(mockResponse);
      expect(result.error).toBeUndefined();
    });

    it('should handle API errors gracefully', async () => {
      const error = new Error('Network error');
      error.response = {
        data: {
          message: 'Invalid request',
          details: { field: 'subject is required' },
        },
      };

      mockAPI.get.mockRejectedValue(error);

      const result = await apiClient.getEmails();

      expect(result.data).toBeUndefined();
      expect(result.error).toEqual({
        message: 'Invalid request',
        details: { field: 'subject is required' },
      });
    });
  });

  describe('Classification endpoints', () => {
    it('should classify email content', async () => {
      const mockResponse = {
        isActionable: true,
        confidence: 0.85,
        categories: ['work', 'urgent'],
        suggestedActions: ['respond', 'schedule'],
      };

      mockAPI.post.mockResolvedValue(mockResponse);

      const result = await apiClient.classifyContent('Please respond urgently', 'Urgent Request');

      expect(mockAPI.post).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/classify',
        {
          headers: { 'Content-Type': 'application/json' },
          body: { content: 'Please respond urgently', subject: 'Urgent Request' },
        }
      );

      expect(result.data).toEqual(mockResponse);
    });

    it('should classify specific email by ID', async () => {
      const mockResponse = {
        isActionable: false,
        confidence: 0.92,
        categories: ['newsletter'],
        suggestedActions: [],
      };

      mockAPI.post.mockResolvedValue(mockResponse);

      const result = await apiClient.classifyEmail('email-123');

      expect(mockAPI.post).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/classify/email-123',
        {
          headers: { 'Content-Type': 'application/json' },
        }
      );

      expect(result.data).toEqual(mockResponse);
    });
  });

  describe('Summarization endpoints', () => {
    it('should summarize email content', async () => {
      const mockResponse = {
        keyPoints: ['Meeting scheduled', 'Action required'],
        actionItems: ['Prepare presentation', 'Send agenda'],
        summary: 'Meeting scheduled for next week with action items',
        wordCount: 150,
      };

      mockAPI.post.mockResolvedValue(mockResponse);

      const result = await apiClient.summarizeContent('Long email content...', 100);

      expect(mockAPI.post).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/summarize',
        {
          headers: { 'Content-Type': 'application/json' },
          body: { content: 'Long email content...', maxLength: 100 },
        }
      );

      expect(result.data).toEqual(mockResponse);
    });
  });

  describe('Notification endpoints', () => {
    it('should get user notifications', async () => {
      const mockResponse = {
        notifications: [
          {
            id: '1',
            type: 'deadline',
            title: 'Deadline Reminder',
            message: 'Project due tomorrow',
            priority: 'high',
            isRead: false,
            timestamp: '2023-01-01T00:00:00Z',
          },
        ],
      };

      mockAPI.get.mockResolvedValue(mockResponse);

      const result = await apiClient.getNotifications(true);

      expect(mockAPI.get).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/notifications',
        {
          headers: { 'Content-Type': 'application/json' },
          queryStringParameters: { unread: true },
        }
      );

      expect(result.data).toEqual(mockResponse);
    });

    it('should update notification preferences', async () => {
      const preferences: NotificationPreferences = {
        emailNotifications: true,
        pushNotifications: false,
        deadlineReminders: true,
        followupReminders: true,
        classificationAlerts: false,
        summaryNotifications: true,
        reminderIntervals: [24, 48],
        quietHours: {
          enabled: true,
          startTime: '22:00',
          endTime: '08:00',
        },
      };

      mockAPI.put.mockResolvedValue(preferences);

      const result = await apiClient.updateNotificationPreferences(preferences);

      expect(mockAPI.put).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/notifications/preferences',
        {
          headers: { 'Content-Type': 'application/json' },
          body: preferences,
        }
      );

      expect(result.data).toEqual(preferences);
    });
  });

  describe('Attachment processing', () => {
    it('should process file attachment', async () => {
      const mockFile = new File(['test content'], 'test.pdf', { type: 'application/pdf' });
      const mockResponse = {
        id: 'attachment-123',
        filename: 'test.pdf',
        contentType: 'application/pdf',
        size: 1024,
        extractedText: 'Extracted text content',
      };

      mockAPI.post.mockResolvedValue(mockResponse);

      const result = await apiClient.processAttachment(mockFile, 'email-123');

      expect(mockAPI.post).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/attachments',
        expect.objectContaining({
          headers: {},
          body: expect.any(FormData),
        })
      );

      expect(result.data).toEqual(mockResponse);
    });
  });

  describe('Retry mechanism', () => {
    it('should retry failed requests', async () => {
      const mockError = new Error('Network timeout');
      const mockSuccess = { data: 'success' };

      mockAPI.get
        .mockRejectedValueOnce(mockError)
        .mockRejectedValueOnce(mockError)
        .mockResolvedValueOnce(mockSuccess);

      const result = await apiClient.retryRequest(
        () => apiClient.getEmails(),
        3,
        100
      );

      expect(mockAPI.get).toHaveBeenCalledTimes(3);
      expect(result.data).toEqual(mockSuccess);
    });

    it('should not retry client errors (4xx)', async () => {
      const error = new Error('Bad Request');
      error.response = {
        data: { message: '400 Bad Request' },
      };

      mockAPI.get.mockRejectedValue(error);

      const result = await apiClient.retryRequest(
        () => apiClient.getEmails(),
        3,
        100
      );

      expect(mockAPI.get).toHaveBeenCalledTimes(1);
      expect(result.error?.message).toBe('400 Bad Request');
    });
  });

  describe('Error handling utilities', () => {
    it('should identify API errors correctly', () => {
      const errorResponse = {
        error: { message: 'Something went wrong' },
      };

      const successResponse = {
        data: { id: '123' },
      };

      expect(ApiClient.isApiError(errorResponse)).toBe(true);
      expect(ApiClient.isApiError(successResponse)).toBe(false);
    });
  });

  describe('Health check', () => {
    it('should perform health check', async () => {
      const mockResponse = {
        status: 'healthy',
        timestamp: '2023-01-01T00:00:00Z',
      };

      mockAPI.get.mockResolvedValue(mockResponse);

      const result = await apiClient.healthCheck();

      expect(mockAPI.get).toHaveBeenCalledWith(
        'OutlookAssistantAPI',
        '/api/v1/health',
        {
          headers: { 'Content-Type': 'application/json' },
        }
      );

      expect(result.data).toEqual(mockResponse);
    });
  });
});