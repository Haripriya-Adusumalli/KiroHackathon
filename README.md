# Outlook Assistant

An intelligent email management system that helps users stay organized and productive by automatically classifying emails, summarizing content, tracking follow-ups, and managing deadlines.

## Architecture

This application is built using AWS serverless architecture:

- **Frontend**: React application hosted on S3 with CloudFront CDN
- **Authentication**: AWS Cognito User Pool with Microsoft OAuth integration
- **API**: AWS API Gateway with Lambda functions
- **Database**: DynamoDB for user data and email metadata
- **Processing**: AWS Lambda functions with AI services (Comprehend, Bedrock)

## Prerequisites

- Node.js 18+ and npm
- AWS CLI configured with appropriate permissions
- AWS CDK CLI installed (`npm install -g aws-cdk`)

## Infrastructure Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure AWS Credentials

```bash
aws configure
```

### 3. Bootstrap CDK (First time only)

```bash
npx cdk bootstrap
```

### 4. Deploy Infrastructure

```bash
# Make deployment script executable (Linux/Mac)
chmod +x scripts/deploy.sh

# Run deployment
./scripts/deploy.sh

# Or deploy manually
npx cdk deploy
```

### 5. Note the Output Values

After deployment, save the output values:
- User Pool ID
- User Pool Client ID  
- Identity Pool ID
- API Gateway URL
- S3 Bucket Name
- CloudFront Domain Name

## Infrastructure Components

### S3 + CloudFront
- S3 bucket for React frontend hosting
- CloudFront distribution for global CDN
- Origin Access Identity for secure access

### Cognito Authentication
- User Pool for user management
- User Pool Client for application access
- Identity Pool for AWS resource access
- Support for Microsoft OAuth integration

### API Gateway
- RESTful API endpoints
- CORS configuration
- Cognito authorization
- Rate limiting and throttling

### DynamoDB Tables

#### Users Table
- Partition Key: `userId`
- GSI: `EmailIndex` (email)
- Stores user profiles and preferences

#### Emails Table  
- Partition Key: `userId`
- Sort Key: `emailId`
- GSI: `TimestampIndex` (userId, timestamp)
- GSI: `ClassificationIndex` (userId, classification)
- Stores email metadata and processing results

## Environment Configuration

Create a `.env` file in your React application with the deployment outputs:

```env
REACT_APP_AWS_REGION=us-east-1
REACT_APP_USER_POOL_ID=us-east-1_xxxxxxxxx
REACT_APP_USER_POOL_CLIENT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxx
REACT_APP_IDENTITY_POOL_ID=us-east-1:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
REACT_APP_API_GATEWAY_URL=https://xxxxxxxxxx.execute-api.us-east-1.amazonaws.com/prod
REACT_APP_S3_BUCKET_NAME=outlook-assistant-frontend-xxxxxxxxxxxx
REACT_APP_CLOUDFRONT_DOMAIN=xxxxxxxxxxxxxx.cloudfront.net
```

## Development

### Local Development

```bash
# Install dependencies
npm install

# Start development server (for React app)
npm start

# Run tests
npm test

# Build for production
npm run build
```

### CDK Commands

```bash
# Synthesize CloudFormation template
npx cdk synth

# Deploy stack
npx cdk deploy

# Destroy stack
npx cdk destroy

# View differences
npx cdk diff
```

## Security Features

- **Encryption**: All data encrypted at rest and in transit
- **Authentication**: Cognito User Pool with MFA support
- **Authorization**: API Gateway with Cognito authorizers
- **Access Control**: IAM roles with least privilege principle
- **CORS**: Properly configured for frontend domain

## Monitoring

The infrastructure includes:
- CloudWatch logging for all Lambda functions
- API Gateway access logging
- DynamoDB point-in-time recovery
- CloudFront access logging

## Cost Optimization

- **Serverless**: Pay-per-use Lambda functions
- **DynamoDB**: On-demand billing mode
- **S3**: Intelligent tiering for cost optimization
- **CloudFront**: Price class 100 for cost control

## Cleanup

To destroy all resources:

```bash
# Make script executable (Linux/Mac)
chmod +x scripts/destroy.sh

# Run destruction
./scripts/destroy.sh

# Or destroy manually
npx cdk destroy
```

## Next Steps

1. Deploy the infrastructure using the steps above
2. Implement Lambda functions for email processing (Task 2)
3. Build the React frontend application (Task 3)
4. Configure Microsoft Graph API integration (Task 4)

## Support

For issues and questions, please refer to the project documentation or create an issue in the repository.