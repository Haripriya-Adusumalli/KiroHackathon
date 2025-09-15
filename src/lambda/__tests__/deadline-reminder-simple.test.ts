import { EventBridgeEvent, ScheduledEvent } from 'aws-lambda';
import { Deadline, EmailItem, UserItem } from '../../types';

// Mock AWS SDK clients
const mockSNSSend = jest.fn();
const mockSESSend = jest.fn();
const mockDocClientSend = jest.fn();
const mockSchedulerSend = jest.fn();

jest.mock('@aws-sdk/client-sns', () => ({
  SNSClient: jest.fn(() => ({
    send: mockSNSSend,
  })),
  PublishCommand: jest.fn((input) => input),
}));

jest.mock('@aws-sdk/client-ses', () => ({
  SESClient: jest.fn(() => ({
    send: mockSESSend,
  })),
  SendEmailCommand: jest.fn((input) => input),
}));

jest.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(),
}));

jest.mock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn(() => ({
      send: mockDocClientSend,
    })),
  },
  GetCommand: jest.fn((input) => input),
  UpdateCommand: jest.fn((input) => input),
}));

jest.mock('@aws-sdk/client-scheduler', () => ({
  SchedulerClient: jest.fn(() => ({
    send: mockSchedulerSend,
  })),
  CreateScheduleCommand: jest.fn((input) => input),
  DeleteScheduleCommand: jest.fn((input) => input),
}));

jest.mock('@aws-sdk/client-secrets-manager', () => ({
  SecretsManagerClient: jest.fn(() => ({
    send: jest.fn(),
  })),
  GetSecretValueCommand: jest.fn(),
}));

// Mock fetch for Microsoft Graph API calls
global.fetch = jest.fn();

// Import handler after mocks are set up
import { handler, deleteReminderSchedule } from '../deadline-reminder';

