import { APIGatewayProxyEvent, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { EmailItem, ApiResponse } from '../types';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const sfnClient = new SFNClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const EXTERNAL_RESPONSE_TABLE = process.env.EXTERNAL_RESPONSE_TABLE_NAME || 'outlook-assistant-external-responses';
const EXTERNAL_RESPONSE_WORKFLOW_ARN = process.env.EXTERNAL_RESPONSE_WORKFLOW_ARN;

interface ExternalResponseTrackingItem {
  emailId: string;
  userId: string;
  conversationId: string;
  originalTimestamp: string;
  status: 'waiting' | 'response_received' | 'suggestion_generated' | 'user_resolved';
  responseReceived: boolean;
  suggestionGenerated: boolean;
  userMarkedResolved: boolean;
  lastCheckedAt?: string;
  responseReceivedAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface ExternalResponseMonitorEvent {
  action: 'check_external_response' | 'start_monitoring' | 'mark_resolved' | 'check_all_pending';
  userId?: string;
  emailId?: string;
  conversationId?: string;
  originalTimestamp?: string;
}

/**
 * Main Lambda handler for external response monitoring
 */
export const handler = async (
  event: APIGatewayProxyEvent | EventBridgeEvent<string, ExternalResponseMonitorEvent>
): Promise<APIGatewayProxyResult | void> => {
  console.log('External response monitor event:', JSON.stringify(event, null, 2));

  try {
    // Check if this is an EventBridge event
    if ('source' in event && event.source === 'outlook-assistant.external-response-monitor') {
      await handleEventBridgeEvent(event as EventBridgeEvent<string, ExternalResponseMonitorEvent>);
      return;
    }

    // Handle API Gateway event
    const apiEvent = event as APIGatewayProxyEvent;
    return await handleApiGatewayEvent(apiEvent);
  } catch (error) {
    console.error('External response monitor error:', error);
    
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
 * Handle EventBridge events for automated external response monitoring
 */
async function handleEventBridgeEvent(event: EventBridgeEvent<string, ExternalResponseMonitorEvent>): Promise<void> {
  const { action, userId, emailId, conversationId, originalTimestamp } = event.detail;
  
  console.log(`Processing EventBridge event: ${action}`);
  
  switch (action) {
    case 'check_external_response':
      if (userId && emailId && conversationId && originalTimestamp) {
        await checkExternalResponse(userId, emailId, conversationId, originalTimestamp);
      }
      break;
    case 'start_monitoring':
      if (userId && emailId && conversationId && originalTimestamp) {
        await startExternalResponseMonitoring(userId, emailId, conversationId, originalTimestamp);
      }
      break;
    case 'mark_resolved':
      if (userId && emailId) {
        await markExternalResponseResolved(userId, emailId);
      }
      break;
    case 'check_all_pending':
      await checkAllPendingExternalResponses();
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
      if (pathParameters.emailId) {
        return await handleGetExternalResponseStatus(userId, pathParameters.emailId, headers);
      }
      return await handleGetPendingExternalResponses(userId, event.queryStringParameters, headers);
    
    case 'POST':
      if (pathParameters.emailId) {
        return await handleStartExternalResponseMonitoring(userId, pathParameters.emailId, event.body, headers);
      }
      break;
    
    case 'PUT':
      if (pathParameters.emailId) {
        return await handleMarkExternalResponseResolved(userId, pathParameters.emailId, headers);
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
 * Get external response status for an email
 */
async function handleGetExternalResponseStatus(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const command = new GetCommand({
      TableName: EXTERNAL_RESPONSE_TABLE,
      Key: { emailId, userId },
    });

    const result = await docClient.send(command);

    if (!result.Item) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'External response tracking not found' }),
      };
    }

    const response: ApiResponse<ExternalResponseTrackingItem> = {
      success: true,
      data: result.Item as ExternalResponseTrackingItem,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get external response status error:', error);
    throw error;
  }
}

/**
 * Get pending external responses for a user
 */
async function handleGetPendingExternalResponses(
  userId: string, 
  queryParams: { [key: string]: string | undefined } | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const status = queryParams?.status || 'waiting';
    const limit = parseInt(queryParams?.limit || '50');

    const command = new QueryCommand({
      TableName: EXTERNAL_RESPONSE_TABLE,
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

    const response: ApiResponse<{ externalResponses: ExternalResponseTrackingItem[] }> = {
      success: true,
      data: {
        externalResponses: result.Items as ExternalResponseTrackingItem[],
      },
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get pending external responses error:', error);
    throw error;
  }
}

/**
 * Start external response monitoring for an email
 */
async function handleStartExternalResponseMonitoring(
  userId: string, 
  emailId: string, 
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

    const requestData = JSON.parse(body);
    const { conversationId, originalTimestamp } = requestData;

    if (!conversationId || !originalTimestamp) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'conversationId and originalTimestamp are required' }),
      };
    }

    const result = await startExternalResponseMonitoring(userId, emailId, conversationId, originalTimestamp);

    const response: ApiResponse<ExternalResponseTrackingItem> = {
      success: true,
      data: result,
      message: 'External response monitoring started successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Start external response monitoring error:', error);
    throw error;
  }
}

