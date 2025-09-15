import { EventBridgeEvent, SNSEvent, SQSEvent } from 'aws-lambda';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import { SESClient, SendEmailCommand, SendTemplatedEmailCommand } from '@aws-sdk/client-ses';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { 
  UserItem, 
  EmailItem, 
  NotificationEvent,
  NotificationPreferences,
  NotificationTemplate,
  NotificationDeliveryResult
} from '../types';

// AWS Clients
const snsClient = new SNSClient({ region: process.env.AWS_REGION });
const sesClient = new SESClient({ region: process.env.AWS_REGION });
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);

// Environment variables
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'outlook-assistant-users';
const NOTIFICATIONS_TABLE = process.env.NOTIFICATIONS_TABLE_NAME || 'outlook-assistant-notifications';
const SNS_TOPIC_ARN = process.env.SNS_TOPIC_ARN;
const SES_FROM_EMAIL = process.env.SES_FROM_EMAIL || 'noreply@outlook-assistant.com';
const WEB_PUSH_TOPIC_ARN = process.env.WEB_PUSH_TOPIC_ARN;

/**
 * Main Lambda handler for notification service
 */
export const handler = async (
  event: EventBridgeEvent<string, NotificationEvent> | SNSEvent | SQSEvent
): Promise<void> => {
  console.log('Notification service event:', JSON.stringify(event, null, 2));

  try {
    // Handle EventBridge events (notification requests)
    if ('source' in event && event.source?.startsWith('outlook-assistant')) {
      await handleNotificationRequest(event as EventBridgeEvent<string, NotificationEvent>);
      return;
    }

    // Handle SNS events (web push notifications)
    if ('Records' in event && event.Records[0] && 'EventSource' in event.Records[0] && event.Records[0].EventSource === 'aws:sns') {
      await handleSNSEvent(event as SNSEvent);
      return;
    }

    // Handle SQS events (batch processing)
    if ('Records' in event && event.Records[0] && 'eventSource' in event.Records[0] && event.Records[0].eventSource === 'aws:sqs') {
      await handleSQSEvent(event as SQSEvent);
      return;
    }

    console.warn('Unknown event type:', event);
  } catch (error) {
    console.error('Notification service error:', error);
    throw error;
  }
};

/**
 * Handle notification request from EventBridge
 */
async function handleNotificationRequest(
  event: EventBridgeEvent<string, NotificationEvent>
): Promise<void> {
  try {
    const notificationData = event.detail;
    console.log(`Processing notification request for user ${notificationData.userId}`);

    // Get user preferences
    const user = await getUserItem(notificationData.userId);
    if (!user) {
      console.error('User not found for notification');
      return;
    }

    // Check if user wants this type of notification
    if (!shouldSendNotification(user, notificationData)) {
      console.log(`Notification filtered out by user preferences: ${notificationData.type}`);
      return;
    }

    // Send notifications based on user preferences
    const deliveryResults = await sendNotifications(user, notificationData);

    // Log notification delivery
    await logNotificationDelivery(notificationData, deliveryResults);

    console.log(`Successfully processed notification for ${notificationData.userId}`);
  } catch (error) {
    console.error('Handle notification request error:', error);
    throw error;
  }
}

/**
 * Handle SNS events for web push notifications
 */
async function handleSNSEvent(event: SNSEvent): Promise<void> {
  try {
    for (const record of event.Records) {
      const message = JSON.parse(record.Sns.Message);
      console.log(`Processing SNS notification: ${message.type}`);

      // Process web push notification
      await processWebPushNotification(message);
    }
  } catch (error) {
    console.error('Handle SNS event error:', error);
    throw error;
  }
}

/**
 * Handle SQS events for batch notification processing
 */
async function handleSQSEvent(event: SQSEvent): Promise<void> {
  try {
    for (const record of event.Records) {
      const notificationData = JSON.parse(record.body) as NotificationEvent;
      console.log(`Processing batched notification: ${notificationData.type}`);

      // Process notification with retry logic
      await processNotificationWithRetry(notificationData);
    }
  } catch (error) {
    console.error('Handle SQS event error:', error);
    throw error;
  }
}

/**
 * Check if notification should be sent based on user preferences
 */
function shouldSendNotification(user: UserItem, notification: NotificationEvent): boolean {
  const preferences = user.configuration?.preferences?.notificationTypes || [];
  
  // Check if notification type is enabled
  if (!preferences.includes(notification.type)) {
    return false;
  }

  // Check priority filtering
  const minPriority = user.configuration?.preferences?.minNotificationPriority || 'low';
  const priorityLevels = { low: 1, medium: 2, high: 3, urgent: 4 };
  
  const notificationPriority = priorityLevels[notification.priority as keyof typeof priorityLevels] || 1;
  const userMinPriority = priorityLevels[minPriority as keyof typeof priorityLevels] || 1;

  return notificationPriority >= userMinPriority;
}

