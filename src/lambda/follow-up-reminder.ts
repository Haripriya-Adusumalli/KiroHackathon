import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { EmailItem, FollowUpItem, ApiResponse } from '../types';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const snsClient = new SNSClient({ region: process.env.AWS_REGION });
const sesClient = new SESClient({ region: process.env.AWS_REGION });
const eventBridgeClient = new EventBridgeClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const FOLLOWUPS_TABLE = process.env.FOLLOWUPS_TABLE_NAME || 'outlook-assistant-followups';
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'outlook-assistant-users';
const SNS_TOPIC_ARN = process.env.SNS_TOPIC_ARN;
const FROM_EMAIL = process.env.FROM_EMAIL || 'noreply@outlook-assistant.com';
const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME || 'outlook-assistant-events';

interface FollowUpReminderEvent {
  emailId: string;
  userId: string;
  reminderCount: number;
  type: '48_hour_followup' | 'daily_reminder' | 'escalation';
}

interface UserItem {
  userId: string;
  email: string;
  givenName: string;
  familyName: string;
  notificationPreferences?: {
    emailNotifications: boolean;
    pushNotifications: boolean;
    reminderFrequency: 'daily' | 'every_2_days' | 'weekly';
  };
}

/**
 * Main Lambda handler for follow-up reminders
 */
export const handler = async (
  event: APIGatewayProxyEvent | FollowUpReminderEvent
): Promise<APIGatewayProxyResult | void> => {
  console.log('Follow-up reminder event:', JSON.stringify(event, null, 2));

  try {
    // Check if this is a direct invocation from Step Functions
    if ('emailId' in event && 'userId' in event) {
      await handleFollowUpReminderEvent(event as FollowUpReminderEvent);
      return;
    }

    // Handle API Gateway event
    const apiEvent = event as APIGatewayProxyEvent;
    return await handleApiGatewayEvent(apiEvent);
  } catch (error) {
    console.error('Follow-up reminder error:', error);
    
    if ('httpMethod' in event) {
      return {
        statusCode: 500,
        headers: getCorsHeaders(),
        body: JSON.stringify({ 
          error: 'Internal server error',
          message: error instanceof Error ? error.message : 'Unknown error'
        }),
      };
    }
    
    throw error;
  }
};

/**
 * Handle follow-up reminder event from Step Functions
 */
async function handleFollowUpReminderEvent(event: FollowUpReminderEvent): Promise<void> {
  const { emailId, userId, reminderCount, type } = event;
  
  console.log(`Processing follow-up reminder: ${type} for email ${emailId}, user ${userId}`);
  
  try {
    // Get the email and follow-up details
    const email = await getEmailById(userId, emailId);
    const followUp = await getFollowUpById(userId, emailId);
    const user = await getUserById(userId);

    if (!email || !followUp || !user) {
      console.error('Missing required data for follow-up reminder');
      return;
    }

    // Generate reminder content
    const reminderContent = generateReminderContent(email, followUp, type, reminderCount);

    // Send notifications based on user preferences
    await sendReminderNotifications(user, email, reminderContent, type);

    // Update follow-up status
    await updateFollowUpReminderStatus(userId, emailId, reminderCount + 1);

    // Send event for tracking
    await sendReminderEvent(userId, emailId, type, reminderCount + 1);

    console.log(`Successfully sent ${type} reminder for email ${emailId}`);
  } catch (error) {
    console.error(`Error processing follow-up reminder for email ${emailId}:`, error);
    throw error;
  }
}

/**
 * Handle API Gateway events
 */
async function handleApiGatewayEvent(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const headers = getCorsHeaders();

  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers,
      body: '',
    };
  }

  // Extract user ID from Cognito claims
  const userId = event.requestContext.authorizer?.claims?.sub;
  if (!userId) {
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({ error: 'Unauthorized: No user ID found' }),
    };
  }

  const method = event.httpMethod;
  const pathParameters = event.pathParameters || {};

  switch (method) {
    case 'POST':
      if (pathParameters.emailId) {
        return await handleManualReminder(userId, pathParameters.emailId, event.body, headers);
      }
      break;
    
    case 'GET':
      return await handleGetReminderHistory(userId, event.queryStringParameters, headers);
    
    default:
      return {
        statusCode: 405,
        headers,
        body: JSON.stringify({ error: 'Method not allowed' }),
      };
  }

  return {
    statusCode: 400,
    headers,
    body: JSON.stringify({ error: 'Invalid request' }),
  };
}

/**
 * Handle manual reminder request
 */
