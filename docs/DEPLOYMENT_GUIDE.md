# Deployment Guide

This guide covers the CI/CD pipeline setup and deployment process for the Outlook Assistant application.

## Overview

The Outlook Assistant uses a multi-stage deployment pipeline that includes:

1. **Source Control**: Git-based source control (GitHub/CodeCommit)
2. **Build Stage**: Automated testing, TypeScript compilation, and artifact creation
3. **Deploy Stage**: Infrastructure deployment and frontend deployment
4. **Validation Stage**: Smoke tests and deployment validation

## Deployment Options

### Option 1: AWS CodePipeline (Recommended for AWS-native environments)

#### Prerequisites
- AWS CLI configured with appropriate permissions
- CDK CLI installed (`npm install -g aws-cdk`)
- Node.js 18+ installed

#### Setup Steps

1. **Deploy the CI/CD Pipeline Stack**:
   ```bash
   # Set environment variable to include CI/CD stack
   export DEPLOY_CICD=true
   
   # Deploy the pipeline infrastructure
   npm run deploy:cicd
   ```

2. **Configure CodeCommit Repository**:
   ```bash
   # Get the repository clone URL from the stack outputs
   aws cloudformation describe-stacks --stack-name CICDPipelineStack \
     --query 'Stacks[0].Outputs[?OutputKey==`RepositoryCloneUrl`].OutputValue' \
     --output text
   
   # Add the CodeCommit repository as a remote
   git remote add aws <repository-clone-url>
   
   # Push your code to trigger the pipeline
   git push aws main
   ```

3. **Monitor Pipeline Execution**:
   - Go to AWS CodePipeline console
   - Find the "outlook-assistant-pipeline"
   - Monitor the execution stages

#### Pipeline Stages

1. **Source**: Pulls code from CodeCommit repository
2. **Build**: 
   - Runs unit tests for both backend and frontend
   - Compiles TypeScript
   - Builds React application
   - Synthesizes CloudFormation templates
3. **Deploy**:
   - Deploys infrastructure using CloudFormation
   - Deploys frontend to S3 and invalidates CloudFront
4. **Validate**:
   - Runs smoke tests
   - Validates deployment health

### Option 2: GitHub Actions (Recommended for GitHub repositories)

#### Prerequisites
- GitHub repository
- AWS credentials configured as GitHub secrets

#### Setup Steps

1. **Configure GitHub Secrets**:
   Go to your GitHub repository settings and add these secrets:
   - `AWS_ACCESS_KEY_ID`
   - `AWS_SECRET_ACCESS_KEY`

2. **Push to Main Branch**:
   The workflow will automatically trigger on pushes to the main branch.

3. **Monitor Workflow**:
   - Go to the "Actions" tab in your GitHub repository
   - Monitor the "Deploy Outlook Assistant" workflow

### Option 3: Manual Deployment

#### Prerequisites
- AWS CLI configured
- CDK CLI installed
- Node.js 18+ installed

#### Steps

1. **Install Dependencies**:
   ```bash
   npm install
   cd frontend && npm install && cd ..
   ```

2. **Run Tests**:
   ```bash
   npm test
   cd frontend && npm test && cd ..
   ```

3. **Build and Deploy**:
   ```bash
   npm run deploy:full
   ```

4. **Deploy Frontend**:
   ```bash
   npm run deploy:with-invalidation
   ```

5. **Run Validation**:
   ```bash
   npm run test:smoke
   ```

## Environment Configuration

### Environment Variables

The following environment variables can be configured:

- `AWS_REGION`: AWS region for deployment (default: us-east-1)
- `STACK_NAME`: CloudFormation stack name (default: OutlookAssistantStack)
- `DEPLOY_CICD`: Set to 'true' to include CI/CD pipeline stack

### AWS Permissions

The deployment requires the following AWS permissions:

- CloudFormation: Full access
- Lambda: Full access
- API Gateway: Full access
- S3: Full access
- DynamoDB: Full access
- Cognito: Full access
- Secrets Manager: Full access
- CloudFront: Create invalidations
- IAM: Create and manage roles and policies

## Rollback Procedures

### Automatic Rollback

The CI/CD pipeline includes automatic rollback capabilities:

1. **CloudFormation Rollback**: Automatic rollback on stack deployment failures
2. **Frontend Rollback**: Manual rollback using the rollback script

### Manual Rollback

```bash
# Rollback frontend deployment
npm run rollback

# Rollback infrastructure (if needed)
aws cloudformation cancel-update-stack --stack-name OutlookAssistantStack
```

## Monitoring and Troubleshooting

### Build Logs

- **CodePipeline**: Check CloudWatch Logs for CodeBuild projects
- **GitHub Actions**: Check the Actions tab in your repository

### Common Issues

1. **Permission Errors**: Ensure AWS credentials have sufficient permissions
2. **Build Failures**: Check test results and TypeScript compilation errors
3. **Deployment Failures**: Check CloudFormation events and stack status
4. **Frontend Issues**: Verify S3 bucket permissions and CloudFront configuration

### Smoke Tests

The deployment includes automated smoke tests that verify:

- CloudFormation stack deployment status
- API Gateway deployment
- Lambda function deployment and health
- Frontend deployment and accessibility

Run smoke tests manually:
```bash
npm run test:smoke
```

## Security Considerations

1. **Secrets Management**: All sensitive data is stored in AWS Secrets Manager
2. **IAM Roles**: Principle of least privilege for all IAM roles
3. **Encryption**: Data encryption at rest and in transit
4. **Access Control**: API Gateway authentication and authorization

## Performance Optimization

1. **Build Caching**: CodeBuild uses Docker layer caching
2. **Dependency Caching**: npm dependencies are cached between builds
3. **CloudFront**: CDN for frontend assets
4. **Lambda Optimization**: Appropriate memory and timeout settings

## Cost Optimization

1. **Serverless Architecture**: Pay-per-use Lambda functions
2. **DynamoDB On-Demand**: Pay-per-request pricing
3. **S3 Lifecycle Policies**: Automatic cleanup of old artifacts
4. **CloudWatch Log Retention**: Configured log retention periods

## Support and Maintenance

### Regular Maintenance Tasks

1. **Dependency Updates**: Regularly update npm dependencies
2. **Security Patches**: Apply security updates promptly
3. **Performance Monitoring**: Monitor CloudWatch metrics
4. **Cost Monitoring**: Review AWS cost reports

### Backup and Recovery

1. **Code Backup**: Source code in version control
2. **Data Backup**: DynamoDB point-in-time recovery enabled
3. **Configuration Backup**: Infrastructure as Code in CDK

For additional support, refer to the project documentation or contact the development team.