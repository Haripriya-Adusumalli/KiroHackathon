// AWS Configuration for Outlook Assistant

export interface AWSConfig {
  region: string;
  userPoolId: string;
  userPoolClientId: string;
  identityPoolId: string;
  apiGatewayUrl: string;
  s3BucketName: string;
  cloudFrontDomainName: string;
  usersTableName: string;
  emailsTableName: string;
  microsoftOAuthSecretName: string;
}

// Default configuration - these will be replaced with actual values after deployment
export const defaultAWSConfig: AWSConfig = {
  region: process.env.AWS_REGION || 'us-east-1',
  userPoolId: process.env.REACT_APP_USER_POOL_ID || '',
  userPoolClientId: process.env.REACT_APP_USER_POOL_CLIENT_ID || '',
  identityPoolId: process.env.REACT_APP_IDENTITY_POOL_ID || '',
  apiGatewayUrl: process.env.REACT_APP_API_GATEWAY_URL || '',
  s3BucketName: process.env.REACT_APP_S3_BUCKET_NAME || '',
  cloudFrontDomainName: process.env.REACT_APP_CLOUDFRONT_DOMAIN || '',
  usersTableName: process.env.REACT_APP_USERS_TABLE_NAME || 'outlook-assistant-users',
  emailsTableName: process.env.REACT_APP_EMAILS_TABLE_NAME || 'outlook-assistant-emails',
  microsoftOAuthSecretName: process.env.REACT_APP_MICROSOFT_OAUTH_SECRET_NAME || 'outlook-assistant/microsoft-oauth',
};

// Validate configuration
export function validateAWSConfig(config: AWSConfig): boolean {
  const requiredFields: (keyof AWSConfig)[] = [
    'region',
    'userPoolId',
    'userPoolClientId',
    'identityPoolId',
    'apiGatewayUrl',
  ];

  for (const field of requiredFields) {
    if (!config[field]) {
      console.error(`Missing required AWS configuration: ${field}`);
      return false;
    }
  }

  return true;
}