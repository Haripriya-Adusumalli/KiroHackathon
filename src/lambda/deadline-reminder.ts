import { EventBridgeEvent, ScheduledEvent } from 'aws-lambda';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SchedulerClient, CreateScheduleCommand, DeleteScheduleCommand } from '@aws-sdk/client-scheduler';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { 
  Deadline, 
  EmailItem, 
  UserItem, 
  NotificationEvent,
  MicrosoftTokens 
} from '../types';

// AWS Clients
const snsClient = new SNSClient({ region: process.env.AWS_REGION });
const sesClient = new SESClient({ region: process.env.AWS_REGION });
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const schedulerClient = new SchedulerClient({ region: process.env.AWS_REGION });
const secretsClient = new SecretsManagerClient({ region: process.env.AWS_REGION });

// Environment variables
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'outlook-assistant-users';
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const SNS_TOPIC_ARN = process.env.SNS_TOPIC_ARN;
const SES_FROM_EMAIL = process.env.SES_FROM_EMAIL || 'noreply@outlook-assistant.com';
const SCHEDULER_ROLE_ARN = process.env.SCHEDULER_ROLE_ARN || '';
const MICROSOFT_OAUTH_SECRET = process.env.MICROSOFT_OAUTH_SECRET_NAME || 'outlook-assistant/microsoft-oauth';

/**
 * Main Lambda handler for deadline reminders
 */
export const handler = async (
  event: EventBridgeEvent<string, any> | ScheduledEvent
): Promise<void> => {
  console.log('Deadline reminder event:', JSON.stringify(event, null, 2));

  try {
    // Handle EventBridge Scheduler events (scheduled reminders)
    if ('source' in event && event.source === 'aws.scheduler') {
      await handleScheduledReminder(event as ScheduledEvent);
      return;
    }

    // Handle custom EventBridge events (reminder scheduling)
    if ('source' in event && event.source === 'outlook-assistant.deadline-extractor') {
      await handleReminderScheduling(event as EventBridgeEvent<string, any>);
      return;
    }

    console.warn('Unknown event type:', event);
  } catch (error) {
    console.error('Deadline reminder error:', error);
    throw error;
  }
};

/**
 * Handle scheduled reminder events from EventBridge Scheduler
 */
async function handleScheduledReminder(event: ScheduledEvent): Promise<void> {
  try {
    // Parse the reminder data from the event
    const reminderData = JSON.parse(event.detail || '{}');
    const { userId, emailId, deadline, type } = reminderData;

    console.log(`Processing scheduled reminder for user ${userId}, email ${emailId}`);

    // Get user and email data
    const [user, emailItem] = await Promise.all([
      getUserItem(userId),
      getEmailItem(userId, emailId),
    ]);

    if (!user || !emailItem) {
      console.error('User or email not found for reminder');
      return;
    }

    // Send reminder notification
    await sendReminderNotification(user, emailItem, deadline, type);

    // Create calendar event if requested
    if (user.configuration?.preferences?.notificationTypes?.includes('calendar')) {
      await createCalendarEvent(user, deadline);
    }

    console.log(`Successfully processed reminder for ${emailId}`);
  } catch (error) {
    console.error('Handle scheduled reminder error:', error);
    throw error;
  }
}

/**
 * Handle reminder scheduling events from deadline extractor
 */
async function handleReminderScheduling(event: EventBridgeEvent<string, any>): Promise<void> {
  try {
    const { userId, emailId, deadline, reminderTime, type } = event.detail;

    console.log(`Scheduling reminder for ${reminderTime}`);

    // Create EventBridge Scheduler schedule
    await createReminderSchedule(userId, emailId, deadline, new Date(reminderTime), type);

    console.log(`Successfully scheduled reminder for ${reminderTime}`);
  } catch (error) {
    console.error('Handle reminder scheduling error:', error);
    throw error;
  }
}

/**
 * Create a reminder schedule using EventBridge Scheduler
 */
async function createReminderSchedule(
  userId: string,
  emailId: string,
  deadline: Deadline,
  reminderTime: Date,
  type: string
): Promise<void> {
  try {
    const scheduleName = `deadline-reminder-${userId}-${emailId}-${reminderTime.getTime()}`;
    
    // Create schedule expression for the specific time
    const scheduleExpression = `at(${reminderTime.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z/, '')})`;

    const reminderPayload = {
      userId,
      emailId,
      deadline,
      type,
      scheduledAt: new Date().toISOString(),
    };

    const command = new CreateScheduleCommand({
      Name: scheduleName,
      ScheduleExpression: scheduleExpression,
      Target: {
        Arn: process.env.REMINDER_LAMBDA_ARN || `arn:aws:lambda:${process.env.AWS_REGION}:${process.env.AWS_ACCOUNT_ID}:function:outlook-assistant-deadline-reminder`,
        RoleArn: SCHEDULER_ROLE_ARN,
        Input: JSON.stringify(reminderPayload),
      },
      FlexibleTimeWindow: {
        Mode: 'OFF',
      },
      Description: `Deadline reminder for email ${emailId}`,
    });

    await schedulerClient.send(command);
    console.log(`Created schedule ${scheduleName} for ${reminderTime.toISOString()}`);
  } catch (error) {
    console.error('Create reminder schedule error:', error);
    throw error;
  }
}

