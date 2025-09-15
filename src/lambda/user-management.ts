import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { UserItem, MicrosoftTokens, ApiResponse } from '../types';

const dynamoClient = new DynamoDBClient({ region: process.env.AWS_REGION });
const docClient = DynamoDBDocumentClient.from(dynamoClient);
const secretsClient = new SecretsManagerClient({ region: process.env.AWS_REGION });

const USERS_TABLE = process.env.USERS_TABLE_NAME || 'outlook-assistant-users';
const MICROSOFT_OAUTH_SECRET = process.env.MICROSOFT_OAUTH_SECRET_NAME || 'outlook-assistant/microsoft-oauth';

/**
 * Lambda handler for user management operations
 */
export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  console.log('User management event:', JSON.stringify(event, null, 2));

  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  };

  try {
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
        return await handleGetUser(userId, headers);
      
      case 'PUT':
        return await handleUpdateUser(userId, event.body, headers);
      
      case 'POST':
        if (pathParameters.action === 'microsoft-tokens') {
          return await handleStoreMicrosoftTokens(userId, event.body, headers);
        }
        return await handleCreateUser(userId, event.body, headers);
      
      default:
        return {
          statusCode: 405,
          headers,
          body: JSON.stringify({ error: 'Method not allowed' }),
        };
    }
  } catch (error) {
    console.error('User management error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ 
        error: 'Internal server error',
        message: error instanceof Error ? error.message : 'Unknown error'
      }),
    };
  }
};

/**
 * Get user information
 */
async function handleGetUser(userId: string, headers: Record<string, string>): Promise<APIGatewayProxyResult> {
  try {
    const command = new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId },
    });

    const result = await docClient.send(command);

    if (!result.Item) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'User not found' }),
      };
    }

    // Remove sensitive information before returning
    const user = { ...result.Item };
    delete user.microsoftAccessToken;
    delete user.microsoftRefreshToken;

    const response: ApiResponse<UserItem> = {
      success: true,
      data: user as UserItem,
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Get user error:', error);
    throw error;
  }
}

/**
 * Create new user
 */
async function handleCreateUser(userId: string, body: string | null, headers: Record<string, string>): Promise<APIGatewayProxyResult> {
  try {
    if (!body) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Request body is required' }),
      };
    }

    const userData = JSON.parse(body);
    const now = new Date().toISOString();

    const user: UserItem = {
      userId,
      email: userData.email,
      givenName: userData.givenName,
      familyName: userData.familyName,
      configuration: {
        apiCredentials: {
          clientId: '',
          tenantId: '',
          scopes: ['https://graph.microsoft.com/Mail.Read', 'https://graph.microsoft.com/Calendars.ReadWrite'],
        },
        preferences: {
          summaryThreshold: 500,
          reminderIntervals: [24, 48, 72], // hours
          notificationTypes: ['deadline_reminder', 'follow_up_reminder'],
          classificationSensitivity: 0.7,
        },
        privacy: {
          localProcessingOnly: false,
          dataRetentionDays: 90,
          encryptLocalStorage: true,
        },
      },
      createdAt: now,
      updatedAt: now,
    };

    const command = new PutCommand({
      TableName: USERS_TABLE,
      Item: user,
      ConditionExpression: 'attribute_not_exists(userId)', // Prevent overwriting existing user
    });

    await docClient.send(command);

    const response: ApiResponse<UserItem> = {
      success: true,
      data: user,
      message: 'User created successfully',
    };

    return {
      statusCode: 201,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Create user error:', error);
    
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
      return {
        statusCode: 409,
        headers,
        body: JSON.stringify({ error: 'User already exists' }),
      };
    }
    
    throw error;
  }
}

/**
 * Update user information
 */
