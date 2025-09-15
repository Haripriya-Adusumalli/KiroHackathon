import { DynamoDBService } from '../dynamodb-service';
import { UserItem, EmailItem, Deadline } from '../../types';

// Mock AWS SDK
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');

describe('DynamoDBService', () => {
  let dynamoDBService: DynamoDBService;
  let mockDocClient: any;

  const mockUserId = 'test-user-123';
  const mockEmailId = 'test-email-456';

  const mockUser: UserItem = {
    userId: mockUserId,
    email: 'test@example.com',
    givenName: 'Test',
    familyName: 'User',
    configuration: {
      apiCredentials: {
        clientId: 'test-client-id',
        tenantId: 'test-tenant-id',
        scopes: ['https://graph.microsoft.com/Mail.Read'],
      },
      preferences: {
        summaryThreshold: 500,
        reminderIntervals: [24, 48, 72],
        notificationTypes: ['deadline_reminder'],
        classificationSensitivity: 0.7,
      },
      privacy: {
        localProcessingOnly: false,
        dataRetentionDays: 90,
        encryptLocalStorage: true,
      },
    },
    createdAt: '2023-01-01T00:00:00Z',
    updatedAt: '2023-01-01T00:00:00Z',
  };

  const mockEmail: EmailItem = {
    userId: mockUserId,
    emailId: mockEmailId,
    subject: 'Test Email',
    sender: 'sender@example.com',
    timestamp: '2023-12-01T10:00:00Z',
    classification: 'actionable',
    isActionable: true,
    deadlines: [],
    followUpRequired: false,
    processedAt: '2023-12-01T10:05:00Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();

    // Mock DynamoDB Document Client
    mockDocClient = {
      send: jest.fn(),
    };

    // Create service instance with mocked client
    dynamoDBService = new DynamoDBService('test-users-table', 'test-emails-table', 'us-east-1');
    (dynamoDBService as any).docClient = mockDocClient;

    // Set environment variables
    process.env.USERS_TABLE_NAME = 'test-users-table';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
    process.env.AWS_REGION = 'us-east-1';
  });

  describe('User Operations', () => {
    describe('createUser', () => {
      test('should create a new user successfully', async () => {
        mockDocClient.send.mockResolvedValueOnce({});

        const result = await dynamoDBService.createUser(mockUser);

        expect(result).toEqual(mockUser);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-users-table',
              Item: expect.objectContaining({
                userId: mockUserId,
                email: 'test@example.com',
              }),
              ConditionExpression: 'attribute_not_exists(userId)',
            }),
          })
        );
      });

      test('should throw error if user already exists', async () => {
        const error = new Error('ConditionalCheckFailedException');
        error.name = 'ConditionalCheckFailedException';
        mockDocClient.send.mockRejectedValueOnce(error);

        await expect(dynamoDBService.createUser(mockUser)).rejects.toThrow('User already exists');
      });
    });

    describe('getUserById', () => {
      test('should get user by ID successfully', async () => {
        mockDocClient.send.mockResolvedValueOnce({ Item: mockUser });

        const result = await dynamoDBService.getUserById(mockUserId);

        expect(result).toEqual(mockUser);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-users-table',
              Key: { userId: mockUserId },
            }),
          })
        );
      });

      test('should return null if user not found', async () => {
        mockDocClient.send.mockResolvedValueOnce({ Item: undefined });

        const result = await dynamoDBService.getUserById(mockUserId);

        expect(result).toBeNull();
      });
    });

    describe('getUserByEmail', () => {
      test('should get user by email using GSI', async () => {
        mockDocClient.send.mockResolvedValueOnce({ Items: [mockUser] });

        const result = await dynamoDBService.getUserByEmail('test@example.com');

        expect(result).toEqual(mockUser);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-users-table',
              IndexName: 'EmailIndex',
              KeyConditionExpression: 'email = :email',
              ExpressionAttributeValues: {
                ':email': 'test@example.com',
              },
            }),
          })
        );
      });

      test('should return null if user not found by email', async () => {
        mockDocClient.send.mockResolvedValueOnce({ Items: [] });

        const result = await dynamoDBService.getUserByEmail('nonexistent@example.com');

        expect(result).toBeNull();
      });
    });

    describe('updateUser', () => {
      test('should update user successfully', async () => {
        const updates = { givenName: 'Updated Name' };
        const updatedUser = { ...mockUser, ...updates };
        mockDocClient.send.mockResolvedValueOnce({ Attributes: updatedUser });

        const result = await dynamoDBService.updateUser(mockUserId, updates);

        expect(result).toEqual(updatedUser);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-users-table',
              Key: { userId: mockUserId },
              UpdateExpression: expect.stringContaining('SET #givenName = :givenName'),
              ConditionExpression: 'attribute_exists(userId)',
            }),
          })
        );
      });

      test('should throw error if user not found', async () => {
        const error = new Error('ConditionalCheckFailedException');
        error.name = 'ConditionalCheckFailedException';
        mockDocClient.send.mockRejectedValueOnce(error);

        await expect(dynamoDBService.updateUser(mockUserId, { givenName: 'New Name' }))
          .rejects.toThrow('User not found');
      });
    });

    describe('deleteUser', () => {
      test('should delete user successfully', async () => {
        mockDocClient.send.mockResolvedValueOnce({});

        await dynamoDBService.deleteUser(mockUserId);

        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-users-table',
              Key: { userId: mockUserId },
              ConditionExpression: 'attribute_exists(userId)',
            }),
          })
        );
      });
    });
  });

  describe('Email Operations', () => {
    describe('storeEmail', () => {
      test('should store email successfully', async () => {
        mockDocClient.send.mockResolvedValueOnce({});

        const result = await dynamoDBService.storeEmail(mockEmail);

        expect(result).toEqual(mockEmail);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-emails-table',
              Item: expect.objectContaining({
                userId: mockUserId,
                emailId: mockEmailId,
              }),
            }),
          })
        );
      });
    });

    describe('getEmail', () => {
      test('should get email successfully', async () => {
        mockDocClient.send.mockResolvedValueOnce({ Item: mockEmail });

        const result = await dynamoDBService.getEmail(mockUserId, mockEmailId);

        expect(result).toEqual(mockEmail);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-emails-table',
              Key: { userId: mockUserId, emailId: mockEmailId },
            }),
          })
        );
      });

      test('should return null if email not found', async () => {
        mockDocClient.send.mockResolvedValueOnce({ Item: undefined });

        const result = await dynamoDBService.getEmail(mockUserId, mockEmailId);

        expect(result).toBeNull();
      });
    });

    describe('getUserEmails', () => {
      test('should get user emails with pagination', async () => {
        const emails = [mockEmail];
        mockDocClient.send.mockResolvedValueOnce({ 
          Items: emails, 
          LastEvaluatedKey: { userId: mockUserId, emailId: 'last-email' }
        });

        const result = await dynamoDBService.getUserEmails(mockUserId, 10);

        expect(result.items).toEqual(emails);
        expect(result.count).toBe(1);
        expect(result.nextToken).toBeDefined();
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-emails-table',
              KeyConditionExpression: 'userId = :userId',
              ScanIndexForward: false,
              Limit: 10,
            }),
          })
        );
      });
    });

    describe('getEmailsByClassification', () => {
      test('should get emails by classification using GSI', async () => {
        const emails = [mockEmail];
        mockDocClient.send.mockResolvedValueOnce({ Items: emails });

        const result = await dynamoDBService.getEmailsByClassification(mockUserId, 'actionable');

        expect(result).toEqual(emails);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-emails-table',
              IndexName: 'ClassificationIndex',
              KeyConditionExpression: 'userId = :userId AND classification = :classification',
              ExpressionAttributeValues: {
                ':userId': mockUserId,
                ':classification': 'actionable',
              },
            }),
          })
        );
      });
    });

    describe('getActionableEmails', () => {
      test('should get actionable emails', async () => {
        const emails = [mockEmail];
        mockDocClient.send.mockResolvedValueOnce({ Items: emails });

        const result = await dynamoDBService.getActionableEmails(mockUserId);

        expect(result).toEqual(emails);
      });
    });

    describe('updateEmailProcessing', () => {
      test('should update email processing results', async () => {
        const updates = { classification: 'non-actionable', isActionable: false };
        const updatedEmail = { ...mockEmail, ...updates };
        mockDocClient.send.mockResolvedValueOnce({ Attributes: updatedEmail });

        const result = await dynamoDBService.updateEmailProcessing(mockUserId, mockEmailId, updates);

        expect(result).toEqual(updatedEmail);
        expect(mockDocClient.send).toHaveBeenCalledWith(
          expect.objectContaining({
            input: expect.objectContaining({
              TableName: 'test-emails-table',
              Key: { userId: mockUserId, emailId: mockEmailId },
              UpdateExpression: expect.stringContaining('SET #classification = :classification'),
              ConditionExpression: 'attribute_exists(userId) AND attribute_exists(emailId)',
            }),
          })
        );
      });
    });
  });

  // Note: Batch operations, analytics, and utility methods tests would go here
  // These methods are implemented in the service but not tested in this basic test suite

  describe('Error Handling', () => {
    test('should handle DynamoDB errors gracefully', async () => {
      mockDocClient.send.mockRejectedValueOnce(new Error('DynamoDB error'));

      await expect(dynamoDBService.getUserById(mockUserId))
        .rejects.toThrow('Failed to get user: DynamoDB error');
    });

    test('should handle unknown errors', async () => {
      mockDocClient.send.mockRejectedValueOnce('Unknown error');

      await expect(dynamoDBService.getUserById(mockUserId))
        .rejects.toThrow('Failed to get user: Unknown error');
    });
  });
});