import { APIGatewayProxyEvent, APIGatewayProxyResult, EventBridgeEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { EmailItem, ApiResponse } from '../types';

// AWS Clients
const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const bedrockClient = new BedrockRuntimeClient({ region: process.env.AWS_REGION });

// Environment variables
const EMAILS_TABLE = process.env.EMAILS_TABLE_NAME || 'outlook-assistant-emails';
const CONVERSATIONS_TABLE = process.env.CONVERSATIONS_TABLE_NAME || 'outlook-assistant-conversations';
const FOLLOWUP_SUGGESTIONS_TABLE = process.env.FOLLOWUP_SUGGESTIONS_TABLE_NAME || 'outlook-assistant-followup-suggestions';
const BEDROCK_MODEL_ID = process.env.BEDROCK_MODEL_ID || 'anthropic.claude-3-sonnet-20240229-v1:0';

interface FollowUpSuggestion {
  emailId: string;
  userId: string;
  conversationId: string;
  suggestionType: 'gentle_followup' | 'urgent_followup' | 'escalation';
  suggestion: string;
  context: string;
  confidence: number;
  waitTime: string;
  originalEmailSubject: string;
  originalEmailSender: string;
  createdAt: string;
  updatedAt: string;
}

interface FollowUpSuggestionEvent {
  action: 'generate_suggestion' | 'get_suggestion' | 'update_suggestion';
  userId?: string;
  emailId?: string;
  conversationId?: string;
  type?: string;
  waitTime?: string;
}

/**
 * Main Lambda handler for follow-up suggestion generation
 */
export const handler = async (
  event: APIGatewayProxyEvent | EventBridgeEvent<string, FollowUpSuggestionEvent> | any
): Promise<APIGatewayProxyResult | FollowUpSuggestion | void> => {
  console.log('Follow-up suggestion generator event:', JSON.stringify(event, null, 2));

  try {
    // Check if this is a Step Functions invocation
    if (event.emailId && event.userId && event.conversationId && event.type) {
      return await generateFollowUpSuggestion(event.emailId, event.userId, event.conversationId, event.type, event.waitTime);
    }

    // Check if this is an EventBridge event
    if ('source' in event && event.source === 'outlook-assistant.followup-suggestion') {
      await handleEventBridgeEvent(event as EventBridgeEvent<string, FollowUpSuggestionEvent>);
      return;
    }

    // Handle API Gateway event
    const apiEvent = event as APIGatewayProxyEvent;
    return await handleApiGatewayEvent(apiEvent);
  } catch (error) {
    console.error('Follow-up suggestion generator error:', error);
    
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
 * Handle EventBridge events for automated follow-up suggestion generation
 */
async function handleEventBridgeEvent(event: EventBridgeEvent<string, FollowUpSuggestionEvent>): Promise<void> {
  const { action, userId, emailId, conversationId, type, waitTime } = event.detail;
  
  console.log(`Processing EventBridge event: ${action}`);
  
  switch (action) {
    case 'generate_suggestion':
      if (userId && emailId && conversationId && type) {
        await generateFollowUpSuggestion(emailId, userId, conversationId, type, waitTime);
      }
      break;
    case 'get_suggestion':
      if (userId && emailId) {
        await getFollowUpSuggestion(userId, emailId);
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
      if (pathParameters.emailId) {
        return await handleGetFollowUpSuggestion(userId, pathParameters.emailId, headers);
      }
      break;
    
    case 'POST':
      if (pathParameters.emailId) {
        return await handleGenerateFollowUpSuggestion(userId, pathParameters.emailId, event.body, headers);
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
 * Get follow-up suggestion for an email
 */
async function handleGetFollowUpSuggestion(
  userId: string, 
  emailId: string, 
  headers: Record<string, string>
): Promise<APIGatewayProxyResult> {
  try {
    const suggestion = await getFollowUpSuggestion(userId, emailId);

    if (!suggestion) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Follow-up suggestion not found' }),
      };
    }

    const response: ApiResponse<FollowUpSuggestion> = {
      success: true,
      data: suggestion,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get follow-up suggestion error:', error);
    throw error;
  }
}

/**
 * Generate follow-up suggestion for an email
 */
async function handleGenerateFollowUpSuggestion(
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
    const { conversationId, type, waitTime } = requestData;

    if (!conversationId || !type) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'conversationId and type are required' }),
      };
    }

    const suggestion = await generateFollowUpSuggestion(emailId, userId, conversationId, type, waitTime);

    const response: ApiResponse<FollowUpSuggestion> = {
      success: true,
      data: suggestion,
      message: 'Follow-up suggestion generated successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Generate follow-up suggestion error:', error);
    throw error;
  }
}

/**
 * Generate follow-up suggestion using Bedrock
 */
async function generateFollowUpSuggestion(
  emailId: string,
  userId: string,
  conversationId: string,
  suggestionType: string,
  waitTime?: string
): Promise<FollowUpSuggestion> {
  try {
    console.log(`Generating follow-up suggestion for email ${emailId}, type: ${suggestionType}`);

    // Get original email context
    const originalEmail = await getEmailById(userId, emailId);
    if (!originalEmail) {
      throw new Error(`Email not found: ${emailId}`);
    }

    // Get conversation context
    const conversationEmails = await getConversationEmails(userId, conversationId);

    // Generate suggestion using Bedrock
    const suggestion = await generateSuggestionWithBedrock(originalEmail, conversationEmails, suggestionType, waitTime);

    const followUpSuggestion: FollowUpSuggestion = {
      emailId,
      userId,
      conversationId,
      suggestionType: suggestionType as 'gentle_followup' | 'urgent_followup' | 'escalation',
      suggestion: suggestion.text,
      context: suggestion.context,
      confidence: suggestion.confidence,
      waitTime: waitTime || '72_hours',
      originalEmailSubject: originalEmail.subject,
      originalEmailSender: originalEmail.sender,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // Store suggestion in DynamoDB
    await storeFollowUpSuggestion(followUpSuggestion);

    console.log(`Generated follow-up suggestion for email ${emailId}`);
    return followUpSuggestion;
  } catch (error) {
    console.error('Generate follow-up suggestion error:', error);
    throw error;
  }
}

/**
 * Get follow-up suggestion from DynamoDB
 */
async function getFollowUpSuggestion(userId: string, emailId: string): Promise<FollowUpSuggestion | null> {
  try {
    const command = new GetCommand({
      TableName: FOLLOWUP_SUGGESTIONS_TABLE,
      Key: { emailId, userId },
    });

    const result = await docClient.send(command);
    return result.Item as FollowUpSuggestion || null;
  } catch (error) {
    console.error('Get follow-up suggestion error:', error);
    return null;
  }
}

/**
 * Store follow-up suggestion in DynamoDB
 */
async function storeFollowUpSuggestion(suggestion: FollowUpSuggestion): Promise<void> {
  try {
    const command = new PutCommand({
      TableName: FOLLOWUP_SUGGESTIONS_TABLE,
      Item: suggestion,
    });

    await docClient.send(command);
  } catch (error) {
    console.error('Store follow-up suggestion error:', error);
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
      Key: { emailId, userId },
    });

    const result = await docClient.send(command);
    return result.Item as EmailItem || null;
  } catch (error) {
    console.error('Get email by ID error:', error);
    return null;
  }
}

