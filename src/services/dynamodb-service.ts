import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { 
  DynamoDBDocumentClient, 
  GetCommand, 
  PutCommand, 
  UpdateCommand, 
  DeleteCommand,
  QueryCommand, 
  ScanCommand,
  BatchGetCommand,
  BatchWriteCommand,
  TransactWriteCommand
} from '@aws-sdk/lib-dynamodb';
import { 
  UserItem, 
  EmailItem, 
  FollowUpItem, 
  Deadline, 
  PaginatedResponse,
  ApiResponse 
} from '../types';

/**
 * DynamoDB Service for Outlook Assistant
 * Provides data access layer with optimized access patterns and GSI usage
 */
export class DynamoDBService {
  private client: DynamoDBClient;
  private docClient: DynamoDBDocumentClient;
  private usersTableName: string;
  private emailsTableName: string;

  constructor(
    usersTableName: string = process.env.USERS_TABLE_NAME || 'outlook-assistant-users',
    emailsTableName: string = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails',
    region: string = process.env.AWS_REGION || 'us-east-1'
  ) {
    this.client = new DynamoDBClient({ region });
    this.docClient = DynamoDBDocumentClient.from(this.client, {
      marshallOptions: {
        convertEmptyValues: false,
        removeUndefinedValues: true,
        convertClassInstanceToMap: true,
      },
      unmarshallOptions: {
        wrapNumbers: false,
      },
    });
    this.usersTableName = usersTableName;
    this.emailsTableName = emailsTableName;
  }

  // ==================== USER OPERATIONS ====================

