import { APIGatewayProxyEvent, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { 
  EmailData, 
  AttachmentInfo, 
  ProcessedEmail, 
  UserItem, 
  EmailItem, 
  ApiResponse,
  EmailProcessorEvent 
} from '../types';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const secretsClient = new SecretsManagerClient({ region: process.env.AWS_REGION });
const s3Client = new S3Client({ region: process.env.AWS_REGION });

// Environment variables
const USERS_TABLE = process.env.USERS_TABLE_NAME || 'outlook-assistant-users';
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const MICROSOFT_OAUTH_SECRET = process.env.MICROSOFT_OAUTH_SECRET_NAME || 'outlook-assistant/microsoft-oauth';
const ATTACHMENTS_BUCKET = process.env.ATTACHMENTS_BUCKET_NAME || 'outlook-assistant-attachments';

/**
 * Main Lambda handler - handles both API Gateway and EventBridge events
 */
export const handler = async (
  event: APIGatewayProxyEvent | EventBridgeEvent<string, EmailProcessorEvent>
): Promise<APIGatewayProxyResult | void> => {
  console.log('Email processor event:', JSON.stringify(event, null, 2));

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
    console.error('Email processor error:', error);
    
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
 * Handle EventBridge events for automated email processing
 */
async function handleEventBridgeEvent(event: EventBridgeEvent<string, EmailProcessorEvent>): Promise<void> {
  const { emailId, userId, action } = event.detail;
  
  console.log(`Processing EventBridge event: ${action} for email ${emailId}, user ${userId}`);
  
  switch (action) {
    case 'process':
      await processEmailById(userId, emailId);
      break;
    case 'classify':
      // This will be handled by the classification Lambda (task 5.1)
      console.log('Classification action - delegating to classification service');
      break;
    case 'summarize':
      // This will be handled by the summarization Lambda (task 6.1)
      console.log('Summarization action - delegating to summarization service');
      break;
    case 'extract_deadlines':
      // This will be handled by the deadline tracker Lambda (task 7.1)
      console.log('Deadline extraction action - delegating to deadline service');
      break;
    default:
      console.warn(`Unknown action: ${action}`);
  }
}

/**
 * Handle API Gateway events for manual email processing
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
        return await handleGetProcessedEmail(userId, pathParameters.emailId, headers);
      }
      return await handleGetUserEmails(userId, event.queryStringParameters, headers);
    
    case 'POST':
      if (pathParameters.emailId) {
        return await handleProcessEmail(userId, pathParameters.emailId, headers);
      }
      return await handleSyncEmails(userId, event.body, headers);
    
    default:
      return {
        statusCode: 405,
        headers,
        body: JSON.stringify({ error: 'Method not allowed' }),
      };
  }
}/**
 *
 Get processed emails for a user
 */
async function handleGetUserEmails(
  userId: string, 
  queryParams: { [key: string]: string | undefined } | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const limit = parseInt(queryParams?.limit || '50');
    const lastKey = queryParams?.lastKey;

    const command = new QueryCommand({
      TableName: EMAILS_TABLE,
      KeyConditionExpression: 'userId = :userId',
      ExpressionAttributeValues: {
        ':userId': userId,
      },
      ScanIndexForward: false, // Most recent first
      Limit: limit,
      ExclusiveStartKey: lastKey ? JSON.parse(decodeURIComponent(lastKey)) : undefined,
    });

    const result = await docClient.send(command);

    const response: ApiResponse<{ emails: EmailItem[]; nextToken?: string }> = {
      success: true,
      data: {
        emails: result.Items as EmailItem[],
        nextToken: result.LastEvaluatedKey ? encodeURIComponent(JSON.stringify(result.LastEvaluatedKey)) : undefined,
      },
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get user emails error:', error);
    throw error;
  }
}

/**
 * Get specific processed email
 */
async function handleGetProcessedEmail(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const command = new GetCommand({
      TableName: EMAILS_TABLE,
      Key: { userId, emailId },
    });

    const result = await docClient.send(command);

    if (!result.Item) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Email not found' }),
      };
    }

    const response: ApiResponse<EmailItem> = {
      success: true,
      data: result.Item as EmailItem,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get processed email error:', error);
    throw error;
  }
}

/**
 * Process a specific email by ID
 */
async function handleProcessEmail(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const processedEmail = await processEmailById(userId, emailId);

    const response: ApiResponse<ProcessedEmail> = {
      success: true,
      data: processedEmail,
      message: 'Email processed successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Process email error:', error);
    throw error;
  }
}

/**
 * Sync emails from Microsoft Graph API
 */