/**
 * Send notifications via multiple channels
 */
async function sendNotifications(
  user: UserItem,
  notification: NotificationEvent
): Promise<NotificationDeliveryResult[]> {
  const results: NotificationDeliveryResult[] = [];
  const enabledChannels = user.configuration?.preferences?.notificationChannels || ['email'];

  // Send email notification
  if (enabledChannels.includes('email')) {
    try {
      await sendEmailNotification(user, notification);
      results.push({
        channel: 'email',
        success: true,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Email notification failed:', error);
      results.push({
        channel: 'email',
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
    }
  }

  // Send web push notification
  if (enabledChannels.includes('push')) {
    try {
      await sendWebPushNotification(user, notification);
      results.push({
        channel: 'push',
        success: true,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Web push notification failed:', error);
      results.push({
        channel: 'push',
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
    }
  }

  // Send SMS notification (if enabled and phone number available)
  if (enabledChannels.includes('sms') && user.phoneNumber) {
    try {
      await sendSMSNotification(user, notification);
      results.push({
        channel: 'sms',
        success: true,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      console.error('SMS notification failed:', error);
      results.push({
        channel: 'sms',
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
    }
  }

  return results;
}

/**
 * Send email notification via SES
 */
async function sendEmailNotification(
  user: UserItem,
  notification: NotificationEvent
): Promise<void> {
  try {
    const template = getNotificationTemplate(notification.type);
    const { subject, htmlBody, textBody } = formatNotificationContent(template, notification);

    const command = new SendEmailCommand({
      Source: SES_FROM_EMAIL,
      Destination: {
        ToAddresses: [user.email],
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
            Data: textBody,
            Charset: 'UTF-8',
          },
        },
      },
      Tags: [
        {
          Name: 'NotificationType',
          Value: notification.type,
        },
        {
          Name: 'Priority',
          Value: notification.priority,
        },
      ],
    });

    await sesClient.send(command);
    console.log(`Email notification sent to ${user.email}`);
  } catch (error) {
    console.error('Send email notification error:', error);
    throw error;
  }
}

/**
 * Send web push notification via SNS
 */
async function sendWebPushNotification(
  user: UserItem,
  notification: NotificationEvent
): Promise<void> {
  try {
    if (!WEB_PUSH_TOPIC_ARN) {
      console.log('Web push topic ARN not configured');
      return;
    }

    const pushPayload = {
      userId: user.userId,
      title: getNotificationTitle(notification),
      body: notification.message,
      icon: '/icons/notification-icon.png',
      badge: '/icons/badge-icon.png',
      tag: notification.type,
      data: {
        notificationId: notification.id,
        type: notification.type,
        priority: notification.priority,
        timestamp: notification.timestamp,
      },
      actions: getNotificationActions(notification),
    };

    const command = new PublishCommand({
      TopicArn: WEB_PUSH_TOPIC_ARN,
      Message: JSON.stringify(pushPayload),
      Subject: 'Outlook Assistant Notification',
      MessageAttributes: {
        userId: {
          DataType: 'String',
          StringValue: user.userId,
        },
        type: {
          DataType: 'String',
          StringValue: notification.type,
        },
        priority: {
          DataType: 'String',
          StringValue: notification.priority,
        },
      },
    });

    await snsClient.send(command);
    console.log(`Web push notification sent for user ${user.userId}`);
  } catch (error) {
    console.error('Send web push notification error:', error);
    throw error;
  }
}

/**
 * Send SMS notification via SNS
 */
async function sendSMSNotification(
  user: UserItem,
  notification: NotificationEvent
): Promise<void> {
  try {
    if (!user.phoneNumber) {
      console.log('No phone number available for SMS notification');
      return;
    }

    const smsMessage = formatSMSMessage(notification);

    const command = new PublishCommand({
      PhoneNumber: user.phoneNumber,
      Message: smsMessage,
      MessageAttributes: {
        'AWS.SNS.SMS.SenderID': {
          DataType: 'String',
          StringValue: 'OutlookAI',
        },
        'AWS.SNS.SMS.SMSType': {
          DataType: 'String',
          StringValue: 'Transactional',
        },
      },
    });

    await snsClient.send(command);
    console.log(`SMS notification sent to ${user.phoneNumber}`);
  } catch (error) {
    console.error('Send SMS notification error:', error);
    throw error;
  }
}

/**
 * Get notification template based on type
 */
function getNotificationTemplate(type: string): NotificationTemplate {
  const templates: Record<string, NotificationTemplate> = {
    deadline_reminder: {
      subject: '⏰ Deadline Reminder - {{deadline.description}}',
      htmlTemplate: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <div style="background-color: {{priorityColor}}; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
            <h2 style="margin: 0;">{{priorityIcon}} Deadline Reminder</h2>
          </div>
          <div style="background-color: #f9f9f9; padding: 20px; border-radius: 0 0 8px 8px;">
            <p style="font-size: 16px; margin-bottom: 15px;">{{message}}</p>
            <div style="border-left: 4px solid {{priorityColor}}; padding-left: 15px; margin: 20px 0;">
              <p><strong>Subject:</strong> {{emailSubject}}</p>
              <p><strong>From:</strong> {{emailSender}}</p>
              <p><strong>Deadline:</strong> {{deadline.date}}</p>
              <p><strong>Priority:</strong> {{priority}}</p>
            </div>
            <div style="text-align: center; margin-top: 30px;">
              <a href="{{actionUrl}}" style="background-color: {{priorityColor}}; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block;">View Email</a>
            </div>
          </div>
        </div>
      `,
      textTemplate: `
DEADLINE REMINDER

{{message}}

Email Details:
- Subject: {{emailSubject}}
- From: {{emailSender}}
- Deadline: {{deadline.date}}
- Priority: {{priority}}

View email: {{actionUrl}}
      `,
    },
    follow_up_reminder: {
      subject: '📬 Follow-up Reminder - {{emailSubject}}',
      htmlTemplate: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <div style="background-color: #007bff; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
            <h2 style="margin: 0;">📬 Follow-up Reminder</h2>
          </div>
          <div style="background-color: #f9f9f9; padding: 20px; border-radius: 0 0 8px 8px;">
            <p style="font-size: 16px; margin-bottom: 15px;">{{message}}</p>
            <div style="border-left: 4px solid #007bff; padding-left: 15px; margin: 20px 0;">
              <p><strong>Subject:</strong> {{emailSubject}}</p>
              <p><strong>From:</strong> {{emailSender}}</p>
              <p><strong>Sent:</strong> {{emailDate}}</p>
            </div>
            <div style="text-align: center; margin-top: 30px;">
              <a href="{{actionUrl}}" style="background-color: #007bff; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block; margin-right: 10px;">Reply Now</a>
              <a href="{{snoozeUrl}}" style="background-color: #6c757d; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block;">Snooze</a>
            </div>
          </div>
        </div>
      `,
      textTemplate: `
FOLLOW-UP REMINDER

{{message}}

Email Details:
- Subject: {{emailSubject}}
- From: {{emailSender}}
- Sent: {{emailDate}}

Reply: {{actionUrl}}
Snooze: {{snoozeUrl}}
      `,
    },
    classification_complete: {
      subject: '📋 Email Classification Complete',
      htmlTemplate: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <div style="background-color: #28a745; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
            <h2 style="margin: 0;">📋 Email Processing Complete</h2>
          </div>
          <div style="background-color: #f9f9f9; padding: 20px; border-radius: 0 0 8px 8px;">
            <p style="font-size: 16px; margin-bottom: 15px;">{{message}}</p>
            <div style="border-left: 4px solid #28a745; padding-left: 15px; margin: 20px 0;">
              <p><strong>Emails Processed:</strong> {{processedCount}}</p>
              <p><strong>Actionable:</strong> {{actionableCount}}</p>
              <p><strong>Non-actionable:</strong> {{nonActionableCount}}</p>
            </div>
          </div>
        </div>
      `,
      textTemplate: `
EMAIL PROCESSING COMPLETE

{{message}}

Summary:
- Emails Processed: {{processedCount}}
- Actionable: {{actionableCount}}
- Non-actionable: {{nonActionableCount}}
      `,
    },
  };

  return templates[type] || templates.deadline_reminder;
}

/**
 * Format notification content using template
 */
function formatNotificationContent(
  template: NotificationTemplate,
  notification: NotificationEvent
): { subject: string; htmlBody: string; textBody: string } {
  const context = {
    ...notification,
    priorityColor: getPriorityColor(notification.priority),
    priorityIcon: getPriorityIcon(notification.priority),
    actionUrl: `${process.env.FRONTEND_URL}/emails/${notification.emailId}`,
    snoozeUrl: `${process.env.FRONTEND_URL}/snooze/${notification.id}`,
  };

  const subject = replaceTemplateVariables(template.subject, context);
  const htmlBody = replaceTemplateVariables(template.htmlTemplate, context);
  const textBody = replaceTemplateVariables(template.textTemplate, context);

  return { subject, htmlBody, textBody };
}

/**
 * Replace template variables with actual values
 */
function replaceTemplateVariables(template: string, context: any): string {
  return template.replace(/\{\{([^}]+)\}\}/g, (match, path) => {
    const value = getNestedValue(context, path.trim());
    return value !== undefined ? String(value) : match;
  });
}

/**
 * Get nested object value by path
 */
function getNestedValue(obj: any, path: string): any {
  return path.split('.').reduce((current, key) => current?.[key], obj);
}

/**
 * Get priority color for styling
 */
function getPriorityColor(priority: string): string {
  const colors = {
    urgent: '#dc3545',
    high: '#fd7e14',
    medium: '#ffc107',
    low: '#28a745',
  };
  return colors[priority as keyof typeof colors] || colors.medium;
}

/**
 * Get priority icon
 */
function getPriorityIcon(priority: string): string {
  const icons = {
    urgent: '🚨',
    high: '⚠️',
    medium: '📋',
    low: '📝',
  };
  return icons[priority as keyof typeof icons] || icons.medium;
}

/**
 * Get notification title for web push
 */
function getNotificationTitle(notification: NotificationEvent): string {
  const titles = {
    deadline_reminder: 'Deadline Reminder',
    follow_up_reminder: 'Follow-up Reminder',
    classification_complete: 'Email Processing Complete',
    external_response_needed: 'Response Needed',
  };
  return titles[notification.type as keyof typeof titles] || 'Outlook Assistant';
}

/**
 * Get notification actions for web push
 */
function getNotificationActions(notification: NotificationEvent): any[] {
  const baseActions = [
    {
      action: 'view',
      title: 'View',
      icon: '/icons/view-icon.png',
    },
    {
      action: 'dismiss',
      title: 'Dismiss',
      icon: '/icons/dismiss-icon.png',
    },
  ];

  if (notification.type === 'follow_up_reminder') {
    baseActions.unshift({
      action: 'reply',
      title: 'Reply',
      icon: '/icons/reply-icon.png',
    });
  }

  return baseActions;
}

/**
 * Format SMS message
 */
function formatSMSMessage(notification: NotificationEvent): string {
  const maxLength = 160;
  let message = `Outlook Assistant: ${notification.message}`;
  
  if (message.length > maxLength) {
    message = message.substring(0, maxLength - 3) + '...';
  }
  
  return message;
}

/**
 * Process web push notification
 */
async function processWebPushNotification(message: any): Promise<void> {
  try {
    // Implementation for web push processing
    // This would integrate with a web push service like Firebase FCM
    console.log('Processing web push notification:', message);
    
    // For now, just log the notification
    // In a real implementation, this would send to FCM or similar service
  } catch (error) {
    console.error('Process web push notification error:', error);
    throw error;
  }
}

/**
 * Process notification with retry logic
 */
async function processNotificationWithRetry(
  notification: NotificationEvent,
  maxRetries: number = 3
): Promise<void> {
  let retries = 0;
  
  while (retries < maxRetries) {
    try {
      const user = await getUserItem(notification.userId);
      if (!user) {
        console.error('User not found for retry notification');
        return;
      }

      await sendNotifications(user, notification);
      return; // Success, exit retry loop
    } catch (error) {
      retries++;
      console.error(`Notification retry ${retries}/${maxRetries} failed:`, error);
      
      if (retries >= maxRetries) {
        throw error;
      }
      
      // Exponential backoff
      await new Promise(resolve => setTimeout(resolve, Math.pow(2, retries) * 1000));
    }
  }
}

/**
 * Log notification delivery results
 */
async function logNotificationDelivery(
  notification: NotificationEvent,
  results: NotificationDeliveryResult[]
): Promise<void> {
  try {
    const logEntry = {
      notificationId: notification.id,
      userId: notification.userId,
      type: notification.type,
      priority: notification.priority,
      timestamp: new Date().toISOString(),
      deliveryResults: results,
      success: results.every(r => r.success),
    };

    const command = new PutCommand({
      TableName: NOTIFICATIONS_TABLE,
      Item: logEntry,
    });

    await docClient.send(command);
    console.log(`Logged notification delivery: ${notification.id}`);
  } catch (error) {
    console.error('Log notification delivery error:', error);
    // Don't throw - logging failure shouldn't break notification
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
    return (result?.Item as UserItem) || null;
  } catch (error) {
    console.error('Get user item error:', error);
    throw error;
  }
}