/**
 * Get conversation emails
 */
async function getConversationEmails(userId: string, conversationId: string): Promise<EmailItem[]> {
  try {
    const command = new QueryCommand({
      TableName: EMAILS_TABLE,
      KeyConditionExpression: 'userId = :userId',
      FilterExpression: 'conversationId = :conversationId',
      ExpressionAttributeValues: {
        ':userId': userId,
        ':conversationId': conversationId,
      },
      ScanIndexForward: false,
      Limit: 10, // Get last 10 emails in conversation
    });

    const result = await docClient.send(command);
    return result.Items as EmailItem[] || [];
  } catch (error) {
    console.error('Get conversation emails error:', error);
    return [];
  }
}

/**
 * Generate suggestion using Bedrock
 */
async function generateSuggestionWithBedrock(
  originalEmail: EmailItem,
  conversationEmails: EmailItem[],
  suggestionType: string,
  waitTime?: string
): Promise<{ text: string; context: string; confidence: number }> {
  try {
    const prompt = buildFollowUpPrompt(originalEmail, conversationEmails, suggestionType, waitTime);

    const requestBody = {
      anthropic_version: "bedrock-2023-05-31",
      max_tokens: 1000,
      messages: [
        {
          role: "user",
          content: prompt
        }
      ]
    };

    const command = new InvokeModelCommand({
      modelId: BEDROCK_MODEL_ID,
      contentType: 'application/json',
      body: JSON.stringify(requestBody),
    });

    const response = await bedrockClient.send(command);
    const responseBody = JSON.parse(new TextDecoder().decode(response.body));

    // Parse the response to extract suggestion, context, and confidence
    const content = responseBody.content[0].text;
    const parsed = parseBedrockResponse(content);

    return {
      text: parsed.suggestion,
      context: parsed.context,
      confidence: parsed.confidence,
    };
  } catch (error) {
    console.error('Generate suggestion with Bedrock error:', error);
    
    // Fallback to template-based suggestion
    return generateFallbackSuggestion(originalEmail, suggestionType, waitTime);
  }
}