async function handleSyncEmails(
  userId: string, 
  body: string | null, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const options = body ? JSON.parse(body) : {};
    const limit = options.limit || 50;
    const processImmediately = options.processImmediately || false;

    const emails = await fetchEmailsFromMicrosoftGraph(userId, limit);
    
    const processedEmails: ProcessedEmail[] = [];
    
    for (const email of emails) {
      if (processImmediately) {
        const processed = await processEmailData(userId, email);
        processedEmails.push(processed);
      } else {
        // Store email for later processing via EventBridge
        await storeEmailForProcessing(userId, email);
      }
    }

    const response: ApiResponse<{ 
      syncedCount: number; 
      processedCount: number; 
      processedEmails?: ProcessedEmail[] 
    }> = {
      success: true,
      data: {
        syncedCount: emails.length,
        processedCount: processedEmails.length,
        processedEmails: processImmediately ? processedEmails : undefined,
      },
      message: `Synced ${emails.length} emails${processImmediately ? ' and processed immediately' : ' for background processing'}`,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Sync emails error:', error);
    throw error;
  }
}

/**
 * Process email by ID - core processing logic
 */
async function processEmailById(userId: string, emailId: string): Promise<ProcessedEmail> {
  try {
    // Get user's Microsoft Graph access token
    const user = await getUserWithTokens(userId);
    if (!user.microsoftAccessToken) {
      throw new Error('User has no Microsoft access token');
    }

    // Fetch email from Microsoft Graph
    const emailData = await fetchEmailFromMicrosoftGraph(user.microsoftAccessToken, emailId);
    
    // Process the email data
    return await processEmailData(userId, emailData);
  } catch (error) {
    console.error(`Process email ${emailId} error:`, error);
    throw error;
  }
}

/**
 * Core email processing logic
 */
async function processEmailData(userId: string, emailData: EmailData): Promise<ProcessedEmail> {
  try {
    console.log(`Processing email ${emailData.id} for user ${userId}`);

    // Process attachments if any
    const processedAttachments = await processEmailAttachments(userId, emailData);

    // Create processed email object (classification and summarization will be added by other services)
    const processedEmail: ProcessedEmail = {
      originalEmail: {
        ...emailData,
        attachments: processedAttachments,
      },
      classification: {
        isActionable: false, // Will be updated by classification service
        confidence: 0,
        categories: [],
        suggestedActions: [],
      },
      deadlines: [], // Will be populated by deadline extraction service
      followUpRequired: false, // Will be determined by follow-up tracking service
      lastProcessed: new Date(),
    };

    // Store processed email in DynamoDB
    await storeProcessedEmail(userId, processedEmail);

    console.log(`Successfully processed email ${emailData.id}`);
    return processedEmail;
  } catch (error) {
    console.error(`Process email data error:`, error);
    throw error;
  }
}

/**
 * Process email attachments
 */
async function processEmailAttachments(userId: string, emailData: EmailData): Promise<AttachmentInfo[]> {
  try {
    if (!emailData.attachments || emailData.attachments.length === 0) {
      return [];
    }

    const processedAttachments: AttachmentInfo[] = [];

    for (const attachment of emailData.attachments) {
      try {
        // Store attachment in S3 if it has content
        if (attachment.downloadUrl) {
          const s3Key = `${userId}/${emailData.id}/${attachment.id}`;
          
          // Note: In a real implementation, you would download the attachment content
          // and store it in S3. For now, we'll just store the metadata.
          
          const processedAttachment: AttachmentInfo = {
            ...attachment,
            downloadUrl: `s3://${ATTACHMENTS_BUCKET}/${s3Key}`,
          };

          processedAttachments.push(processedAttachment);
        } else {
          processedAttachments.push(attachment);
        }
      } catch (attachmentError) {
        console.error(`Error processing attachment ${attachment.id}:`, attachmentError);
        // Continue with other attachments
        processedAttachments.push(attachment);
      }
    }

    return processedAttachments;
  } catch (error) {
    console.error('Process attachments error:', error);
    return emailData.attachments; // Return original attachments if processing fails
  }
}

/**
 * Fetch emails from Microsoft Graph API
 */
async function fetchEmailsFromMicrosoftGraph(userId: string, limit: number = 50): Promise<EmailData[]> {
  try {
    const user = await getUserWithTokens(userId);
    if (!user.microsoftAccessToken) {
      throw new Error('User has no Microsoft access token');
    }

    const emails = await fetchEmailsWithToken(user.microsoftAccessToken, limit);
    return emails;
  } catch (error) {
    console.error('Fetch emails from Microsoft Graph error:', error);
    throw error;
  }
}

