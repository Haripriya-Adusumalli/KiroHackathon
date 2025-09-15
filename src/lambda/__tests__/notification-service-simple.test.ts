// Mock AWS SDK clients first
jest.mock('@aws-sdk/client-sns');
jest.mock('@aws-sdk/client-ses');
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');

import { handler } from '../notification-service';
import { EventBridgeEvent } from 'aws-lambda';
import { NotificationEvent } from '../../types';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

const mockSNSClient = SNSClient as jest.MockedClass<typeof SNSClient>;
const mockSESClient = SESClient as jest.MockedClass<typeof SESClient>;
const mockDocClient = {
  send: jest.fn(),
} as any;

// Mock DynamoDBDocumentClient.from
jest.mocked(DynamoDBDocumentClient.from).mockReturnValue(mockDocClient);

describe('Notification Service - Simple Tests', () => {
  const mockUser = {
    userId: 'user123',
    email: 'test@example.com',
    givenName: 'John',
    familyName: 'Doe',
    configuration: {
      apiCredentials: {
        clientId: 'client123',
        tenantId: 'tenant123',
        scopes: ['Mail.Read'],
      },
      preferences: {
        summaryThreshold: 500,
        reminderIntervals: [24, 48],
        notificationTypes: ['deadline_reminder'],
        notificationChannels: ['email'],
        minNotificationPriority: 'low',
        classificationSensitivity: 0.8,
      },
      privacy: {
        localProcessingOnly: false,
        dataRetentionDays: 30,
        encryptLocalStorage: true,
      },
    },
    createdAt: '2023-01-01T00:00:00Z',
    updatedAt: '2023-01-01T00:00:00Z',
  };

  const mockNotification: NotificationEvent = {
    id: 'notification123',
    userId: 'user123',
    type: 'deadline_reminder',
    emailId: 'email123',
    message: 'Test notification',
    priority: 'medium',
    timestamp: '2023-01-01T12:00:00Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Setup environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.USERS_TABLE_NAME = 'test-users';
    process.env.NOTIFICATIONS_TABLE_NAME = 'test-notifications';
    process.env.SES_FROM_EMAIL = 'noreply@test.com';
    
    // Reset mock implementations
    mockDocClient.send.mockReset();
    mockDocClient.send.mockResolvedValue({ Item: mockUser });
    
    const mockSNSSend = jest.fn().mockResolvedValue({});
    const mockSESSend = jest.fn().mockResolvedValue({});
    
    mockSNSClient.prototype.send = mockSNSSend;
    mockSESClient.prototype.send = mockSESSend;
  });

  it('should handle EventBridge notification request', async () => {
    const event: EventBridgeEvent<string, NotificationEvent> = {
      version: '0',
      id: 'event123',
      'detail-type': 'Notification Request',
      source: 'outlook-assistant.deadline-extractor',
      account: '123456789012',
      time: '2023-01-01T12:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: mockNotification,
    };

    console.log('About to call handler with event:', JSON.stringify(event, null, 2));
    
    const result = await handler(event);
    
    console.log('Handler completed, result:', result);
    console.log('DynamoDB calls:', mockDocClient.send.mock.calls.length);
    console.log('SES calls:', (mockSESClient.prototype.send as jest.Mock).mock?.calls?.length || 0);
    
    // Should fetch user data
    expect(mockDocClient.send).toHaveBeenCalled();
  });

  it('should skip notification when user not found', async () => {
    mockDocClient.send.mockResolvedValueOnce({ Item: null });

    const event: EventBridgeEvent<string, NotificationEvent> = {
      version: '0',
      id: 'event123',
      'detail-type': 'Notification Request',
      source: 'outlook-assistant.deadline-extractor',
      account: '123456789012',
      time: '2023-01-01T12:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: mockNotification,
    };

    await expect(handler(event)).resolves.toBeUndefined();
    
    // Should not send notifications
    expect(mockSESClient.prototype.send).not.toHaveBeenCalled();
    expect(mockSNSClient.prototype.send).not.toHaveBeenCalled();
  });

  it('should filter notifications by type preference', async () => {
    const userWithDifferentPrefs = {
      ...mockUser,
      configuration: {
        preferences: {
          notificationTypes: ['follow_up_reminder'], // Different type
          notificationChannels: ['email'],
          minNotificationPriority: 'low',
        },
      },
    };

    mockDocClient.send.mockResolvedValueOnce({ Item: userWithDifferentPrefs });

    const event: EventBridgeEvent<string, NotificationEvent> = {
      version: '0',
      id: 'event123',
      'detail-type': 'Notification Request',
      source: 'outlook-assistant.deadline-extractor',
      account: '123456789012',
      time: '2023-01-01T12:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: mockNotification, // deadline_reminder type
    };

    await expect(handler(event)).resolves.toBeUndefined();
    
    // Should not send notifications due to type filtering
    expect(mockSESClient.prototype.send).not.toHaveBeenCalled();
  });

  it('should filter notifications by priority preference', async () => {
    const userWithHighPriorityOnly = {
      ...mockUser,
      configuration: {
        preferences: {
          notificationTypes: ['deadline_reminder'],
          notificationChannels: ['email'],
          minNotificationPriority: 'high', // Only high priority
        },
      },
    };

    mockDocClient.send.mockResolvedValueOnce({ Item: userWithHighPriorityOnly });

    const lowPriorityNotification = {
      ...mockNotification,
      priority: 'low' as const,
    };

    const event: EventBridgeEvent<string, NotificationEvent> = {
      version: '0',
      id: 'event123',
      'detail-type': 'Notification Request',
      source: 'outlook-assistant.deadline-extractor',
      account: '123456789012',
      time: '2023-01-01T12:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: lowPriorityNotification,
    };

    await expect(handler(event)).resolves.toBeUndefined();
    
    // Should not send notifications due to priority filtering
    expect(mockSESClient.prototype.send).not.toHaveBeenCalled();
  });

  it('should handle unknown event types gracefully', async () => {
    const unknownEvent = {
      version: '0',
      id: 'event123',
      'detail-type': 'Unknown Event',
      source: 'unknown.source',
      account: '123456789012',
      time: '2023-01-01T12:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: {},
    };

    await expect(handler(unknownEvent as any)).resolves.toBeUndefined();
    
    // Should not process anything
    expect(mockDocClient.send).not.toHaveBeenCalled();
    expect(mockSESClient.prototype.send).not.toHaveBeenCalled();
  });

  it('should handle DynamoDB errors', async () => {
    mockDocClient.send.mockRejectedValue(new Error('DynamoDB error'));

    const event: EventBridgeEvent<string, NotificationEvent> = {
      version: '0',
      id: 'event123',
      'detail-type': 'Notification Request',
      source: 'outlook-assistant.deadline-extractor',
      account: '123456789012',
      time: '2023-01-01T12:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: mockNotification,
    };

    await expect(handler(event)).rejects.toThrow('DynamoDB error');
  });

  it('should continue processing even if SES fails', async () => {
    mockSESClient.prototype.send = jest.fn().mockRejectedValue(new Error('SES error'));

    const event: EventBridgeEvent<string, NotificationEvent> = {
      version: '0',
      id: 'event123',
      'detail-type': 'Notification Request',
      source: 'outlook-assistant.deadline-extractor',
      account: '123456789012',
      time: '2023-01-01T12:00:00Z',
      region: 'us-east-1',
      resources: [],
      detail: mockNotification,
    };

    await expect(handler(event)).resolves.toBeUndefined();
    
    // Should still attempt to log the notification
    expect(mockDocClient.send).toHaveBeenCalledWith(
      expect.objectContaining({
        TableName: expect.any(String),
        Item: expect.objectContaining({
          notificationId: 'notification123',
          deliveryResults: expect.arrayContaining([
            expect.objectContaining({
              channel: 'email',
              success: false,
              error: 'SES error',
            }),
          ]),
        }),
      })
    );
  });
});