import { APIGatewayProxyEvent, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { EmailItem, FollowUpItem, ApiResponse } from '../types';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const sfnClient = new SFNClient({ region: process.env.AWS_REGION });
const eventBridgeClient = new EventBridgeClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const FOLLOWUPS_TABLE = process.env.FOLLOWUPS_TABLE_NAME || 'outlook-assistant-followups';
const CONVERSATIONS_TABLE = process.env.CONVERSATIONS_TABLE_NAME || 'outlook-assistant-conversations';
const FOLLOWUP_WORKFLOW_ARN = process.env.FOLLOWUP_WORKFLOW_ARN;
const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME || 'outlook-assistant-events';

interface ConversationItem {
  conversationId: string;
  userId: string;
  subject: string;
  participants: string[];
  lastEmailId: string;
  lastEmailTimestamp: string;
  lastResponseTimestamp?: string;
  isWaitingForResponse: boolean;
  emailCount: number;
  createdAt: string;
  updatedAt: string;
}

interface FollowUpDetectorEvent {
  action: 'detect_followups' | 'check_conversations' | 'process_email_thread';
  userId?: string;
  emailId?: string;
  conversationId?: string;
}

/**
 * Main Lambda handler for follow-up detection
 */
export const handler = async (
  event: APIGatewayProxyEvent | EventBridgeEvent<string, FollowUpDetectorEvent>
): Promise<APIGatewayProxyResult | void> => {
  console.log('Follow-up detector event:', JSON.stringify(event, null, 2));

  try {
    // Check if this is an EventBridge event
    if ('source' in event && event.source === 'outlook-assistant.followup-detector') {
      await handleEventBridgeEvent(event as EventBridgeEvent<string, FollowUpDetectorEvent>);
      return;
    }

    // Handle API Gateway event
    const apiEvent = event as APIGatewayProxyEvent;
    return await handleApiGatewayEvent(apiEvent);
  } catch (error) {
    console.error('Follow-up detector error:', error);
    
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
 * Handle EventBridge events for automated follow-up detection
 */
async function handleEventBridgeEvent(event: EventBridgeEvent<string, FollowUpDetectorEvent>): Promise<void> {
  const { action, userId, emailId, conversationId } = event.detail;
  
  console.log(`Processing EventBridge event: ${action}`);
  
  switch (action) {
    case 'detect_followups':
      if (userId) {
        await detectPendingFollowUps(userId);
      } else {
        await detectAllPendingFollowUps();
      }
      break;
    case 'check_conversations':
      if (userId) {
        await checkUserConversations(userId);
      } else {
        await checkAllConversations();
      }
      break;
    case 'process_email_thread':
      if (userId && emailId) {
        await processEmailThread(userId, emailId);
      }
      break;
    default:
      console.warn(`Unknown action: ${action}`);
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
    case 'GET':
      if (pathParameters.conversationId) {
        return await handleGetConversation(userId, pathParameters.conversationId, headers);
      }
      return await handleGetFollowUps(userId, event.queryStringParameters, headers);
    
    case 'POST':
      if (pathParameters.emailId) {
        return await handleProcessEmailThread(userId, pathParameters.emailId, headers);
      }
      return await handleDetectFollowUps(userId, headers);
    
    case 'PUT':
      if (pathParameters.followUpId) {
        return await handleUpdateFollowUp(userId, pathParameters.followUpId, event.body, headers);
      }
      break;
    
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
 * Get follow-ups for a user
 */
async function handleGetFollowUps(
  userId: string, 
  queryParams: { [key: string]: string | undefined } | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const status = queryParams?.status || 'pending';
    const limit = parseInt(queryParams?.limit || '50');

    const command = new QueryCommand({
      TableName: FOLLOWUPS_TABLE,
      IndexName: 'UserStatusIndex',
      KeyConditionExpression: 'userId = :userId AND #status = :status',
      ExpressionAttributeNames: {
        '#status': 'status',
      },
      ExpressionAttributeValues: {
        ':userId': userId,
        ':status': status,
      },
      ScanIndexForward: false,
      Limit: limit,
    });

    const result = await docClient.send(command);

    const response: ApiResponse<{ followUps: FollowUpItem[] }> = {
      success: true,
      data: {
        followUps: result.Items as FollowUpItem[],
      },
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get follow-ups error:', error);
    throw error;
  }
}

/**
 * Get conversation details
 */
async function handleGetConversation(
  userId: string, 
  conversationId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const command = new GetCommand({
      TableName: CONVERSATIONS_TABLE,
      Key: { conversationId, userId },
    });

    const result = await docClient.send(command);

    if (!result.Item) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Conversation not found' }),
      };
    }

    const response: ApiResponse<ConversationItem> = {
      success: true,
      data: result.Item as ConversationItem,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get conversation error:', error);
    throw error;
  }
}

/**
 * Process email thread for follow-up detection
 */
async function handleProcessEmailThread(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const result = await processEmailThread(userId, emailId);

    const response: ApiResponse<{ conversationId: string; followUpRequired: boolean }> = {
      success: true,
      data: result,
      message: 'Email thread processed successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Process email thread error:', error);
    throw error;
  }
}

/**
 * Detect follow-ups for a user
 */
async function handleDetectFollowUps(
  userId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const followUps = await detectPendingFollowUps(userId);

    const response: ApiResponse<{ detectedFollowUps: FollowUpItem[] }> = {
      success: true,
      data: {
        detectedFollowUps: followUps,
      },
      message: `Detected ${followUps.length} pending follow-ups`,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Detect follow-ups error:', error);
    throw error;
  }
}

/**
 * Update follow-up status
 */
async function handleUpdateFollowUp(
  userId: string, 
  followUpId: string, 
  body: string | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    if (!body) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Request body is required' }),
      };
    }

    const updateData = JSON.parse(body);
    const { status, reminderCount } = updateData;

    const command = new UpdateCommand({
      TableName: FOLLOWUPS_TABLE,
      Key: { emailId: followUpId, userId },
      UpdateExpression: 'SET #status = :status, reminderCount = :reminderCount, updatedAt = :updatedAt',
      ExpressionAttributeNames: {
        '#status': 'status',
      },
      ExpressionAttributeValues: {
        ':status': status,
        ':reminderCount': reminderCount || 0,
        ':updatedAt': new Date().toISOString(),
      },
      ReturnValues: 'ALL_NEW',
    });

    const result = await docClient.send(command);

    const response: ApiResponse<FollowUpItem> = {
      success: true,
      data: result.Attributes as FollowUpItem,
      message: 'Follow-up updated successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Update follow-up error:', error);
    throw error;
  }
}