/**
 * Mark external response as resolved by user
 */
async function handleMarkExternalResponseResolved(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    await markExternalResponseResolved(userId, emailId);

    const response: ApiResponse<{ resolved: boolean }> = {
      success: true,
      data: { resolved: true },
      message: 'External response marked as resolved',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Mark external response resolved error:', error);
    throw error;
  }
}

/**
 * Start external response monitoring
 */
async function startExternalResponseMonitoring(
  userId: string, 
  emailId: string, 
  conversationId: string, 
  originalTimestamp: string
): Promise<ExternalResponseTrackingItem> {
  try {
    console.log(`Starting external response monitoring for email ${emailId}, user ${userId}`);

    const now = new Date().toISOString();
    
    const trackingItem: ExternalResponseTrackingItem = {
      emailId,
      userId,
      conversationId,
      originalTimestamp,
      status: 'waiting',
      responseReceived: false,
      suggestionGenerated: false,
      userMarkedResolved: false,
      createdAt: now,
      updatedAt: now,
    };

    // Store in DynamoDB
    const command = new PutCommand({
      TableName: EXTERNAL_RESPONSE_TABLE,
      Item: trackingItem,
    });

    await docClient.send(command);

    // Start Step Functions workflow for 72-hour monitoring
    if (EXTERNAL_RESPONSE_WORKFLOW_ARN) {
      await startExternalResponseWorkflow(trackingItem);
    }

    console.log(`Started external response monitoring for email ${emailId}`);
    return trackingItem;
  } catch (error) {
    console.error('Start external response monitoring error:', error);
    throw error;
  }
}

/**
 * Check for external response in conversation
 */
async function checkExternalResponse(
  userId: string, 
  emailId: string, 
  conversationId: string, 
  originalTimestamp: string
): Promise<{ hasExternalResponse: boolean; userMarkedResolved: boolean }> {
  try {
    console.log(`Checking external response for email ${emailId}, conversation ${conversationId}`);

    // Check if user manually marked as resolved
    const trackingItem = await getExternalResponseTrackingItem(userId, emailId);
    if (trackingItem?.userMarkedResolved) {
      return { hasExternalResponse: false, userMarkedResolved: true };
    }

    // Check for external responses in the conversation thread
    const hasResponse = await checkForExternalResponseInThread(userId, conversationId, originalTimestamp);

    // Update tracking status
    if (hasResponse) {
      await updateExternalResponseStatus(userId, emailId, 'response_received', { responseReceived: true });
    } else {
      await updateExternalResponseStatus(userId, emailId, 'waiting', { lastCheckedAt: new Date().toISOString() });
    }

    return { hasExternalResponse: hasResponse, userMarkedResolved: false };
  } catch (error) {
    console.error('Check external response error:', error);
    throw error;
  }
}

/**
 * Check for external response in email thread
 */
async function checkForExternalResponseInThread(
  userId: string, 
  conversationId: string, 
  originalTimestamp: string
): Promise<boolean> {
  try {
    
    // Query emails in this conversation after the original email
    const command = new QueryCommand({
      TableName: EMAILS_TABLE,
      KeyConditionExpression: 'userId = :userId',
      FilterExpression: '#timestamp > :originalTimestamp',
      ExpressionAttributeNames: {
        '#timestamp': 'timestamp',
      },
      ExpressionAttributeValues: {
        ':userId': userId,
        ':originalTimestamp': originalTimestamp,
      },
    });

    const result = await docClient.send(command);
    const recentEmails = result.Items as EmailItem[];

    // Check if any recent emails are in the same conversation and from external parties
    const conversationEmails = recentEmails.filter(email => {
      const emailConversationId = generateConversationId(email.subject);
      return emailConversationId === conversationId && isExternalResponse(email, userId);
    });

    return conversationEmails.length > 0;
  } catch (error) {
    console.error('Check for external response in thread error:', error);
    return false;
  }
}

/**
 * Check if email is from external party (not the user)
 */
function isExternalResponse(email: EmailItem, userId: string): boolean {
  // In a real implementation, you would check if the sender is different from the user
  // For now, we'll use a simple heuristic based on email metadata
  // This would need to be enhanced with actual user email address comparison
  return email.sender !== userId && !email.sender.includes(userId);
}