async function handleUpdateUser(userId: string, body: string | null, headers: Record<string, string>): Promise<APIGatewayProxyResult> {
  try {
    if (!body) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Request body is required' }),
      };
    }

    const updates = JSON.parse(body);
    const now = new Date().toISOString();

    // Build update expression dynamically
    const updateExpressions: string[] = [];
    const expressionAttributeNames: Record<string, string> = {};
    const expressionAttributeValues: Record<string, any> = {};

    if (updates.givenName) {
      updateExpressions.push('#givenName = :givenName');
      expressionAttributeNames['#givenName'] = 'givenName';
      expressionAttributeValues[':givenName'] = updates.givenName;
    }

    if (updates.familyName) {
      updateExpressions.push('#familyName = :familyName');
      expressionAttributeNames['#familyName'] = 'familyName';
      expressionAttributeValues[':familyName'] = updates.familyName;
    }

    if (updates.configuration) {
      updateExpressions.push('#configuration = :configuration');
      expressionAttributeNames['#configuration'] = 'configuration';
      expressionAttributeValues[':configuration'] = updates.configuration;
    }

    // Always update the updatedAt timestamp
    updateExpressions.push('#updatedAt = :updatedAt');
    expressionAttributeNames['#updatedAt'] = 'updatedAt';
    expressionAttributeValues[':updatedAt'] = now;

    if (updateExpressions.length === 1) { // Only updatedAt
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'No valid fields to update' }),
      };
    }

    const command = new UpdateCommand({
      TableName: USERS_TABLE,
      Key: { userId },
      UpdateExpression: `SET ${updateExpressions.join(', ')}`,
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
      ReturnValues: 'ALL_NEW',
    });

    const result = await docClient.send(command);

    const response: ApiResponse<UserItem> = {
      success: true,
      data: result.Attributes as UserItem,
      message: 'User updated successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Update user error:', error);
    throw error;
  }
}

/**
 * Store Microsoft OAuth tokens for user
 */
async function handleStoreMicrosoftTokens(userId: string, body: string | null, headers: Record<string, string>): Promise<APIGatewayProxyResult> {
  try {
    if (!body) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Request body is required' }),
      };
    }

    const tokens: MicrosoftTokens = JSON.parse(body);
    const now = new Date().toISOString();
    
    // Calculate token expiry (default to 1 hour if not provided)
    const expiryDate = new Date();
    expiryDate.setSeconds(expiryDate.getSeconds() + (tokens.expiresIn || 3600));

    const command = new UpdateCommand({
      TableName: USERS_TABLE,
      Key: { userId },
      UpdateExpression: 'SET #microsoftAccessToken = :accessToken, #microsoftRefreshToken = :refreshToken, #microsoftTokenExpiry = :expiry, #updatedAt = :updatedAt',
      ExpressionAttributeNames: {
        '#microsoftAccessToken': 'microsoftAccessToken',
        '#microsoftRefreshToken': 'microsoftRefreshToken',
        '#microsoftTokenExpiry': 'microsoftTokenExpiry',
        '#updatedAt': 'updatedAt',
      },
      ExpressionAttributeValues: {
        ':accessToken': tokens.accessToken,
        ':refreshToken': tokens.refreshToken,
        ':expiry': expiryDate.toISOString(),
        ':updatedAt': now,
      },
      ReturnValues: 'ALL_NEW',
    });

    const result = await docClient.send(command);

    const response: ApiResponse<{ success: boolean }> = {
      success: true,
      data: { success: true },
      message: 'Microsoft tokens stored successfully',
    };

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(response),
    };
  } catch (error) {
    console.error('Store Microsoft tokens error:', error);
    throw error;
  }
}

/**
 * Get Microsoft OAuth credentials from Secrets Manager
 */
export async function getMicrosoftOAuthCredentials(): Promise<{ clientId: string; clientSecret: string; tenantId: string }> {
  try {
    const command = new GetSecretValueCommand({
      SecretId: MICROSOFT_OAUTH_SECRET,
    });

    const result = await secretsClient.send(command);
    
    if (!result.SecretString) {
      throw new Error('Failed to retrieve Microsoft OAuth credentials');
    }

    return JSON.parse(result.SecretString);
  } catch (error) {
    console.error('Get Microsoft OAuth credentials error:', error);
    throw new Error(`Failed to retrieve OAuth credentials: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}