  /**
   * Create a new user
   */
  async createUser(user: UserItem): Promise<UserItem> {
    try {
      const command = new PutCommand({
        TableName: this.usersTableName,
        Item: {
          ...user,
          createdAt: user.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        ConditionExpression: 'attribute_not_exists(userId)',
      });

      await this.docClient.send(command);
      return user;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new Error('User already exists');
      }
      throw new Error(`Failed to create user: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get user by ID
   */
  async getUserById(userId: string): Promise<UserItem | null> {
    try {
      const command = new GetCommand({
        TableName: this.usersTableName,
        Key: { userId },
      });

      const result = await this.docClient.send(command);
      return result.Item as UserItem || null;
    } catch (error) {
      throw new Error(`Failed to get user: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get user by email using GSI
   */
  async getUserByEmail(email: string): Promise<UserItem | null> {
    try {
      const command = new QueryCommand({
        TableName: this.usersTableName,
        IndexName: 'EmailIndex',
        KeyConditionExpression: 'email = :email',
        ExpressionAttributeValues: {
          ':email': email,
        },
        Limit: 1,
      });

      const result = await this.docClient.send(command);
      return result.Items?.[0] as UserItem || null;
    } catch (error) {
      throw new Error(`Failed to get user by email: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Update user information
   */
  async updateUser(userId: string, updates: Partial<UserItem>): Promise<UserItem> {
    try {
      // Build update expression dynamically
      const updateExpressions: string[] = [];
      const expressionAttributeNames: Record<string, string> = {};
      const expressionAttributeValues: Record<string, any> = {};

      Object.entries(updates).forEach(([key, value]) => {
        if (key !== 'userId' && value !== undefined) {
          updateExpressions.push(`#${key} = :${key}`);
          expressionAttributeNames[`#${key}`] = key;
          expressionAttributeValues[`:${key}`] = value;
        }
      });

      // Always update the updatedAt timestamp
      updateExpressions.push('#updatedAt = :updatedAt');
      expressionAttributeNames['#updatedAt'] = 'updatedAt';
      expressionAttributeValues[':updatedAt'] = new Date().toISOString();

      const command = new UpdateCommand({
        TableName: this.usersTableName,
        Key: { userId },
        UpdateExpression: `SET ${updateExpressions.join(', ')}`,
        ExpressionAttributeNames: expressionAttributeNames,
        ExpressionAttributeValues: expressionAttributeValues,
        ReturnValues: 'ALL_NEW',
        ConditionExpression: 'attribute_exists(userId)',
      });

      const result = await this.docClient.send(command);
      return result.Attributes as UserItem;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new Error('User not found');
      }
      throw new Error(`Failed to update user: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Delete user
   */
  async deleteUser(userId: string): Promise<void> {
    try {
      const command = new DeleteCommand({
        TableName: this.usersTableName,
        Key: { userId },
        ConditionExpression: 'attribute_exists(userId)',
      });

      await this.docClient.send(command);
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new Error('User not found');
      }
      throw new Error(`Failed to delete user: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // ==================== EMAIL OPERATIONS ====================

  /**
   * Store processed email
   */
  async storeEmail(email: EmailItem): Promise<EmailItem> {
    try {
      const command = new PutCommand({
        TableName: this.emailsTableName,
        Item: {
          ...email,
          processedAt: email.processedAt || new Date().toISOString(),
        },
      });

      await this.docClient.send(command);
      return email;
    } catch (error) {
      throw new Error(`Failed to store email: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get email by user ID and email ID
   */
  async getEmail(userId: string, emailId: string): Promise<EmailItem | null> {
    try {
      const command = new GetCommand({
        TableName: this.emailsTableName,
        Key: { userId, emailId },
      });

      const result = await this.docClient.send(command);
      return result.Item as EmailItem || null;
    } catch (error) {
      throw new Error(`Failed to get email: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get emails for a user with pagination
   */
  async getUserEmails(
    userId: string, 
    limit: number = 50, 
    lastEvaluatedKey?: Record<string, any>
  ): Promise<PaginatedResponse<EmailItem>> {
    try {
      const command = new QueryCommand({
        TableName: this.emailsTableName,
        KeyConditionExpression: 'userId = :userId',
        ExpressionAttributeValues: {
          ':userId': userId,
        },
        ScanIndexForward: false, // Most recent first
        Limit: limit,
        ExclusiveStartKey: lastEvaluatedKey,
      });

      const result = await this.docClient.send(command);

      return {
        items: result.Items as EmailItem[],
        nextToken: result.LastEvaluatedKey ? 
          Buffer.from(JSON.stringify(result.LastEvaluatedKey)).toString('base64') : 
          undefined,
        count: result.Items?.length || 0,
      };
    } catch (error) {
      throw new Error(`Failed to get user emails: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get emails by timestamp range using GSI
   */
  async getEmailsByTimeRange(
    userId: string,
    startTime: string,
    endTime: string,
    limit: number = 50
  ): Promise<EmailItem[]> {
    try {
      const command = new QueryCommand({
        TableName: this.emailsTableName,
        IndexName: 'TimestampIndex',
        KeyConditionExpression: 'userId = :userId AND #timestamp BETWEEN :startTime AND :endTime',
        ExpressionAttributeNames: {
          '#timestamp': 'timestamp',
        },
        ExpressionAttributeValues: {
          ':userId': userId,
          ':startTime': startTime,
          ':endTime': endTime,
        },
        ScanIndexForward: false,
        Limit: limit,
      });

      const result = await this.docClient.send(command);
      return result.Items as EmailItem[];
    } catch (error) {
      throw new Error(`Failed to get emails by time range: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get emails by classification using GSI
   */
  async getEmailsByClassification(
    userId: string,
    classification: string,
    limit: number = 50
  ): Promise<EmailItem[]> {
    try {
      const command = new QueryCommand({
        TableName: this.emailsTableName,
        IndexName: 'ClassificationIndex',
        KeyConditionExpression: 'userId = :userId AND classification = :classification',
        ExpressionAttributeValues: {
          ':userId': userId,
          ':classification': classification,
        },
        ScanIndexForward: false,
        Limit: limit,
      });

      const result = await this.docClient.send(command);
      return result.Items as EmailItem[];
    } catch (error) {
      throw new Error(`Failed to get emails by classification: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get actionable emails for a user
   */
  async getActionableEmails(userId: string, limit: number = 50): Promise<EmailItem[]> {
    return this.getEmailsByClassification(userId, 'actionable', limit);
  }

  /**
   * Get emails requiring follow-up
   */
  async getFollowUpEmails(userId: string): Promise<EmailItem[]> {
    try {
      const command = new QueryCommand({
        TableName: this.emailsTableName,
        KeyConditionExpression: 'userId = :userId',
        FilterExpression: 'followUpRequired = :followUpRequired',
        ExpressionAttributeValues: {
          ':userId': userId,
          ':followUpRequired': true,
        },
        ScanIndexForward: false,
      });

      const result = await this.docClient.send(command);
      return result.Items as EmailItem[];
    } catch (error) {
      throw new Error(`Failed to get follow-up emails: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Update email classification and processing results
   */
  async updateEmailProcessing(
    userId: string,
    emailId: string,
    updates: {
      classification?: string;
      isActionable?: boolean;
      summary?: string;
      deadlines?: Deadline[];
      followUpRequired?: boolean;
    }
  ): Promise<EmailItem> {
    try {
      const updateExpressions: string[] = [];
      const expressionAttributeNames: Record<string, string> = {};
      const expressionAttributeValues: Record<string, any> = {};

      Object.entries(updates).forEach(([key, value]) => {
        if (value !== undefined) {
          updateExpressions.push(`#${key} = :${key}`);
          expressionAttributeNames[`#${key}`] = key;
          expressionAttributeValues[`:${key}`] = value;
        }
      });

      // Update processedAt timestamp
      updateExpressions.push('#processedAt = :processedAt');
      expressionAttributeNames['#processedAt'] = 'processedAt';
      expressionAttributeValues[':processedAt'] = new Date().toISOString();

      const command = new UpdateCommand({
        TableName: this.emailsTableName,
        Key: { userId, emailId },
        UpdateExpression: `SET ${updateExpressions.join(', ')}`,
        ExpressionAttributeNames: expressionAttributeNames,
        ExpressionAttributeValues: expressionAttributeValues,
        ReturnValues: 'ALL_NEW',
        ConditionExpression: 'attribute_exists(userId) AND attribute_exists(emailId)',
      });

      const result = await this.docClient.send(command);
      return result.Attributes as EmailItem;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new Error('Email not found');
      }
      throw new Error(`Failed to update email processing: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Delete email
   */
  async deleteEmail(userId: string, emailId: string): Promise<void> {
    try {
      const command = new DeleteCommand({
        TableName: this.emailsTableName,
        Key: { userId, emailId },
        ConditionExpression: 'attribute_exists(userId) AND attribute_exists(emailId)',
      });

      await this.docClient.send(command);
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
        throw new Error('Email not found');
      }
      throw new Error(`Failed to delete email: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // ==================== BATCH OPERATIONS ====================

  /**
   * Batch get emails
   */
  async batchGetEmails(requests: Array<{ userId: string; emailId: string }>): Promise<EmailItem[]> {
    try {
      if (requests.length === 0) return [];
      
      // DynamoDB batch operations are limited to 100 items
      const chunks = this.chunkArray(requests, 100);
      const results: EmailItem[] = [];

      for (const chunk of chunks) {
        const command = new BatchGetCommand({
          RequestItems: {
            [this.emailsTableName]: {
              Keys: chunk.map(req => ({ userId: req.userId, emailId: req.emailId })),
            },
          },
        });

        const result = await this.docClient.send(command);
        if (result.Responses?.[this.emailsTableName]) {
          results.push(...(result.Responses[this.emailsTableName] as EmailItem[]));
        }
      }

      return results;
    } catch (error) {
      throw new Error(`Failed to batch get emails: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Batch store emails
   */
  async batchStoreEmails(emails: EmailItem[]): Promise<void> {
    try {
      if (emails.length === 0) return;

      // DynamoDB batch operations are limited to 25 items
      const chunks = this.chunkArray(emails, 25);

      for (const chunk of chunks) {
        const command = new BatchWriteCommand({
          RequestItems: {
            [this.emailsTableName]: chunk.map(email => ({
              PutRequest: {
                Item: {
                  ...email,
                  processedAt: email.processedAt || new Date().toISOString(),
                },
              },
            })),
          },
        });

        await this.docClient.send(command);
      }
    } catch (error) {
      throw new Error(`Failed to batch store emails: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // ==================== TRANSACTION OPERATIONS ====================

  /**
   * Atomic update of user and email data
   */
  async updateUserAndEmail(
    userId: string,
    userUpdates: Partial<UserItem>,
    emailId: string,
    emailUpdates: Partial<EmailItem>
  ): Promise<void> {
    try {
      const transactItems = [];

      // User update transaction item
      if (Object.keys(userUpdates).length > 0) {
        const userUpdateExpressions: string[] = [];
        const userExpressionAttributeNames: Record<string, string> = {};
        const userExpressionAttributeValues: Record<string, any> = {};

        Object.entries(userUpdates).forEach(([key, value]) => {
          if (key !== 'userId' && value !== undefined) {
            userUpdateExpressions.push(`#${key} = :${key}`);
            userExpressionAttributeNames[`#${key}`] = key;
            userExpressionAttributeValues[`:${key}`] = value;
          }
        });

        userUpdateExpressions.push('#updatedAt = :updatedAt');
        userExpressionAttributeNames['#updatedAt'] = 'updatedAt';
        userExpressionAttributeValues[':updatedAt'] = new Date().toISOString();

        transactItems.push({
          Update: {
            TableName: this.usersTableName,
            Key: { userId },
            UpdateExpression: `SET ${userUpdateExpressions.join(', ')}`,
            ExpressionAttributeNames: userExpressionAttributeNames,
            ExpressionAttributeValues: userExpressionAttributeValues,
            ConditionExpression: 'attribute_exists(userId)',
          },
        });
      }

      // Email update transaction item
      if (Object.keys(emailUpdates).length > 0) {
        const emailUpdateExpressions: string[] = [];
        const emailExpressionAttributeNames: Record<string, string> = {};
        const emailExpressionAttributeValues: Record<string, any> = {};

        Object.entries(emailUpdates).forEach(([key, value]) => {
          if (key !== 'userId' && key !== 'emailId' && value !== undefined) {
            emailUpdateExpressions.push(`#${key} = :${key}`);
            emailExpressionAttributeNames[`#${key}`] = key;
            emailExpressionAttributeValues[`:${key}`] = value;
          }
        });

        emailUpdateExpressions.push('#processedAt = :processedAt');
        emailExpressionAttributeNames['#processedAt'] = 'processedAt';
        emailExpressionAttributeValues[':processedAt'] = new Date().toISOString();

        transactItems.push({
          Update: {
            TableName: this.emailsTableName,
            Key: { userId, emailId },
            UpdateExpression: `SET ${emailUpdateExpressions.join(', ')}`,
            ExpressionAttributeNames: emailExpressionAttributeNames,
            ExpressionAttributeValues: emailExpressionAttributeValues,
            ConditionExpression: 'attribute_exists(userId) AND attribute_exists(emailId)',
          },
        });
      }

      if (transactItems.length > 0) {
        const command = new TransactWriteCommand({
          TransactItems: transactItems,
        });

        await this.docClient.send(command);
      }
    } catch (error) {
      throw new Error(`Failed to update user and email atomically: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // ==================== ANALYTICS AND REPORTING ====================

  /**
   * Get email statistics for a user
   */
  async getEmailStatistics(userId: string): Promise<{
    totalEmails: number;
    actionableEmails: number;
    processedEmails: number;
    followUpEmails: number;
    emailsByClassification: Record<string, number>;
  }> {
    try {
      const command = new QueryCommand({
        TableName: this.emailsTableName,
        KeyConditionExpression: 'userId = :userId',
        ExpressionAttributeValues: {
          ':userId': userId,
        },
      });

      const result = await this.docClient.send(command);
      const emails = result.Items as EmailItem[];

      const stats = {
        totalEmails: emails.length,
        actionableEmails: emails.filter(email => email.isActionable).length,
        processedEmails: emails.filter(email => email.classification !== 'pending').length,
        followUpEmails: emails.filter(email => email.followUpRequired).length,
        emailsByClassification: {} as Record<string, number>,
      };

      // Count emails by classification
      emails.forEach(email => {
        const classification = email.classification || 'unknown';
        stats.emailsByClassification[classification] = (stats.emailsByClassification[classification] || 0) + 1;
      });

      return stats;
    } catch (error) {
      throw new Error(`Failed to get email statistics: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get emails with upcoming deadlines
   */
  async getEmailsWithUpcomingDeadlines(
    userId: string,
    daysAhead: number = 7
  ): Promise<Array<EmailItem & { upcomingDeadlines: Deadline[] }>> {
    try {
      const command = new QueryCommand({
        TableName: this.emailsTableName,
        KeyConditionExpression: 'userId = :userId',
        FilterExpression: 'size(deadlines) > :zero',
        ExpressionAttributeValues: {
          ':userId': userId,
          ':zero': 0,
        },
      });

      const result = await this.docClient.send(command);
      const emails = result.Items as EmailItem[];

      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() + daysAhead);

      return emails
        .map(email => {
          const upcomingDeadlines = (email.deadlines || []).filter(deadline => {
            const deadlineDate = new Date(deadline.date);
            return deadlineDate <= cutoffDate && deadlineDate >= new Date();
          });

          return upcomingDeadlines.length > 0 ? { ...email, upcomingDeadlines } : null;
        })
        .filter(Boolean) as Array<EmailItem & { upcomingDeadlines: Deadline[] }>;
    } catch (error) {
      throw new Error(`Failed to get emails with upcoming deadlines: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // ==================== DATA CLEANUP AND MAINTENANCE ====================

  /**
   * Clean up old emails based on retention policy
   */
  async cleanupOldEmails(userId: string, retentionDays: number = 90): Promise<number> {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - retentionDays);
      const cutoffTimestamp = cutoffDate.toISOString();

      const command = new QueryCommand({
        TableName: this.emailsTableName,
        KeyConditionExpression: 'userId = :userId',
        FilterExpression: '#timestamp < :cutoffTimestamp',
        ExpressionAttributeNames: {
          '#timestamp': 'timestamp',
        },
        ExpressionAttributeValues: {
          ':userId': userId,
          ':cutoffTimestamp': cutoffTimestamp,
        },
        ProjectionExpression: 'userId, emailId',
      });

      const result = await this.docClient.send(command);
      const emailsToDelete = result.Items as Array<{ userId: string; emailId: string }>;

      if (emailsToDelete.length === 0) {
        return 0;
      }

      // Delete in batches
      const chunks = this.chunkArray(emailsToDelete, 25);
      let deletedCount = 0;

      for (const chunk of chunks) {
        const deleteCommand = new BatchWriteCommand({
          RequestItems: {
            [this.emailsTableName]: chunk.map(item => ({
              DeleteRequest: {
                Key: { userId: item.userId, emailId: item.emailId },
              },
            })),
          },
        });

        await this.docClient.send(deleteCommand);
        deletedCount += chunk.length;
      }

      return deletedCount;
    } catch (error) {
      throw new Error(`Failed to cleanup old emails: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  // ==================== UTILITY METHODS ====================

  /**
   * Chunk array into smaller arrays
   */
  private chunkArray<T>(array: T[], chunkSize: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += chunkSize) {
      chunks.push(array.slice(i, i + chunkSize));
    }
    return chunks;
  }

  /**
   * Parse pagination token
   */
  parsePaginationToken(token: string): Record<string, any> | undefined {
    try {
      return JSON.parse(Buffer.from(token, 'base64').toString());
    } catch {
      return undefined;
    }
  }

  /**
   * Health check - verify table connectivity
   */
  async healthCheck(): Promise<{ users: boolean; emails: boolean }> {
    try {
      const usersCheck = this.docClient.send(new ScanCommand({
        TableName: this.usersTableName,
        Limit: 1,
      }));

      const emailsCheck = this.docClient.send(new ScanCommand({
        TableName: this.emailsTableName,
        Limit: 1,
      }));

      await Promise.all([usersCheck, emailsCheck]);

      return { users: true, emails: true };
    } catch (error) {
      console.error('DynamoDB health check failed:', error);
      return { users: false, emails: false };
    }
  }
}

// Export singleton instance
export const dynamoDBService = new DynamoDBService();