/**
 * Generate conversation ID from email subject (same logic as follow-up detector)
 */
function generateConversationId(subject: string): string {
  const normalized = subject
    .replace(/^(re:|fwd?:|fw:)\s*/i, '')
    .toLowerCase()
    .trim();
  
  return Buffer.from(normalized).toString('base64').replace(/[^a-zA-Z0-9]/g, '').substring(0, 20);
}

/**
 * Get external response tracking item
 */
async function getExternalResponseTrackingItem(userId: string, emailId: string): Promise<ExternalResponseTrackingItem | null> {
  try {
    const command = new GetCommand({
      TableName: EXTERNAL_RESPONSE_TABLE,
      Key: { emailId, userId },
    });

    const result = await docClient.send(command);
    return result.Item as ExternalResponseTrackingItem || null;
  } catch (error) {
    console.error('Get external response tracking item error:', error);
    return null;
  }
}

/**
 * Update external response status
 */
async function updateExternalResponseStatus(
  userId: string, 
  emailId: string, 
  status: string, 
  additionalFields: Record<string, any> = {}
): Promise<void> {
  try {
    const updateExpression = 'SET #status = :status, updatedAt = :updatedAt';
    const expressionAttributeNames: Record<string, string> = { '#status': 'status' };
    const expressionAttributeValues: Record<string, any> = {
      ':status': status,
      ':updatedAt': new Date().toISOString(),
    };

    // Add additional fields to update
    let updatedExpression = updateExpression;
    Object.entries(additionalFields).forEach(([key, value], index) => {
      const placeholder = `:val${index}`;
      updatedExpression += `, ${key} = ${placeholder}`;
      expressionAttributeValues[placeholder] = value;
    });

    const command = new UpdateCommand({
      TableName: EXTERNAL_RESPONSE_TABLE,
      Key: { emailId, userId },
      UpdateExpression: updatedExpression,
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
    });

    await docClient.send(command);
  } catch (error) {
    console.error('Update external response status error:', error);
    throw error;
  }
}

/**
 * Mark external response as resolved by user
 */
async function markExternalResponseResolved(userId: string, emailId: string): Promise<void> {
  try {
    console.log(`Marking external response as resolved for email ${emailId}, user ${userId}`);

    await updateExternalResponseStatus(userId, emailId, 'user_resolved', {
      userMarkedResolved: true,
      responseReceivedAt: new Date().toISOString(),
    });

    console.log(`Marked external response as resolved for email ${emailId}`);
  } catch (error) {
    console.error('Mark external response resolved error:', error);
    throw error;
  }
}

/**
 * Check all pending external responses
 */
async function checkAllPendingExternalResponses(): Promise<void> {
  try {
    console.log('Checking all pending external responses');

    const command = new ScanCommand({
      TableName: EXTERNAL_RESPONSE_TABLE,
      FilterExpression: '#status = :status',
      ExpressionAttributeNames: {
        '#status': 'status',
      },
      ExpressionAttributeValues: {
        ':status': 'waiting',
      },
    });

    const result = await docClient.send(command);
    const pendingItems = result.Items as ExternalResponseTrackingItem[];

    console.log(`Found ${pendingItems.length} pending external responses`);

    for (const item of pendingItems) {
      try {
        await checkExternalResponse(item.userId, item.emailId, item.conversationId, item.originalTimestamp);
      } catch (error) {
        console.error(`Error checking external response for email ${item.emailId}:`, error);
        // Continue with other items
      }
    }
  } catch (error) {
    console.error('Check all pending external responses error:', error);
    throw error;
  }
}

/**
 * Start Step Functions workflow for external response monitoring
 */
async function startExternalResponseWorkflow(trackingItem: ExternalResponseTrackingItem): Promise<void> {
  try {
    if (!EXTERNAL_RESPONSE_WORKFLOW_ARN) {
      console.warn('External response workflow ARN not configured');
      return;
    }

    const input = {
      emailId: trackingItem.emailId,
      userId: trackingItem.userId,
      conversationId: trackingItem.conversationId,
      originalTimestamp: trackingItem.originalTimestamp,
    };

    const command = new StartExecutionCommand({
      stateMachineArn: EXTERNAL_RESPONSE_WORKFLOW_ARN,
      name: `external-response-${trackingItem.emailId}-${Date.now()}`,
      input: JSON.stringify(input),
    });

    await sfnClient.send(command);
    console.log(`Started external response workflow for email ${trackingItem.emailId}`);
  } catch (error) {
    console.error('Start external response workflow error:', error);
    // Don't throw - workflow is optional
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