/**
 * Send reminder notification via SNS and SES
 */
async function sendReminderNotification(
  user: UserItem,
  emailItem: EmailItem,
  deadline: Deadline,
  type: string
): Promise<void> {
  try {
    const notificationMessage = createNotificationMessage(emailItem, deadline, type);

    // Send SNS notification for real-time alerts
    if (SNS_TOPIC_ARN && SNS_TOPIC_ARN.length > 0) {
      await sendSNSNotification(user, notificationMessage, deadline.priority);
    }

    // Send email notification
    await sendEmailNotification(user, notificationMessage, deadline);

    console.log(`Sent notifications for deadline reminder`);
  } catch (error) {
    console.error('Send reminder notification error:', error);
    throw error;
  }
}

/**
 * Create notification message based on deadline and type
 */
function createNotificationMessage(emailItem: EmailItem, deadline: Deadline, type: string): string {
  const timeUntilDeadline = getTimeUntilDeadline(deadline.date);
  const urgencyText = getUrgencyText(deadline.priority);

  return `${urgencyText} Deadline Reminder: "${emailItem.subject}" from ${emailItem.sender} is due ${timeUntilDeadline}. ${deadline.description}`;
}

/**
 * Get human-readable time until deadline
 */
function getTimeUntilDeadline(deadlineDate: Date | string): string {
  const now = new Date();
  const deadline = typeof deadlineDate === 'string' ? new Date(deadlineDate) : deadlineDate;
  const timeDiff = deadline.getTime() - now.getTime();
  
  if (timeDiff <= 0) {
    return 'now (overdue)';
  }

  const hours = Math.floor(timeDiff / (1000 * 60 * 60));
  const days = Math.floor(hours / 24);

  if (days > 0) {
    return `in ${days} day${days > 1 ? 's' : ''}`;
  } else if (hours > 0) {
    return `in ${hours} hour${hours > 1 ? 's' : ''}`;
  } else {
    const minutes = Math.floor(timeDiff / (1000 * 60));
    return `in ${minutes} minute${minutes > 1 ? 's' : ''}`;
  }
}

/**
 * Get urgency text based on priority
 */
function getUrgencyText(priority: string): string {
  switch (priority) {
    case 'urgent':
      return '🚨 URGENT';
    case 'high':
      return '⚠️ HIGH PRIORITY';
    case 'medium':
      return '📋 REMINDER';
    case 'low':
      return '📝 NOTICE';
    default:
      return '📋 REMINDER';
  }
}

/**
 * Send SNS notification
 */
async function sendSNSNotification(
  user: UserItem,
  message: string,
  priority: string
): Promise<void> {
  try {
    const command = new PublishCommand({
      TopicArn: SNS_TOPIC_ARN,
      Message: message,
      Subject: `Outlook Assistant - Deadline Reminder`,
      MessageAttributes: {
        userId: {
          DataType: 'String',
          StringValue: user.userId,
        },
        priority: {
          DataType: 'String',
          StringValue: priority,
        },
        type: {
          DataType: 'String',
          StringValue: 'deadline_reminder',
        },
      },
    });

    await snsClient.send(command);
    console.log('SNS notification sent successfully');
  } catch (error) {
    console.error('Send SNS notification error:', error);
    // Don't throw - continue with other notification methods
  }
}

/**
 * Send email notification via SES
 */
async function sendEmailNotification(
  user: UserItem,
  message: string,
  deadline: Deadline
): Promise<void> {
  try {
    const htmlBody = createEmailHTML(message, deadline);
    const textBody = createEmailText(message, deadline);

    const command = new SendEmailCommand({
      Source: SES_FROM_EMAIL,
      Destination: {
        ToAddresses: [user.email],
      },
      Message: {
        Subject: {
          Data: `Deadline Reminder - ${deadline.description}`,
          Charset: 'UTF-8',
        },
        Body: {
          Html: {
            Data: htmlBody,
            Charset: 'UTF-8',
          },
          Text: {
            Data: textBody,
            Charset: 'UTF-8',
          },
        },
      },
    });

    await sesClient.send(command);
    console.log('Email notification sent successfully');
  } catch (error) {
    console.error('Send email notification error:', error);
    // Don't throw - continue with other notification methods
  }
}

/**
 * Create HTML email body
 */