async function handleManualReminder(
  userId: string, 
  emailId: string, 
  body: string | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const options = body ? JSON.parse(body) : {};
    const reminderType = options.type || '48_hour_followup';

    const reminderEvent: FollowUpReminderEvent = {
      emailId,
      userId,
      reminderCount: 0,
      type: reminderType,
    };

    await handleFollowUpReminderEvent(reminderEvent);

    const response: ApiResponse<{ message: string }> = {
      success: true,
      data: { message: 'Manual reminder sent successfully' },
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Manual reminder error:', error);
    throw error;
  }
}

/**
 * Handle get reminder history
 */
async function handleGetReminderHistory(
  userId: string, 
  queryParams: { [key: string]: string | undefined } | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    // This would typically query a reminders history table
    // For now, return a placeholder response
    const response: ApiResponse<{ reminders: any[] }> = {
      success: true,
      data: { reminders: [] },
      message: 'Reminder history retrieved successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get reminder history error:', error);
    throw error;
  }
}

/**
 * Get email by ID
 */
async function getEmailById(userId: string, emailId: string): Promise<EmailItem | null> {
  try {
    const command = new GetCommand({
      TableName: EMAILS_TABLE,
      Key: { userId, emailId },
    });

    const result = await docClient.send(command);
    return result.Item as EmailItem || null;
  } catch (error) {
    console.error('Get email by ID error:', error);
    return null;
  }
}

/**
 * Get follow-up by ID
 */
async function getFollowUpById(userId: string, emailId: string): Promise<FollowUpItem | null> {
  try {
    const command = new GetCommand({
      TableName: FOLLOWUPS_TABLE,
      Key: { emailId, userId },
    });

    const result = await docClient.send(command);
    return result.Item as FollowUpItem || null;
  } catch (error) {
    console.error('Get follow-up by ID error:', error);
    return null;
  }
}

/**
 * Get user by ID
 */
async function getUserById(userId: string): Promise<UserItem | null> {
  try {
    const command = new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId },
    });

    const result = await docClient.send(command);
    return result.Item as UserItem || null;
  } catch (error) {
    console.error('Get user by ID error:', error);
    return null;
  }
}

/**
 * Generate reminder content based on email and type
 */
function generateReminderContent(
  email: EmailItem, 
  followUp: FollowUpItem, 
  type: string, 
  reminderCount: number
): { subject: string; body: string; priority: string } {
  const daysSinceOriginal = Math.floor((Date.now() - new Date(email.timestamp).getTime()) / (1000 * 60 * 60 * 24));
  
  let subject: string;
  let body: string;
  let priority: string;

  switch (type) {
    case '48_hour_followup':
      subject = `Follow-up Reminder: ${email.subject}`;
      body = `
        <h3>Follow-up Reminder</h3>
        <p>You have an actionable email that hasn't been responded to in 48 hours:</p>
        <div style="border-left: 4px solid #007acc; padding-left: 16px; margin: 16px 0;">
          <h4>${email.subject}</h4>
          <p><strong>From:</strong> ${email.sender}</p>
          <p><strong>Received:</strong> ${new Date(email.timestamp).toLocaleString()}</p>
          <p><strong>Days since received:</strong> ${daysSinceOriginal}</p>
        </div>
        <p>Consider responding to this email or marking it as resolved if no action is needed.</p>
      `;
      priority = reminderCount === 0 ? 'medium' : 'high';
      break;

    case 'daily_reminder':
      subject = `Daily Reminder: ${email.subject}`;
      body = `
        <h3>Daily Follow-up Reminder</h3>
        <p>This email still requires your attention:</p>
        <div style="border-left: 4px solid #ff9800; padding-left: 16px; margin: 16px 0;">
          <h4>${email.subject}</h4>
          <p><strong>From:</strong> ${email.sender}</p>
          <p><strong>Days overdue:</strong> ${daysSinceOriginal - 2}</p>
          <p><strong>Reminder count:</strong> ${reminderCount + 1}</p>
        </div>
        <p>This is reminder #${reminderCount + 1}. Please take action or mark as resolved.</p>
      `;
      priority = 'high';
      break;

    case 'escalation':
      subject = `URGENT: Escalated Follow-up - ${email.subject}`;
      body = `
        <h3>🚨 Escalated Follow-up</h3>
        <p>This email has been escalated after multiple reminders:</p>
        <div style="border-left: 4px solid #f44336; padding-left: 16px; margin: 16px 0; background-color: #ffebee;">
          <h4>${email.subject}</h4>
          <p><strong>From:</strong> ${email.sender}</p>
          <p><strong>Days overdue:</strong> ${daysSinceOriginal - 2}</p>
          <p><strong>Total reminders sent:</strong> ${reminderCount}</p>
        </div>
        <p><strong>Action required:</strong> This email needs immediate attention or should be delegated/resolved.</p>
      `;
      priority = 'urgent';
      break;

    default:
      subject = `Reminder: ${email.subject}`;
      body = `
        <h3>Email Reminder</h3>
        <p>You have an email that may need attention:</p>
        <div style="border-left: 4px solid #4caf50; padding-left: 16px; margin: 16px 0;">
          <h4>${email.subject}</h4>
          <p><strong>From:</strong> ${email.sender}</p>
        </div>
      `;
      priority = 'medium';
  }

  return { subject, body, priority };
}

