import { APIGatewayProxyEvent, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { ComprehendClient, DetectEntitiesCommand, DetectSentimentCommand } from '@aws-sdk/client-comprehend';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { 
  EmailData, 
  Deadline, 
  EmailItem, 
  ApiResponse,
  EmailProcessorEvent 
} from '../types';

// AWS Clients
const comprehendClient = new ComprehendClient({ region: process.env.AWS_REGION });
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const eventBridgeClient = new EventBridgeClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME || 'outlook-assistant-events';

// Deadline detection patterns
const DEADLINE_KEYWORDS = [
  'deadline', 'due date', 'due by', 'expires', 'expiry', 'expire',
  'submit by', 'complete by', 'finish by', 'deliver by', 'send by',
  'respond by', 'reply by', 'confirm by', 'approve by', 'review by',
  'meeting', 'appointment', 'call', 'conference', 'presentation'
];

const URGENCY_KEYWORDS = {
  urgent: ['urgent', 'asap', 'immediately', 'critical', 'emergency', 'rush'],
  high: ['important', 'priority', 'soon', 'quickly', 'fast'],
  medium: ['please', 'kindly', 'when possible', 'at your convenience'],
  low: ['eventually', 'sometime', 'no rush', 'when you can']
};

const DATE_PATTERNS = [
  // ISO dates: 2024-12-31, 2024/12/31
  /\b(\d{4}[-\/]\d{1,2}[-\/]\d{1,2})\b/g,
  // US dates: 12/31/2024, 12-31-2024
  /\b(\d{1,2}[-\/]\d{1,2}[-\/]\d{4})\b/g,
  // Written dates: December 31, 2024
  /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4})\b/gi,
  // Short written dates: Dec 31, 2024
  /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},?\s+\d{4})\b/gi,
  // Relative dates: tomorrow, next week, next Monday
  /\b(tomorrow|today|next\s+(?:week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/gi,
  // Time expressions: by 5pm, before noon, end of day
  /\b(by\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|before\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|end\s+of\s+(?:day|week|month))\b/gi
];

/**
 * Main Lambda handler for deadline extraction
 */
export const handler = async (
  event: APIGatewayProxyEvent | EventBridgeEvent<string, EmailProcessorEvent>
): Promise<APIGatewayProxyResult | void> => {
  console.log('Deadline extractor event:', JSON.stringify(event, null, 2));

  try {
    // Check if this is an EventBridge event
    if ('source' in event && event.source === 'outlook-assistant.email-processor') {
      await handleEventBridgeEvent(event as EventBridgeEvent<string, EmailProcessorEvent>);
      return;
    }

    // Handle API Gateway event
    const apiEvent = event as APIGatewayProxyEvent;
    return await handleApiGatewayEvent(apiEvent);
  } catch (error) {
    console.error('Deadline extractor error:', error);
    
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
    
    throw error; // Re-throw for EventBridge events
  }
};

/**
 * Handle EventBridge events for automated deadline extraction
 */
async function handleEventBridgeEvent(event: EventBridgeEvent<string, EmailProcessorEvent>): Promise<void> {
  const { emailId, userId, action } = event.detail;
  
  if (action !== 'extract_deadlines') {
    console.log(`Ignoring non-deadline action: ${action}`);
    return;
  }
  
  console.log(`Extracting deadlines for email ${emailId}, user ${userId}`);
  
  await extractDeadlinesForEmail(userId, emailId);
}

/**
 * Handle API Gateway events for manual deadline extraction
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

  if (method === 'POST' && pathParameters.emailId) {
    return await handleExtractDeadlines(userId, pathParameters.emailId, headers);
  }

  return {
    statusCode: 405,
    headers,
    body: JSON.stringify({ error: 'Method not allowed' }),
  };
}

/**
 * Handle manual deadline extraction request
 */
async function handleExtractDeadlines(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const deadlines = await extractDeadlinesForEmail(userId, emailId);

    const response: ApiResponse<{ deadlines: Deadline[] }> = {
      success: true,
      data: { deadlines },
      message: `Extracted ${deadlines.length} deadline(s) from email`,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Extract deadlines error:', error);
    throw error;
  }
}

/**
 * Extract deadlines from a specific email
 */
async function extractDeadlinesForEmail(userId: string, emailId: string): Promise<Deadline[]> {
  try {
    // Get email from DynamoDB
    const emailItem = await getEmailItem(userId, emailId);
    if (!emailItem) {
      throw new Error('Email not found');
    }

    // Create EmailData object for processing
    const emailData: EmailData = {
      id: emailItem.emailId,
      subject: emailItem.subject,
      body: '', // We'll need to fetch the full body from the original email
      sender: emailItem.sender,
      recipients: [],
      timestamp: new Date(emailItem.timestamp),
      attachments: [],
    };

    // Extract deadlines from email content
    const deadlines = await extractDeadlines(emailData);

    // Update email item with extracted deadlines
    await updateEmailWithDeadlines(userId, emailId, deadlines);

    // Schedule reminders for extracted deadlines
    await scheduleDeadlineReminders(userId, emailId, deadlines);

    console.log(`Extracted ${deadlines.length} deadlines from email ${emailId}`);
    return deadlines;
  } catch (error) {
    console.error(`Extract deadlines for email ${emailId} error:`, error);
    throw error;
  }
}

/**
 * Core deadline extraction logic
 */
async function extractDeadlines(emailData: EmailData): Promise<Deadline[]> {
  try {
    const text = `${emailData.subject} ${emailData.body}`;
    const deadlines: Deadline[] = [];

    // Use Amazon Comprehend for entity detection
    const entities = await detectEntitiesWithComprehend(text);
    
    // Extract date entities and deadline keywords
    const dateEntities = entities.filter(entity => 
      entity.Type === 'DATE' && entity.Score && entity.Score > 0.7
    );

    // Use regex patterns for additional date detection
    const regexDates = extractDatesWithRegex(text);

    // Combine Comprehend and regex results
    const allDates = [...dateEntities.map(e => e.Text || ''), ...regexDates];
    const uniqueDates = [...new Set(allDates)];

    // Process each detected date
    for (const dateText of uniqueDates) {
      const parsedDate = parseDate(dateText);
      if (parsedDate && parsedDate > new Date()) {
        // Check if this date is associated with deadline keywords
        const context = getDateContext(text, dateText);
        const hasDeadlineKeywords = DEADLINE_KEYWORDS.some(keyword => 
          context.toLowerCase().includes(keyword.toLowerCase())
        );

        if (hasDeadlineKeywords) {
          const priority = determinePriority(context, parsedDate);
          const description = extractDeadlineDescription(context, dateText);

          const deadline: Deadline = {
            date: parsedDate,
            description,
            priority,
            emailId: emailData.id,
            reminderScheduled: false,
          };

          deadlines.push(deadline);
        }
      }
    }

    return deadlines;
  } catch (error) {
    console.error('Extract deadlines error:', error);
    return [];
  }
}

/**
 * Use Amazon Comprehend for entity detection
 */
async function detectEntitiesWithComprehend(text: string): Promise<any[]> {
  try {
    // Truncate text if too long (Comprehend has limits)
    const truncatedText = text.length > 5000 ? text.substring(0, 5000) : text;

    const command = new DetectEntitiesCommand({
      Text: truncatedText,
      LanguageCode: 'en',
    });

    const response = await comprehendClient.send(command);
    return response.Entities || [];
  } catch (error) {
    console.error('Comprehend entity detection error:', error);
    return [];
  }
}

/**
 * Extract dates using regex patterns
 */
function extractDatesWithRegex(text: string): string[] {
  const dates: string[] = [];

  for (const pattern of DATE_PATTERNS) {
    const matches = text.match(pattern);
    if (matches) {
      dates.push(...matches);
    }
  }

  return dates;
}

/**
 * Parse date string into Date object
 */
function parseDate(dateText: string): Date | null {
  try {
    // Handle relative dates
    const lowerText = dateText.toLowerCase();
    const now = new Date();

    if (lowerText.includes('tomorrow')) {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      return tomorrow;
    }

    if (lowerText.includes('today')) {
      return now;
    }

    if (lowerText.includes('next week')) {
      const nextWeek = new Date(now);
      nextWeek.setDate(nextWeek.getDate() + 7);
      return nextWeek;
    }

    if (lowerText.includes('next month')) {
      const nextMonth = new Date(now);
      nextMonth.setMonth(nextMonth.getMonth() + 1);
      return nextMonth;
    }

    // Handle specific days of the week
    const dayMatch = lowerText.match(/next\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/);
    if (dayMatch) {
      const targetDay = dayMatch[1];
      const daysOfWeek = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      const targetDayIndex = daysOfWeek.indexOf(targetDay);
      const currentDayIndex = now.getDay();
      
      let daysUntilTarget = targetDayIndex - currentDayIndex;
      if (daysUntilTarget <= 0) {
        daysUntilTarget += 7; // Next week
      }
      
      const targetDate = new Date(now);
      targetDate.setDate(targetDate.getDate() + daysUntilTarget);
      return targetDate;
    }

    // Try parsing as regular date
    const parsed = new Date(dateText);
    if (!isNaN(parsed.getTime())) {
      return parsed;
    }

    return null;
  } catch (error) {
    console.error(`Parse date error for "${dateText}":`, error);
    return null;
  }
}

/**
 * Get context around a date mention
 */
function getDateContext(text: string, dateText: string): string {
  const index = text.toLowerCase().indexOf(dateText.toLowerCase());
  if (index === -1) return text;

  const start = Math.max(0, index - 100);
  const end = Math.min(text.length, index + dateText.length + 100);
  
  return text.substring(start, end);
}

/**
 * Determine priority based on context and date proximity
 */
function determinePriority(context: string, date: Date): 'low' | 'medium' | 'high' | 'urgent' {
  const lowerContext = context.toLowerCase();
  const now = new Date();
  const daysUntilDeadline = Math.ceil((date.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

  // Check for urgency keywords
  for (const [priority, keywords] of Object.entries(URGENCY_KEYWORDS)) {
    if (keywords.some(keyword => lowerContext.includes(keyword))) {
      return priority as 'low' | 'medium' | 'high' | 'urgent';
    }
  }

  // Determine priority based on time proximity
  if (daysUntilDeadline <= 1) {
    return 'urgent';
  } else if (daysUntilDeadline <= 3) {
    return 'high';
  } else if (daysUntilDeadline <= 7) {
    return 'medium';
  } else {
    return 'low';
  }
}

/**
 * Extract deadline description from context
 */
function extractDeadlineDescription(context: string, dateText: string): string {
  // Find the sentence containing the date
  const sentences = context.split(/[.!?]+/);
  const relevantSentence = sentences.find(sentence => 
    sentence.toLowerCase().includes(dateText.toLowerCase())
  );

  if (relevantSentence) {
    return relevantSentence.trim();
  }

  // Fallback to context around the date
  return context.trim();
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
 * Update email with extracted deadlines
 */
async function updateEmailWithDeadlines(userId: string, emailId: string, deadlines: Deadline[]): Promise<void> {
  try {
    const command = new UpdateCommand({
      TableName: EMAILS_TABLE,
      Key: { userId, emailId },
      UpdateExpression: 'SET deadlines = :deadlines, deadlinesExtractedAt = :extractedAt',
      ExpressionAttributeValues: {
        ':deadlines': deadlines,
        ':extractedAt': new Date().toISOString(),
      },
    });

    await docClient.send(command);
    console.log(`Updated email ${emailId} with ${deadlines.length} deadlines`);
  } catch (error) {
    console.error('Update email with deadlines error:', error);
    throw error;
  }
}

/**
 * Schedule deadline reminders using EventBridge
 */
async function scheduleDeadlineReminders(userId: string, emailId: string, deadlines: Deadline[]): Promise<void> {
  try {
    for (const deadline of deadlines) {
      // Schedule reminders based on priority
      const reminderTimes = getReminderTimes(deadline);

      for (const reminderTime of reminderTimes) {
        await scheduleReminderEvent(userId, emailId, deadline, reminderTime);
      }
    }
  } catch (error) {
    console.error('Schedule deadline reminders error:', error);
    throw error;
  }
}

/**
 * Get reminder times based on deadline priority
 */
function getReminderTimes(deadline: Deadline): Date[] {
  const reminderTimes: Date[] = [];
  const deadlineTime = deadline.date.getTime();

  switch (deadline.priority) {
    case 'urgent':
      // Remind 1 hour before
      reminderTimes.push(new Date(deadlineTime - (1 * 60 * 60 * 1000)));
      break;
    case 'high':
      // Remind 4 hours and 1 hour before
      reminderTimes.push(new Date(deadlineTime - (4 * 60 * 60 * 1000)));
      reminderTimes.push(new Date(deadlineTime - (1 * 60 * 60 * 1000)));
      break;
    case 'medium':
      // Remind 1 day and 4 hours before
      reminderTimes.push(new Date(deadlineTime - (24 * 60 * 60 * 1000)));
      reminderTimes.push(new Date(deadlineTime - (4 * 60 * 60 * 1000)));
      break;
    case 'low':
      // Remind 3 days and 1 day before
      reminderTimes.push(new Date(deadlineTime - (3 * 24 * 60 * 60 * 1000)));
      reminderTimes.push(new Date(deadlineTime - (24 * 60 * 60 * 1000)));
      break;
  }

  // Filter out past reminder times
  const now = new Date();
  return reminderTimes.filter(time => time > now);
}

/**
 * Schedule a reminder event
 */
async function scheduleReminderEvent(
  userId: string, 
  emailId: string, 
  deadline: Deadline, 
  reminderTime: Date
): Promise<void> {
  try {
    const eventDetail = {
      userId,
      emailId,
      deadline,
      reminderTime: reminderTime.toISOString(),
      type: 'deadline_reminder',
    };

    const command = new PutEventsCommand({
      Entries: [
        {
          Source: 'outlook-assistant.deadline-extractor',
          DetailType: 'Deadline Reminder Scheduled',
          Detail: JSON.stringify(eventDetail),
          EventBusName: EVENT_BUS_NAME,
        },
      ],
    });

    await eventBridgeClient.send(command);
    console.log(`Scheduled reminder for deadline at ${reminderTime.toISOString()}`);
  } catch (error) {
    console.error('Schedule reminder event error:', error);
    throw error;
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