/**
 * Core follow-up detection logic
 */
async function detectPendingFollowUps(userId: string): Promise<FollowUpItem[]> {
  try {
    console.log(`Detecting pending follow-ups for user ${userId}`);

    // Get actionable emails that haven't been responded to in 48 hours
    const cutoffTime = new Date(Date.now() - 48 * 60 * 60 * 1000); // 48 hours ago
    
    const command = new QueryCommand({
      TableName: EMAILS_TABLE,
      KeyConditionExpression: 'userId = :userId',
      FilterExpression: 'isActionable = :isActionable AND processedAt < :cutoffTime AND followUpRequired = :followUpRequired',
      ExpressionAttributeValues: {
        ':userId': userId,
        ':isActionable': true,
        ':cutoffTime': cutoffTime.toISOString(),
        ':followUpRequired': false, // Not already marked for follow-up
      },
    });

    const result = await docClient.send(command);
    const emails = result.Items as EmailItem[];

    const followUps: FollowUpItem[] = [];

    for (const email of emails) {
      // Check if this email is part of a conversation that needs follow-up
      const conversationId = generateConversationId(email.subject);
      const needsFollowUp = await checkIfEmailNeedsFollowUp(userId, email, conversationId);

      if (needsFollowUp) {
        const followUp = await createFollowUpItem(userId, email);
        followUps.push(followUp);

        // Start Step Functions workflow for this follow-up
        if (FOLLOWUP_WORKFLOW_ARN) {
          await startFollowUpWorkflow(followUp);
        }
      }
    }

    console.log(`Detected ${followUps.length} pending follow-ups for user ${userId}`);
    return followUps;
  } catch (error) {
    console.error('Detect pending follow-ups error:', error);
    throw error;
  }
}

/**
 * Detect all pending follow-ups across all users
 */
