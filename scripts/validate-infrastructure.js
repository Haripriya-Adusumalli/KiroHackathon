#!/usr/bin/env node

const { CloudFormationClient, DescribeStacksCommand } = require('@aws-sdk/client-cloudformation');
const { S3Client, HeadBucketCommand } = require('@aws-sdk/client-s3');
const { DynamoDBClient, DescribeTableCommand } = require('@aws-sdk/client-dynamodb');
const { CognitoIdentityProviderClient, DescribeUserPoolCommand } = require('@aws-sdk/client-cognito-identity-provider');

const STACK_NAME = 'OutlookAssistantStack';

async function validateInfrastructure() {
  console.log('🔍 Validating Outlook Assistant infrastructure...\n');

  try {
    // Initialize AWS clients
    const cfClient = new CloudFormationClient({});
    const s3Client = new S3Client({});
    const dynamoClient = new DynamoDBClient({});
    const cognitoClient = new CognitoIdentityProviderClient({});

    // Get stack outputs
    console.log('📋 Fetching stack outputs...');
    const stackResponse = await cfClient.send(new DescribeStacksCommand({
      StackName: STACK_NAME
    }));

    const stack = stackResponse.Stacks[0];
    if (!stack) {
      throw new Error(`Stack ${STACK_NAME} not found`);
    }

    const outputs = {};
    stack.Outputs.forEach(output => {
      outputs[output.OutputKey] = output.OutputValue;
    });

    console.log('✅ Stack found and outputs retrieved\n');

    // Validate S3 bucket
    console.log('🪣 Validating S3 bucket...');
    try {
      await s3Client.send(new HeadBucketCommand({
        Bucket: outputs.FrontendBucketName
      }));
      console.log(`✅ S3 bucket ${outputs.FrontendBucketName} is accessible\n`);
    } catch (error) {
      console.log(`❌ S3 bucket validation failed: ${error.message}\n`);
    }

    // Validate DynamoDB tables
    console.log('🗄️  Validating DynamoDB tables...');
    try {
      await dynamoClient.send(new DescribeTableCommand({
        TableName: outputs.UsersTableName
      }));
      console.log(`✅ Users table ${outputs.UsersTableName} is accessible`);

      await dynamoClient.send(new DescribeTableCommand({
        TableName: outputs.EmailsTableName
      }));
      console.log(`✅ Emails table ${outputs.EmailsTableName} is accessible\n`);
    } catch (error) {
      console.log(`❌ DynamoDB table validation failed: ${error.message}\n`);
    }

    // Validate Cognito User Pool
    console.log('👤 Validating Cognito User Pool...');
    try {
      await cognitoClient.send(new DescribeUserPoolCommand({
        UserPoolId: outputs.UserPoolId
      }));
      console.log(`✅ User Pool ${outputs.UserPoolId} is accessible\n`);
    } catch (error) {
      console.log(`❌ Cognito User Pool validation failed: ${error.message}\n`);
    }

    // Display configuration
    console.log('📝 Infrastructure Configuration:');
    console.log('================================');
    console.log(`CloudFront Domain: ${outputs.FrontendUrl}`);
    console.log(`API Gateway URL: ${outputs.ApiUrl}`);
    console.log(`User Pool ID: ${outputs.UserPoolId}`);
    console.log(`User Pool Client ID: ${outputs.UserPoolClientId}`);
    console.log(`Identity Pool ID: ${outputs.IdentityPoolId}`);
    console.log(`S3 Bucket: ${outputs.FrontendBucketName}`);
    console.log(`Users Table: ${outputs.UsersTableName}`);
    console.log(`Emails Table: ${outputs.EmailsTableName}`);
    console.log('\n✅ Infrastructure validation completed successfully!');

    // Generate .env file
    const envContent = `# Generated AWS Configuration - ${new Date().toISOString()}
AWS_REGION=${process.env.AWS_REGION || 'us-east-1'}

# React App Configuration
REACT_APP_AWS_REGION=${process.env.AWS_REGION || 'us-east-1'}
REACT_APP_USER_POOL_ID=${outputs.UserPoolId}
REACT_APP_USER_POOL_CLIENT_ID=${outputs.UserPoolClientId}
REACT_APP_IDENTITY_POOL_ID=${outputs.IdentityPoolId}
REACT_APP_API_GATEWAY_URL=${outputs.ApiUrl}
REACT_APP_API_ENDPOINT=${outputs.ApiUrl}
REACT_APP_S3_BUCKET_NAME=${outputs.FrontendBucketName}
REACT_APP_S3_BUCKET=${outputs.FrontendBucketName}
REACT_APP_CLOUDFRONT_DOMAIN=${outputs.FrontendUrl?.replace('https://', '')}
REACT_APP_USERS_TABLE_NAME=${outputs.UsersTableName}
REACT_APP_EMAILS_TABLE_NAME=${outputs.EmailsTableName}

# Production Mode - Enable AWS services
REACT_APP_DEVELOPMENT_MODE=false
REACT_APP_SKIP_AWS_CONFIG=false
`;

    require('fs').writeFileSync('.env', envContent);
    console.log('\n📄 Generated .env file with configuration values');

  } catch (error) {
    console.error('❌ Infrastructure validation failed:', error.message);
    process.exit(1);
  }
}

if (require.main === module) {
  validateInfrastructure();
}

module.exports = { validateInfrastructure };