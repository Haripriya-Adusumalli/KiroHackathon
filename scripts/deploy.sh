#!/bin/bash

# Outlook Assistant Deployment Script

set -e

echo "🚀 Starting Outlook Assistant deployment..."

# Check if AWS CLI is configured
if ! aws sts get-caller-identity > /dev/null 2>&1; then
    echo "❌ AWS CLI not configured. Please run 'aws configure' first."
    exit 1
fi

# Install dependencies
echo "📦 Installing dependencies..."
npm install

# Bootstrap CDK (if not already done)
echo "🔧 Bootstrapping CDK..."
npx cdk bootstrap

# Synthesize CloudFormation template
echo "🏗️  Synthesizing CloudFormation template..."
npx cdk synth

# Deploy the stack
echo "☁️  Deploying to AWS..."
npx cdk deploy --require-approval never

echo "✅ Deployment completed successfully!"
echo ""
echo "📋 Next steps:"
echo "1. Note the output values from the deployment"
echo "2. Configure your React frontend with the Cognito and API Gateway details"
echo "3. Build and deploy your React application to the S3 bucket"
echo ""
echo "🔍 To view stack outputs:"
echo "aws cloudformation describe-stacks --stack-name OutlookAssistantStack --query 'Stacks[0].Outputs'"