async function detectAllPendingFollowUps(): Promise<void> {
  try {
    console.log('Detecting pending follow-ups for all users');

    // Get all users with actionable emails
    const command = new ScanCommand({
      TableName: EMAILS_TABLE,
      FilterExpression: 'isActionable = :isActionable AND followUpRequired = :followUpRequired',
      ExpressionAttributeValues: {
        ':isActionable': true,
        ':followUpRequired': false,
      },
      ProjectionExpression: 'userId',
    });

    const result = await docClient.send(command);
    const userIds = [...new Set((result.Items || []).map(item => item.userId))];

    console.log(`Processing follow-ups for ${userIds.length} users`);

    // Process each user
    for (const userId of userIds) {
      try {
        await detectPendingFollowUps(userId as string);
      } catch (error) {
        console.error(`Error processing follow-ups for user ${userId}:`, error);
        // Continue with other users
      }
    }
  } catch (error) {
    console.error('Detect all pending follow-ups error:', error);
    throw error;
  }
}

/**
 * Check if an email needs follow-up
 */
async function checkIfEmailNeedsFollowUp(
  userId: string, 
  email: EmailItem, 
  conversationId: string
): Promise<boolean> {
  try {
    // Check if there's already a follow-up for this email
    const existingFollowUp = await getExistingFollowUp(userId, email.emailId);
    if (existingFollowUp) {
      return false;
    }

    // Get conversation to check for recent responses
    const conversation = await getOrCreateConversation(userId, email, conversationId);
    
    // Check if there has been a response in the conversation thread
    const hasRecentResponse = await checkForRecentResponse(userId, conversationId, email.timestamp);
    
    if (hasRecentResponse) {
      return false;
    }

    // Check if email contains action-requiring keywords
    const requiresAction = checkIfEmailRequiresAction(email);
    
    return requiresAction;
  } catch (error) {
    console.error('Check if email needs follow-up error:', error);
    return false;
  }
}

/**
 * Check if email requires action based on content analysis
 */
function checkIfEmailRequiresAction(email: EmailItem): boolean {
  const actionKeywords = [
    'please respond', 'need response', 'waiting for', 'action required',
    'please confirm', 'let me know', 'get back to me', 'follow up',
    'deadline', 'urgent', 'asap', 'time sensitive', 'please review'
  ];

  const subject = email.subject.toLowerCase();
  const hasActionKeywords = actionKeywords.some(keyword => subject.includes(keyword));

  // Also check if it's marked as actionable by the classification system
  return email.isActionable || hasActionKeywords;
}

/**
 * Get existing follow-up for an email
 */
async function getExistingFollowUp(userId: string, emailId: string): Promise<FollowUpItem | null> {
  try {
    const command = new GetCommand({
      TableName: FOLLOWUPS_TABLE,
      Key: { emailId, userId },
    });

    const result = await docClient.send(command);
    return result.Item as FollowUpItem || null;
  } catch (error) {
    console.error('Get existing follow-up error:', error);
    return null;
  }
}

/**
 * Create a follow-up item
 */