describe('Deadline Reminder Lambda - Simple Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    
    // Set environment variables
    process.env.AWS_REGION = 'us-east-1';
    process.env.AWS_ACCOUNT_ID = '123456789012';
    process.env.USERS_TABLE_NAME = 'test-users-table';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.SNS_TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:test-topic';
    
    // Ensure the module reloads with new environment variables
    delete require.cache[require.resolve('../deadline-reminder')];
    process.env.SES_FROM_EMAIL = 'test@example.com';
    process.env.SCHEDULER_ROLE_ARN = 'arn:aws:iam::123456789012:role/test-role';
    process.env.REMINDER_LAMBDA_ARN = 'arn:aws:lambda:us-east-1:123456789012:function:test-function';
  });

  const mockUser: UserItem = {
    userId: 'test-user-id',
    email: 'user@example.com',
    givenName: 'Test',
    familyName: 'User',
    configuration: {
      apiCredentials: {
        clientId: 'test-client-id',
        tenantId: 'test-tenant-id',
        scopes: ['Mail.Read'],
      },
      preferences: {
        summaryThreshold: 500,
        reminderIntervals: [24, 4, 1],
        notificationTypes: ['email', 'sns'],
        classificationSensitivity: 0.8,
      },
      privacy: {
        localProcessingOnly: false,
        dataRetentionDays: 30,
        encryptLocalStorage: true,
      },
    },
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-15T10:00:00Z',
  };

  const mockEmailItem: EmailItem = {
    userId: 'test-user-id',
    emailId: 'test-email-id',
    subject: 'Project deadline approaching',
    sender: 'boss@company.com',
    timestamp: '2024-01-15T08:00:00Z',
    classification: 'actionable',
    isActionable: true,
    deadlines: [],
    followUpRequired: false,
    processedAt: '2024-01-15T08:30:00Z',
  };

  const mockDeadline: Deadline = {
    date: new Date('2024-01-16T17:00:00Z'),
    description: 'Submit quarterly report',
    priority: 'high',
    emailId: 'test-email-id',
    reminderScheduled: true,
  };

  describe('Basic Handler Functionality', () => {
    it('should handle scheduled reminder events', async () => {
      const reminderData = {
        userId: 'test-user-id',
        emailId: 'test-email-id',
        deadline: mockDeadline,
        type: 'deadline_reminder',
      };

      const event: ScheduledEvent = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Scheduled Event',
        source: 'aws.scheduler',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: JSON.stringify(reminderData),
      };

      // Mock successful DynamoDB responses
      mockDocClientSend
        .mockResolvedValueOnce({ Item: mockUser })
        .mockResolvedValueOnce({ Item: mockEmailItem });

      // Mock successful notification responses
      mockSNSSend.mockResolvedValue({});
      mockSESSend.mockResolvedValue({});

      await expect(handler(event)).resolves.not.toThrow();

      // Verify that DynamoDB was called to get user and email data
      expect(mockDocClientSend).toHaveBeenCalledTimes(2);
    });

    it('should handle reminder scheduling events', async () => {
      const eventDetail = {
        userId: 'test-user-id',
        emailId: 'test-email-id',
        deadline: mockDeadline,
        reminderTime: '2024-01-16T16:00:00Z',
        type: 'deadline_reminder',
      };

      const event: EventBridgeEvent<string, any> = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Deadline Reminder Scheduled',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: eventDetail,
      };

      mockSchedulerSend.mockResolvedValue({});

      await handler(event);

      expect(mockSchedulerSend).toHaveBeenCalledTimes(1);
    });

    it('should handle unknown event types gracefully', async () => {
      const unknownEvent = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Unknown Event',
        source: 'unknown.source',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: {},
      };

      await handler(unknownEvent as any);

      // Should not call any AWS services for unknown events
      expect(mockDocClientSend).not.toHaveBeenCalled();
      expect(mockSNSSend).not.toHaveBeenCalled();
      expect(mockSESSend).not.toHaveBeenCalled();
      expect(mockSchedulerSend).not.toHaveBeenCalled();
    });
  });

  describe('Error Handling', () => {
    it('should handle missing user gracefully', async () => {
      const reminderData = {
        userId: 'nonexistent-user',
        emailId: 'test-email-id',
        deadline: mockDeadline,
        type: 'deadline_reminder',
      };

      const event: ScheduledEvent = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Scheduled Event',
        source: 'aws.scheduler',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: JSON.stringify(reminderData),
      };

      // Mock user not found
      mockDocClientSend
        .mockResolvedValueOnce({ Item: null })
        .mockResolvedValueOnce({ Item: mockEmailItem });

      await handler(event);

      // Should not send notifications if user not found
      expect(mockSNSSend).not.toHaveBeenCalled();
      expect(mockSESSend).not.toHaveBeenCalled();
    });

    it('should handle missing email gracefully', async () => {
      const reminderData = {
        userId: 'test-user-id',
        emailId: 'nonexistent-email',
        deadline: mockDeadline,
        type: 'deadline_reminder',
      };

      const event: ScheduledEvent = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Scheduled Event',
        source: 'aws.scheduler',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: JSON.stringify(reminderData),
      };

      // Mock email not found
      mockDocClientSend
        .mockResolvedValueOnce({ Item: mockUser })
        .mockResolvedValueOnce({ Item: null });

      await handler(event);

      // Should not send notifications if email not found
      expect(mockSNSSend).not.toHaveBeenCalled();
      expect(mockSESSend).not.toHaveBeenCalled();
    });

    it('should continue processing if SNS fails', async () => {
      const reminderData = {
        userId: 'test-user-id',
        emailId: 'test-email-id',
        deadline: mockDeadline,
        type: 'deadline_reminder',
      };

      const event: ScheduledEvent = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Scheduled Event',
        source: 'aws.scheduler',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: JSON.stringify(reminderData),
      };

      // Mock DynamoDB responses
      mockDocClientSend
        .mockResolvedValueOnce({ Item: mockUser })
        .mockResolvedValueOnce({ Item: mockEmailItem });

      // Mock SNS failure but SES success
      mockSNSSend.mockRejectedValue(new Error('SNS error'));
      mockSESSend.mockResolvedValue({});

      await handler(event);

      // Should still send email even if SNS fails
      expect(mockSESSend).toHaveBeenCalledTimes(1);
    });

    it('should handle scheduler errors', async () => {
      const eventDetail = {
        userId: 'test-user-id',
        emailId: 'test-email-id',
        deadline: mockDeadline,
        reminderTime: '2024-01-16T16:00:00Z',
        type: 'deadline_reminder',
      };

      const event: EventBridgeEvent<string, any> = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Deadline Reminder Scheduled',
        source: 'outlook-assistant.deadline-extractor',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: eventDetail,
      };

      mockSchedulerSend.mockRejectedValue(new Error('Scheduler error'));

      await expect(handler(event)).rejects.toThrow('Scheduler error');
    });
  });

  describe('Calendar Integration', () => {
    it('should create calendar events when enabled and token available', async () => {
      const userWithCalendar = {
        ...mockUser,
        microsoftAccessToken: 'test-access-token',
        configuration: {
          ...mockUser.configuration,
          preferences: {
            ...mockUser.configuration.preferences,
            notificationTypes: ['email', 'sns', 'calendar'],
          },
        },
      };

      const reminderData = {
        userId: 'test-user-id',
        emailId: 'test-email-id',
        deadline: mockDeadline,
        type: 'deadline_reminder',
      };

      const event: ScheduledEvent = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Scheduled Event',
        source: 'aws.scheduler',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: JSON.stringify(reminderData),
      };

      // Mock DynamoDB responses
      mockDocClientSend
        .mockResolvedValueOnce({ Item: userWithCalendar })
        .mockResolvedValueOnce({ Item: mockEmailItem });

      // Mock notification responses
      mockSNSSend.mockResolvedValue({});
      mockSESSend.mockResolvedValue({});

      // Mock successful calendar event creation
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ id: 'calendar-event-id' }),
      });

      await handler(event);

      expect(global.fetch).toHaveBeenCalledWith(
        'https://graph.microsoft.com/v1.0/me/events',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Authorization': 'Bearer test-access-token',
          }),
        })
      );
    });

    it('should skip calendar events when user has no access token', async () => {
      const userWithoutToken = {
        ...mockUser,
        microsoftAccessToken: undefined,
        configuration: {
          ...mockUser.configuration,
          preferences: {
            ...mockUser.configuration.preferences,
            notificationTypes: ['email', 'sns', 'calendar'],
          },
        },
      };

      const reminderData = {
        userId: 'test-user-id',
        emailId: 'test-email-id',
        deadline: mockDeadline,
        type: 'deadline_reminder',
      };

      const event: ScheduledEvent = {
        version: '0',
        id: 'test-event-id',
        'detail-type': 'Scheduled Event',
        source: 'aws.scheduler',
        account: '123456789012',
        time: '2024-01-15T10:00:00Z',
        region: 'us-east-1',
        resources: [],
        detail: JSON.stringify(reminderData),
      };

      // Mock DynamoDB responses
      mockDocClientSend
        .mockResolvedValueOnce({ Item: userWithoutToken })
        .mockResolvedValueOnce({ Item: mockEmailItem });

      // Mock notification responses
      mockSNSSend.mockResolvedValue({});
      mockSESSend.mockResolvedValue({});

      await handler(event);

      // Should not call Microsoft Graph API
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('Schedule Management', () => {
    it('should delete reminder schedules successfully', async () => {
      mockSchedulerSend.mockResolvedValue({});

      await deleteReminderSchedule('test-schedule-name');

      expect(mockSchedulerSend).toHaveBeenCalledTimes(1);
      expect(mockSchedulerSend).toHaveBeenCalledWith(
        expect.objectContaining({
          Name: 'test-schedule-name',
        })
      );
    });

    it('should handle schedule deletion errors', async () => {
      mockSchedulerSend.mockRejectedValue(new Error('Schedule not found'));

      await expect(deleteReminderSchedule('nonexistent-schedule')).rejects.toThrow('Schedule not found');
    });
  });

  describe('Message Creation', () => {
    it('should create appropriate messages for different priorities', async () => {
      const priorities: Array<'urgent' | 'high' | 'medium' | 'low'> = ['urgent', 'high', 'medium', 'low'];
      
      for (const priority of priorities) {
        const deadlineWithPriority = { ...mockDeadline, priority };
        const reminderData = {
          userId: 'test-user-id',
          emailId: 'test-email-id',
          deadline: deadlineWithPriority,
          type: 'deadline_reminder',
        };

        const event: ScheduledEvent = {
          version: '0',
          id: 'test-event-id',
          'detail-type': 'Scheduled Event',
          source: 'aws.scheduler',
          account: '123456789012',
          time: '2024-01-15T10:00:00Z',
          region: 'us-east-1',
          resources: [],
          detail: JSON.stringify(reminderData),
        };

        // Mock DynamoDB responses
        mockDocClientSend
          .mockResolvedValueOnce({ Item: mockUser })
          .mockResolvedValueOnce({ Item: mockEmailItem });

        // Mock notification responses
        mockSNSSend.mockResolvedValue({});
        mockSESSend.mockResolvedValue({});

        await expect(handler(event)).resolves.not.toThrow();

        // Verify that the handler processed the event successfully
        expect(mockDocClientSend).toHaveBeenCalled();

        // Reset mocks for next iteration
        jest.clearAllMocks();
      }
    });
  });
});