/**
 * Build prompt for follow-up suggestion
 */
function buildFollowUpPrompt(
  originalEmail: EmailItem,
  conversationEmails: EmailItem[],
  suggestionType: string,
  waitTime?: string
): string {
  const timeContext = waitTime === '72_hours' ? '72 hours' : '48 hours';
  
  return `
You are an AI assistant helping with email follow-up suggestions. Based on the email context below, generate a ${suggestionType} follow-up suggestion.

Original Email:
Subject: ${originalEmail.subject}
From: ${originalEmail.sender}
Date: ${originalEmail.timestamp}
Content: ${originalEmail.summary?.substring(0, 1000) || 'No content available'}...

Conversation Context:
${conversationEmails.map(email => `
- ${email.timestamp}: ${email.sender} - ${email.subject}
  ${email.summary?.substring(0, 200) || 'No content'}...
`).join('\n')}

Time since original email: ${timeContext}
Suggestion type: ${suggestionType}

Please provide:
1. A suggested follow-up message (professional and appropriate tone)
2. Context explaining why this follow-up is recommended
3. Confidence score (0-100) for this suggestion

Format your response as JSON:
{
  "suggestion": "Your suggested follow-up message here",
  "context": "Explanation of why this follow-up is recommended",
  "confidence": 85
}
`;
}

/**
 * Parse Bedrock response
 */
function parseBedrockResponse(content: string): { suggestion: string; context: string; confidence: number } {
  try {
    // Try to parse as JSON first
    const parsed = JSON.parse(content);
    return {
      suggestion: parsed.suggestion || '',
      context: parsed.context || '',
      confidence: parsed.confidence || 75,
    };
  } catch {
    // Fallback to text parsing
    return {
      suggestion: content.substring(0, 500),
      context: 'Generated based on email analysis',
      confidence: 70,
    };
  }
}

/**
 * Generate fallback suggestion when Bedrock fails
 */
function generateFallbackSuggestion(
  originalEmail: EmailItem,
  suggestionType: string,
  waitTime?: string
): { text: string; context: string; confidence: number } {
  const timeContext = waitTime === '72_hours' ? '72 hours' : '48 hours';
  
  let suggestion = '';
  let context = '';
  
  switch (suggestionType) {
    case 'gentle_followup_suggestion':
      suggestion = `Hi,\n\nI wanted to follow up on my previous email regarding "${originalEmail.subject}". I understand you may be busy, but I'd appreciate any update when you have a chance.\n\nThanks!`;
      context = `No response received after ${timeContext}. A gentle follow-up may help get a response.`;
      break;
    case 'urgent_followup':
      suggestion = `Hi,\n\nI'm following up on my email about "${originalEmail.subject}" as this may be time-sensitive. Could you please let me know your thoughts when possible?\n\nThanks for your attention to this matter.`;
      context = `Urgent follow-up needed after ${timeContext} with no response.`;
      break;
    default:
      suggestion = `Hi,\n\nJust checking in on my previous email regarding "${originalEmail.subject}". Please let me know if you need any additional information.\n\nBest regards`;
      context = `Standard follow-up after ${timeContext} of no response.`;
  }
  
  return {
    text: suggestion,
    context,
    confidence: 60,
  };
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