async function createFollowUpItem(userId: string, email: EmailItem): Promise<FollowUpItem> {
  try {
    const now = new Date();
    const reminderDate = new Date(now.getTime() + 24 * 60 * 60 * 1000); // 24 hours from now

    const followUp: FollowUpItem = {
      emailId: email.emailId,
      originalDate: new Date(email.timestamp),
      reminderDate,
      status: 'pending',
      reminderCount: 0,
    };

    // Store in DynamoDB
    const command = new PutCommand({
      TableName: FOLLOWUPS_TABLE,
      Item: {
        ...followUp,
        userId,
        originalDate: followUp.originalDate.toISOString(),
        reminderDate: followUp.reminderDate.toISOString(),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    });

    await docClient.send(command);

    // Update email to mark follow-up required
    await updateEmailFollowUpStatus(userId, email.emailId, true);

    console.log(`Created follow-up for email ${email.emailId}`);
    return followUp;
  } catch (error) {
    console.error('Create follow-up item error:', error);
    throw error;
  }
}

/**
 * Update email follow-up status
 */
async function updateEmailFollowUpStatus(userId: string, emailId: string, followUpRequired: boolean): Promise<void> {
  try {
    const command = new UpdateCommand({
      TableName: EMAILS_TABLE,
      Key: { userId, emailId },
      UpdateExpression: 'SET followUpRequired = :followUpRequired',
      ExpressionAttributeValues: {
        ':followUpRequired': followUpRequired,
      },
    });

    await docClient.send(command);
  } catch (error) {
    console.error('Update email follow-up status error:', error);
    throw error;
  }
}

/**
 * Process email thread for conversation tracking
 */
async function processEmailThread(userId: string, emailId: string): Promise<{ conversationId: string; followUpRequired: boolean }> {
  try {
    console.log(`Processing email thread for email ${emailId}, user ${userId}`);

    // Get the email
    const email = await getEmailById(userId, emailId);
    if (!email) {
      throw new Error('Email not found');
    }

    // Generate conversation ID based on subject
    const conversationId = generateConversationId(email.subject);

    // Get or create conversation
    const conversation = await getOrCreateConversation(userId, email, conversationId);

    // Update conversation with this email
    await updateConversationWithEmail(conversation, email);

    // Check if follow-up is required
    const followUpRequired = await checkIfEmailNeedsFollowUp(userId, email, conversationId);

    return { conversationId, followUpRequired };
  } catch (error) {
    console.error('Process email thread error:', error);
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
 * Generate conversation ID from email subject
 */
function generateConversationId(subject: string): string {
  // Remove common prefixes and normalize
  const normalized = subject
    .replace(/^(re:|fwd?:|fw:)\s*/i, '')
    .toLowerCase()
    .trim();
  
  // Create a hash-like ID from the normalized subject
  return Buffer.from(normalized).toString('base64').replace(/[^a-zA-Z0-9]/g, '').substring(0, 20);
}

/**
 * Get or create conversation
 */
async function getOrCreateConversation(userId: string, email: EmailItem, conversationId: string): Promise<ConversationItem> {
  try {
    // Try to get existing conversation
    const getCommand = new GetCommand({
      TableName: CONVERSATIONS_TABLE,
      Key: { conversationId, userId },
    });

    const result = await docClient.send(getCommand);

    if (result.Item) {
      return result.Item as ConversationItem;
    }

    // Create new conversation
    const now = new Date().toISOString();
    const conversation: ConversationItem = {
      conversationId,
      userId,
      subject: email.subject,
      participants: [email.sender, ...getEmailRecipients(email)],
      lastEmailId: email.emailId,
      lastEmailTimestamp: email.timestamp,
      isWaitingForResponse: email.isActionable,
      emailCount: 1,
      createdAt: now,
      updatedAt: now,
    };

    const putCommand = new PutCommand({
      TableName: CONVERSATIONS_TABLE,
      Item: conversation,
    });

    await docClient.send(putCommand);
    console.log(`Created new conversation ${conversationId}`);

    return conversation;
  } catch (error) {
    console.error('Get or create conversation error:', error);
    throw error;
  }
}

/**
 * Get email recipients from email item
 */
function getEmailRecipients(email: EmailItem): string[] {
  // In a real implementation, you would extract recipients from the email data
  // For now, we'll return an empty array as recipients aren't stored in EmailItem
  return [];
}

/**
 * Update conversation with new email
 */
async function updateConversationWithEmail(conversation: ConversationItem, email: EmailItem): Promise<void> {
  try {
    const command = new UpdateCommand({
      TableName: CONVERSATIONS_TABLE,
      Key: { conversationId: conversation.conversationId, userId: conversation.userId },
      UpdateExpression: 'SET lastEmailId = :lastEmailId, lastEmailTimestamp = :lastEmailTimestamp, emailCount = emailCount + :increment, updatedAt = :updatedAt, isWaitingForResponse = :isWaitingForResponse',
      ExpressionAttributeValues: {
        ':lastEmailId': email.emailId,
        ':lastEmailTimestamp': email.timestamp,
        ':increment': 1,
        ':updatedAt': new Date().toISOString(),
        ':isWaitingForResponse': email.isActionable,
      },
    });

    await docClient.send(command);
    console.log(`Updated conversation ${conversation.conversationId} with email ${email.emailId}`);
  } catch (error) {
    console.error('Update conversation with email error:', error);
    throw error;
  }
}

/**
 * Check for recent response in conversation
 */
async function checkForRecentResponse(userId: string, conversationId: string, emailTimestamp: string): Promise<boolean> {
  try {
    const emailTime = new Date(emailTimestamp);
    const cutoffTime = new Date(emailTime.getTime() + 48 * 60 * 60 * 1000); // 48 hours after email

    // Query emails in this conversation after the original email
    const command = new QueryCommand({
      TableName: EMAILS_TABLE,
      KeyConditionExpression: 'userId = :userId',
      FilterExpression: '#timestamp > :emailTimestamp AND #timestamp < :cutoffTime',
      ExpressionAttributeNames: {
        '#timestamp': 'timestamp',
      },
      ExpressionAttributeValues: {
        ':userId': userId,
        ':emailTimestamp': emailTimestamp,
        ':cutoffTime': cutoffTime.toISOString(),
      },
    });

    const result = await docClient.send(command);
    const recentEmails = result.Items as EmailItem[];

    // Check if any recent emails are in the same conversation
    const conversationEmails = recentEmails.filter(email => 
      generateConversationId(email.subject) === conversationId
    );

    return conversationEmails.length > 0;
  } catch (error) {
    console.error('Check for recent response error:', error);
    return false;
  }
}

/**
 * Check user conversations for follow-up needs
 */
async function checkUserConversations(userId: string): Promise<void> {
  try {
    console.log(`Checking conversations for user ${userId}`);

    const command = new QueryCommand({
      TableName: CONVERSATIONS_TABLE,
      KeyConditionExpression: 'userId = :userId',
      FilterExpression: 'isWaitingForResponse = :isWaiting',
      ExpressionAttributeValues: {
        ':userId': userId,
        ':isWaiting': true,
      },
    });

    const result = await docClient.send(command);
    const conversations = result.Items as ConversationItem[];

    for (const conversation of conversations) {
      const lastEmailTime = new Date(conversation.lastEmailTimestamp);
      const now = new Date();
      const hoursSinceLastEmail = (now.getTime() - lastEmailTime.getTime()) / (1000 * 60 * 60);

      if (hoursSinceLastEmail >= 48) {
        // Create follow-up for the last email in this conversation
        const email = await getEmailById(userId, conversation.lastEmailId);
        if (email && email.isActionable) {
          const existingFollowUp = await getExistingFollowUp(userId, email.emailId);
          if (!existingFollowUp) {
            await createFollowUpItem(userId, email);
          }
        }
      }
    }
  } catch (error) {
    console.error('Check user conversations error:', error);
    throw error;
  }
}

/**
 * Check all conversations across all users
 */
async function checkAllConversations(): Promise<void> {
  try {
    console.log('Checking all conversations for follow-up needs');

    const command = new ScanCommand({
      TableName: CONVERSATIONS_TABLE,
      FilterExpression: 'isWaitingForResponse = :isWaiting',
      ExpressionAttributeValues: {
        ':isWaiting': true,
      },
    });

    const result = await docClient.send(command);
    const conversations = result.Items as ConversationItem[];

    console.log(`Found ${conversations.length} conversations waiting for response`);

    for (const conversation of conversations) {
      try {
        await checkUserConversations(conversation.userId);
      } catch (error) {
        console.error(`Error checking conversation ${conversation.conversationId}:`, error);
        // Continue with other conversations
      }
    }
  } catch (error) {
    console.error('Check all conversations error:', error);
    throw error;
  }
}

/**
 * Start Step Functions workflow for follow-up
 */
async function startFollowUpWorkflow(followUp: FollowUpItem): Promise<void> {
  try {
    if (!FOLLOWUP_WORKFLOW_ARN) {
      console.warn('Follow-up workflow ARN not configured');
      return;
    }

    const input = {
      emailId: followUp.emailId,
      reminderDate: followUp.reminderDate.toISOString(),
      status: followUp.status,
    };

    const command = new StartExecutionCommand({
      stateMachineArn: FOLLOWUP_WORKFLOW_ARN,
      name: `followup-${followUp.emailId}-${Date.now()}`,
      input: JSON.stringify(input),
    });

    await sfnClient.send(command);
    console.log(`Started follow-up workflow for email ${followUp.emailId}`);
  } catch (error) {
    console.error('Start follow-up workflow error:', error);
    // Don't throw - workflow is optional
  }
}

/**
 * Send follow-up reminder event
 */
async function sendFollowUpReminderEvent(userId: string, followUp: FollowUpItem): Promise<void> {
  try {
    const event = {
      Source: 'outlook-assistant.followup-detector',
      DetailType: 'Follow-up Reminder',
      Detail: JSON.stringify({
        userId,
        emailId: followUp.emailId,
        reminderCount: followUp.reminderCount + 1,
        type: 'follow_up_reminder',
      }),
    };

    const command = new PutEventsCommand({
      Entries: [event],
    });

    await eventBridgeClient.send(command);
    console.log(`Sent follow-up reminder event for email ${followUp.emailId}`);
  } catch (error) {
    console.error('Send follow-up reminder event error:', error);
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