/**
 * Send reminder notifications to user
 */
async function sendReminderNotifications(
  user: UserItem, 
  email: EmailItem, 
  content: { subject: string; body: string; priority: string }, 
  type: string
): Promise<void> {
  try {
    const preferences = user.notificationPreferences || {
      emailNotifications: true,
      pushNotifications: true,
      reminderFrequency: 'daily',
    };

    // Send email notification
    if (preferences.emailNotifications) {
      await sendEmailNotification(user.email, content.subject, content.body);
    }

    // Send push notification
    if (preferences.pushNotifications && SNS_TOPIC_ARN) {
      await sendPushNotification(user.userId, content.subject, type, content.priority);
    }

    console.log(`Sent ${type} notifications to user ${user.userId}`);
  } catch (error) {
    console.error('Send reminder notifications error:', error);
    throw error;
  }
}

/**
 * Send email notification via SES
 */
async function sendEmailNotification(toEmail: string, subject: string, htmlBody: string): Promise<void> {
  try {
    const command = new SendEmailCommand({
      Source: FROM_EMAIL,
      Destination: {
        ToAddresses: [toEmail],
      },
      Message: {
        Subject: {
          Data: subject,
          Charset: 'UTF-8',
        },
        Body: {
          Html: {
            Data: htmlBody,
            Charset: 'UTF-8',
          },
          Text: {
            Data: htmlBody.replace(/<[^>]*>/g, ''), // Strip HTML for text version
            Charset: 'UTF-8',
          },
        },
      },
    });

    await sesClient.send(command);
    console.log(`Email notification sent to ${toEmail}`);
  } catch (error) {
    console.error('Send email notification error:', error);
    throw error;
  }
}

/**
 * Send push notification via SNS
 */
async function sendPushNotification(userId: string, message: string, type: string, priority: string): Promise<void> {
  try {
    if (!SNS_TOPIC_ARN) {
      console.warn('SNS topic ARN not configured');
      return;
    }

    const notification = {
      userId,
      type,
      priority,
      message: message.substring(0, 200), // Limit message length
      timestamp: new Date().toISOString(),
    };

    const command = new PublishCommand({
      TopicArn: SNS_TOPIC_ARN,
      Message: JSON.stringify(notification),
      Subject: `Follow-up Reminder - ${priority.toUpperCase()}`,
      MessageAttributes: {
        userId: {
          DataType: 'String',
          StringValue: userId,
        },
        type: {
          DataType: 'String',
          StringValue: type,
        },
        priority: {
          DataType: 'String',
          StringValue: priority,
        },
      },
    });

    await snsClient.send(command);
    console.log(`Push notification sent for user ${userId}`);
  } catch (error) {
    console.error('Send push notification error:', error);
    throw error;
  }
}

/**
 * Update follow-up reminder status
 */
async function updateFollowUpReminderStatus(userId: string, emailId: string, newReminderCount: number): Promise<void> {
  try {
    const command = new UpdateCommand({
      TableName: FOLLOWUPS_TABLE,
      Key: { emailId, userId },
      UpdateExpression: 'SET reminderCount = :reminderCount, #status = :status, lastReminderAt = :lastReminderAt, updatedAt = :updatedAt',
      ExpressionAttributeNames: {
        '#status': 'status',
      },
      ExpressionAttributeValues: {
        ':reminderCount': newReminderCount,
        ':status': 'reminded',
        ':lastReminderAt': new Date().toISOString(),
        ':updatedAt': new Date().toISOString(),
      },
    });

    await docClient.send(command);
    console.log(`Updated follow-up reminder status for email ${emailId}`);
  } catch (error) {
    console.error('Update follow-up reminder status error:', error);
    throw error;
  }
}

/**
 * Send reminder event for tracking
 */
async function sendReminderEvent(userId: string, emailId: string, type: string, reminderCount: number): Promise<void> {
  try {
    const event = {
      Source: 'outlook-assistant.follow-up-reminder',
      DetailType: 'Follow-up Reminder Sent',
      Detail: JSON.stringify({
        userId,
        emailId,
        type,
        reminderCount,
        timestamp: new Date().toISOString(),
      }),
    };

    const command = new PutEventsCommand({
      Entries: [event],
    });

    await eventBridgeClient.send(command);
    console.log(`Sent reminder tracking event for email ${emailId}`);
  } catch (error) {
    console.error('Send reminder event error:', error);
    // Don't throw - tracking is optional
  }
}

/**
 * Get CORS headers
 */
function getCorsHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  };
}