/**
 * Fetch specific email from Microsoft Graph API
 */
async function fetchEmailFromMicrosoftGraph(accessToken: string, emailId: string): Promise<EmailData> {
  try {
    const response = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${emailId}`, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      if (response.status === 401) {
        throw new Error('Microsoft Graph access token expired');
      }
      const error = await response.text();
      throw new Error(`Failed to fetch email: ${error}`);
    }

    const outlookEmail = await response.json();
    return convertOutlookEmailToEmailData(outlookEmail);
  } catch (error) {
    console.error('Fetch email from Microsoft Graph error:', error);
    throw error;
  }
}

/**
 * Fetch emails with access token
 */
async function fetchEmailsWithToken(accessToken: string, limit: number): Promise<EmailData[]> {
  try {
    const response = await fetch(
      `https://graph.microsoft.com/v1.0/me/messages?$top=${limit}&$orderby=receivedDateTime desc`,
      {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      }
    );

    if (!response.ok) {
      if (response.status === 401) {
        throw new Error('Microsoft Graph access token expired');
      }
      const error = await response.text();
      throw new Error(`Failed to fetch emails: ${error}`);
    }

    const data = await response.json();
    const outlookEmails = data.value || [];

    return outlookEmails.map(convertOutlookEmailToEmailData);
  } catch (error) {
    console.error('Fetch emails with token error:', error);
    throw error;
  }
}

/**
 * Convert Outlook email format to internal EmailData format
 */
function convertOutlookEmailToEmailData(outlookEmail: any): EmailData {
  return {
    id: outlookEmail.id,
    subject: outlookEmail.subject || '',
    body: outlookEmail.body?.content || outlookEmail.bodyPreview || '',
    sender: outlookEmail.from?.emailAddress?.address || '',
    recipients: (outlookEmail.toRecipients || []).map((recipient: any) => 
      recipient.emailAddress?.address || ''
    ),
    timestamp: new Date(outlookEmail.receivedDateTime),
    attachments: (outlookEmail.attachments || []).map((attachment: any) => ({
      id: attachment.id,
      name: attachment.name,
      contentType: attachment.contentType,
      size: attachment.size,
      downloadUrl: attachment.downloadUrl,
    })),
  };
}

/**
 * Store email for later processing
 */
async function storeEmailForProcessing(userId: string, emailData: EmailData): Promise<void> {
  try {
    const emailItem: EmailItem = {
      userId,
      emailId: emailData.id,
      subject: emailData.subject,
      sender: emailData.sender,
      timestamp: emailData.timestamp.toISOString(),
      classification: 'pending', // Will be updated by classification service
      isActionable: false, // Will be updated by classification service
      deadlines: [],
      followUpRequired: false,
      processedAt: new Date().toISOString(),
    };

    const command = new PutCommand({
      TableName: EMAILS_TABLE,
      Item: emailItem,
    });

    await docClient.send(command);
    console.log(`Stored email ${emailData.id} for processing`);
  } catch (error) {
    console.error('Store email for processing error:', error);
    throw error;
  }
}

/**
 * Store processed email in DynamoDB
 */
async function storeProcessedEmail(userId: string, processedEmail: ProcessedEmail): Promise<void> {
  try {
    const emailItem: EmailItem = {
      userId,
      emailId: processedEmail.originalEmail.id,
      subject: processedEmail.originalEmail.subject,
      sender: processedEmail.originalEmail.sender,
      timestamp: processedEmail.originalEmail.timestamp.toISOString(),
      classification: processedEmail.classification.isActionable ? 'actionable' : 'non-actionable',
      isActionable: processedEmail.classification.isActionable,
      summary: processedEmail.summary?.summary,
      deadlines: processedEmail.deadlines,
      followUpRequired: processedEmail.followUpRequired,
      processedAt: processedEmail.lastProcessed.toISOString(),
    };

    const command = new PutCommand({
      TableName: EMAILS_TABLE,
      Item: emailItem,
    });

    await docClient.send(command);
    console.log(`Stored processed email ${processedEmail.originalEmail.id}`);
  } catch (error) {
    console.error('Store processed email error:', error);
    throw error;
  }
}

/**
 * Get user with Microsoft tokens
 */
async function getUserWithTokens(userId: string): Promise<UserItem> {
  try {
    const command = new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId },
    });

    const result = await docClient.send(command);

    if (!result.Item) {
      throw new Error('User not found');
    }

    return result.Item as UserItem;
  } catch (error) {
    console.error('Get user with tokens error:', error);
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

// Import QueryCommand that was missing
import { QueryCommand } from '@aws-sdk/lib-dynamodb';