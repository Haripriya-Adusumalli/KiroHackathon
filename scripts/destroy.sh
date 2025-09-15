#!/bin/bash

# Outlook Assistant Destruction Script

set -e

echo "🗑️  Starting Outlook Assistant stack destruction..."

# Confirm destruction
read -p "Are you sure you want to destroy the Outlook Assistant stack? This will delete all resources. (y/N): " -n 1 -r
echo
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "❌ Destruction cancelled."
    exit 1
fi

# Empty S3 buckets first (CDK can't delete non-empty buckets)
echo "🧹 Emptying S3 buckets..."
BUCKET_NAME=$(aws cloudformation describe-stacks --stack-name OutlookAssistantStack --query 'Stacks[0].Outputs[?OutputKey==`FrontendBucketName`].OutputValue' --output text 2>/dev/null || echo "")

if [ ! -z "$BUCKET_NAME" ]; then
    echo "Emptying bucket: $BUCKET_NAME"
    aws s3 rm s3://$BUCKET_NAME --recursive || true
fi

# Destroy the stack
echo "☁️  Destroying AWS resources..."
npx cdk destroy --force

echo "✅ Stack destroyed successfully!"