function createEmailHTML(message: string, deadline: Deadline): string {
  const priorityColor = getPriorityColor(deadline.priority);
  
  return `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <title>Deadline Reminder</title>
    </head>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
        <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background-color: ${priorityColor}; color: white; padding: 15px; border-radius: 5px; margin-bottom: 20px;">
                <h2 style="margin: 0;">Deadline Reminder</h2>
            </div>
            
            <div style="background-color: #f9f9f9; padding: 20px; border-radius: 5px; margin-bottom: 20px;">
                <p style="font-size: 16px; margin-bottom: 15px;">${message}</p>
                
                <div style="border-left: 4px solid ${priorityColor}; padding-left: 15px;">
                    <p><strong>Deadline:</strong> ${deadline.date.toLocaleString()}</p>
                    <p><strong>Priority:</strong> ${deadline.priority.toUpperCase()}</p>
                    <p><strong>Description:</strong> ${deadline.description}</p>
                </div>
            </div>
            
            <div style="text-align: center; margin-top: 30px;">
                <p style="font-size: 12px; color: #666;">
                    This is an automated reminder from Outlook Assistant.<br>
                    To manage your notification preferences, please visit your settings.
                </p>
            </div>
        </div>
    </body>
    </html>
  `;
}

/**
 * Create plain text email body
 */
function createEmailText(message: string, deadline: Deadline): string {
  return `
DEADLINE REMINDER

${message}

Deadline Details:
- Date: ${deadline.date.toLocaleString()}
- Priority: ${deadline.priority.toUpperCase()}
- Description: ${deadline.description}

---
This is an automated reminder from Outlook Assistant.
To manage your notification preferences, please visit your settings.
  `.trim();
}

/**
 * Get priority color for HTML emails
 */
function getPriorityColor(priority: string): string {
  switch (priority) {
    case 'urgent':
      return '#dc3545'; // Red
    case 'high':
      return '#fd7e14'; // Orange
    case 'medium':
      return '#ffc107'; // Yellow
    case 'low':
      return '#28a745'; // Green
    default:
      return '#6c757d'; // Gray
  }
}

/**
 * Create calendar event through Microsoft Graph API
 */
async function createCalendarEvent(user: UserItem, deadline: Deadline): Promise<void> {
  try {
    if (!user.microsoftAccessToken) {
      console.log('No Microsoft access token available for calendar event creation');
      return;
    }

    // Ensure deadline.date is a Date object
    const deadlineDate = typeof deadline.date === 'string' ? new Date(deadline.date) : deadline.date;
    
    // Create calendar event 15 minutes before deadline
    const eventStart = new Date(deadlineDate.getTime() - (15 * 60 * 1000));
    const eventEnd = new Date(deadlineDate.getTime());

    const calendarEvent = {
      subject: `Deadline: ${deadline.description}`,
      body: {
        contentType: 'HTML',
        content: `<p>Deadline reminder for: ${deadline.description}</p><p>Priority: ${deadline.priority}</p>`,
      },
      start: {
        dateTime: eventStart.toISOString(),
        timeZone: 'UTC',
      },
      end: {
        dateTime: eventEnd.toISOString(),
        timeZone: 'UTC',
      },
      isReminderOn: true,
      reminderMinutesBeforeStart: 15,
      categories: ['Outlook Assistant', 'Deadline'],
    };

    const response = await fetch('https://graph.microsoft.com/v1.0/me/events', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${user.microsoftAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(calendarEvent),
    });

    if (response.ok) {
      const createdEvent = await response.json();
      console.log(`Created calendar event: ${createdEvent.id}`);
    } else {
      const error = await response.text();
      console.error('Failed to create calendar event:', error);
    }
  } catch (error) {
    console.error('Create calendar event error:', error);
    // Don't throw - calendar event creation is optional
  }
}

/**
 * Get user item from DynamoDB
 */
async function getUserItem(userId: string): Promise<UserItem | null> {
  try {
    const command = new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId },
    });

    const result = await docClient.send(command);
    return result.Item as UserItem || null;
  } catch (error) {
    console.error('Get user item error:', error);
    throw error;
  }
}

/**
 * Get email item from DynamoDB
 */
async function getEmailItem(userId: string, emailId: string): Promise<EmailItem | null> {
  try {
    const command = new GetCommand({
      TableName: EMAILS_TABLE,
      Key: { userId, emailId },
    });

    const result = await docClient.send(command);
    return result.Item as EmailItem || null;
  } catch (error) {
    console.error('Get email item error:', error);
    throw error;
  }
}

/**
 * Delete a scheduled reminder
 */
export async function deleteReminderSchedule(scheduleName: string): Promise<void> {
  try {
    const command = new DeleteScheduleCommand({
      Name: scheduleName,
    });

    await schedulerClient.send(command);
    console.log(`Deleted schedule ${scheduleName}`);
  } catch (error) {
    console.error('Delete reminder schedule error:', error);
    throw error;
  }
}