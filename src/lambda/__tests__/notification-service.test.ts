import { handler } from '../notification-service';
import { EventBridgeEvent, SNSEvent, SQSEvent } from 'aws-lambda';
import { NotificationEvent, UserItem } from '../../types';

// Mock AWS SDK clients
jest.mock('@aws-sdk/client-sns');
jest.mock('@aws-sdk/client-ses');
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');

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

describe('Notification Service Lambda', () => {
  const mockUser: UserItem = {
    userId: 'user123',
    email: 'test@example.com',
    phoneNumber: '+1234567890',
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
        notificationTypes: ['deadline_reminder', 'follow_up_reminder'],
        notificationChannels: ['email', 'push'],
        minNotificationPriority: 'medium',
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

  const mockNotificationEvent: NotificationEvent = {
    id: 'notification123',
    userId: 'user123',
    type: 'deadline_reminder',
    emailId: 'email123',
    message: 'You have a deadline approaching',
    priority: 'high',
    timestamp: '2023-01-01T12:00:00Z',
    emailSubject: 'Important Project',
    emailSender: 'boss@company.com',
    deadline: {
      date: new Date('2023-01-02T09:00:00Z'),
      description: 'Project submission',
      priority: 'high',
      emailId: 'email123',
      reminderScheduled: true,
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Setup environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.USERS_TABLE_NAME = 'test-users';
    process.env.NOTIFICATIONS_TABLE_NAME = 'test-notifications';
    process.env.SNS_TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:test-topic';
    process.env.WEB_PUSH_TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:web-push-topic';
    process.env.SES_FROM_EMAIL = 'noreply@test.com';
    process.env.FRONTEND_URL = 'https://app.test.com';

    // Mock successful AWS operations
    mockDocClient.send.mockResolvedValue({ Item: mockUser });
    
    const mockSNSSend = jest.fn().mockResolvedValue({});
    const mockSESSend = jest.fn().mockResolvedValue({});
    
    mockSNSClient.prototype.send = mockSNSSend;
    mockSESClient.prototype.send = mockSESSend;
  });

  describe('EventBridge notification requests', () => {
    it('should process deadline reminder notification successfully', async () => {
      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await expect(handler(event)).resolves.toBeUndefined();

      // Verify user lookup
      expect(mockDocClient.send).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'test-users',
          Key: { userId: 'user123' },
        })
      );

      // Verify email notification sent
      expect(mockSESClient.prototype.send).toHaveBeenCalledWith(
        expect.any(SendEmailCommand)
      );

      // Verify web push notification sent
      expect(mockSNSClient.prototype.send).toHaveBeenCalledWith(
        expect.any(PublishCommand)
      );

      // Verify notification logging
      expect(mockDocClient.send).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'test-notifications',
        })
      );
    });

    it('should filter notifications based on user preferences', async () => {
      const userWithLimitedPrefs: UserItem = {
        ...mockUser,
        configuration: {
          ...mockUser.configuration,
          preferences: {
            ...mockUser.configuration.preferences,
            notificationTypes: ['follow_up_reminder'], // Only follow-up reminders
            minNotificationPriority: 'urgent', // Only urgent notifications
          },
        },
      };

      mockDocClient.send.mockResolvedValueOnce({ Item: userWithLimitedPrefs });

      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent, // deadline_reminder with high priority
      };

      await expect(handler(event)).resolves.toBeUndefined();

      // Should not send notifications due to filtering
      expect(mockSESClient.prototype.send).not.toHaveBeenCalled();
      expect(mockSNSClient.prototype.send).not.toHaveBeenCalled();
    });

    it('should handle user not found gracefully', async () => {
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
        detail: mockNotificationEvent,
      };

      await expect(handler(event)).resolves.toBeUndefined();

      // Should not attempt to send notifications
      expect(mockSESClient.prototype.send).not.toHaveBeenCalled();
      expect(mockSNSClient.prototype.send).not.toHaveBeenCalled();
    });
  });

  describe('SNS events for web push', () => {
    it('should process SNS events for web push notifications', async () => {
      const snsEvent: SNSEvent = {
        Records: [
          {
            EventVersion: '1.0',
            EventSubscriptionArn: 'arn:aws:sns:us-east-1:123456789012:test-topic:subscription123',
            EventSource: 'aws:sns',
            Sns: {
              SignatureVersion: '1',
              Timestamp: '2023-01-01T12:00:00Z',
              Signature: 'signature',
              SigningCertUrl: 'https://sns.amazonaws.com/cert.pem',
              MessageId: 'message123',
              Message: JSON.stringify({
                userId: 'user123',
                type: 'deadline_reminder',
                title: 'Deadline Reminder',
                body: 'You have a deadline approaching',
              }),
              MessageAttributes: {},
              Type: 'Notification',
              UnsubscribeUrl: 'https://sns.amazonaws.com/unsubscribe',
              TopicArn: 'arn:aws:sns:us-east-1:123456789012:test-topic',
              Subject: 'Web Push Notification',
            },
          },
        ],
      };

      await expect(handler(snsEvent)).resolves.toBeUndefined();
    });
  });

  describe('SQS events for batch processing', () => {
    it('should process SQS events for batched notifications', async () => {
      const sqsEvent: SQSEvent = {
        Records: [
          {
            messageId: 'message123',
            receiptHandle: 'receipt123',
            body: JSON.stringify(mockNotificationEvent),
            attributes: {
              ApproximateReceiveCount: '1',
              SentTimestamp: '1640995200000',
              SenderId: 'sender123',
              ApproximateFirstReceiveTimestamp: '1640995200000',
            },
            messageAttributes: {},
            md5OfBody: 'md5hash',
            eventSource: 'aws:sqs',
            eventSourceARN: 'arn:aws:sqs:us-east-1:123456789012:test-queue',
            awsRegion: 'us-east-1',
          },
        ],
      };

      await expect(handler(sqsEvent)).resolves.toBeUndefined();

      // Verify notifications were sent
      expect(mockSESClient.prototype.send).toHaveBeenCalled();
      expect(mockSNSClient.prototype.send).toHaveBeenCalled();
    });
  });

  describe('Notification formatting', () => {
    it('should format deadline reminder email correctly', async () => {
      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await handler(event);

      const sesCall = (mockSESClient.prototype.send as jest.Mock).mock.calls[0][0];
      const emailCommand = sesCall as SendEmailCommand;
      
      expect(emailCommand.input.Message?.Subject?.Data).toContain('Deadline Reminder');
      expect(emailCommand.input.Message?.Body?.Html?.Data).toContain('Project submission');
      expect(emailCommand.input.Message?.Body?.Html?.Data).toContain('boss@company.com');
      expect(emailCommand.input.Destination?.ToAddresses).toContain('test@example.com');
    });

    it('should format follow-up reminder email correctly', async () => {
      const followUpNotification: NotificationEvent = {
        ...mockNotificationEvent,
        type: 'follow_up_reminder',
        message: 'You have an unresponded email',
      };

      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.follow-up-detector',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: followUpNotification,
      };

      await handler(event);

      const sesCall = (mockSESClient.prototype.send as jest.Mock).mock.calls[0][0];
      const emailCommand = sesCall as SendEmailCommand;
      
      expect(emailCommand.input.Message?.Subject?.Data).toContain('Follow-up Reminder');
      expect(emailCommand.input.Message?.Body?.Html?.Data).toContain('Reply Now');
      expect(emailCommand.input.Message?.Body?.Html?.Data).toContain('Snooze');
    });
  });

  describe('Error handling', () => {
    it('should handle SES errors gracefully', async () => {
      const sesError = new Error('SES service unavailable');
      mockSESClient.prototype.send = jest.fn().mockRejectedValue(sesError);

      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await expect(handler(event)).resolves.toBeUndefined();

      // Should still attempt SNS notification
      expect(mockSNSClient.prototype.send).toHaveBeenCalled();

      // Should log the delivery results including the error
      expect(mockDocClient.send).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'test-notifications',
          Item: expect.objectContaining({
            deliveryResults: expect.arrayContaining([
              expect.objectContaining({
                channel: 'email',
                success: false,
                error: 'SES service unavailable',
              }),
            ]),
          }),
        })
      );
    });

    it('should handle SNS errors gracefully', async () => {
      const snsError = new Error('SNS service unavailable');
      mockSNSClient.prototype.send = jest.fn().mockRejectedValue(snsError);

      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await expect(handler(event)).resolves.toBeUndefined();

      // Should still attempt email notification
      expect(mockSESClient.prototype.send).toHaveBeenCalled();
    });

    it('should handle DynamoDB errors when getting user', async () => {
      const dynamoError = new Error('DynamoDB service unavailable');
      mockDocClient.send.mockRejectedValue(dynamoError);

      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await expect(handler(event)).rejects.toThrow('DynamoDB service unavailable');
    });
  });

  describe('SMS notifications', () => {
    it('should send SMS notification when enabled and phone number available', async () => {
      const userWithSMS: UserItem = {
        ...mockUser,
        configuration: {
          ...mockUser.configuration,
          preferences: {
            ...mockUser.configuration.preferences,
            notificationChannels: ['email', 'sms'],
          },
        },
      };

      mockDocClient.send.mockResolvedValueOnce({ Item: userWithSMS });

      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await handler(event);

      // Should send SMS notification
      expect(mockSNSClient.prototype.send).toHaveBeenCalledWith(
        expect.objectContaining({
          input: expect.objectContaining({
            PhoneNumber: '+1234567890',
            Message: expect.stringContaining('Outlook Assistant'),
          }),
        })
      );
    });

    it('should skip SMS notification when phone number not available', async () => {
      const userWithoutPhone: UserItem = {
        ...mockUser,
        phoneNumber: undefined,
        configuration: {
          ...mockUser.configuration,
          preferences: {
            ...mockUser.configuration.preferences,
            notificationChannels: ['email', 'sms'],
          },
        },
      };

      mockDocClient.send.mockResolvedValueOnce({ Item: userWithoutPhone });

      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await handler(event);

      // Should only send email notification, not SMS
      const snsCall = (mockSNSClient.prototype.send as jest.Mock).mock.calls[0][0];
      expect(snsCall.input.TopicArn).toBeDefined(); // Web push notification
      expect(snsCall.input.PhoneNumber).toBeUndefined(); // No SMS
    });
  });

  describe('Template variable replacement', () => {
    it('should replace template variables correctly', async () => {
      const event: EventBridgeEvent<string, NotificationEvent> = {
        version: '0',
        id: 'event123',
        'detail-type': 'Notification Request',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2023-01-01T12:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: mockNotificationEvent,
      };

      await handler(event);

      const sesCall = (mockSESClient.prototype.send as jest.Mock).mock.calls[0][0];
      const emailCommand = sesCall as SendEmailCommand;
      const htmlBody = emailCommand.input.Message?.Body?.Html?.Data || '';
      
      expect(htmlBody).toContain('Important Project'); // emailSubject
      expect(htmlBody).toContain('boss@company.com'); // emailSender
      expect(htmlBody).toContain('Project submission'); // deadline.description
      expect(htmlBody).toContain('https://app.test.com/emails/email123'); // actionUrl
    });
  });
});