#!/bin/bash

# Frontend deployment script for Outlook Assistant
# This script builds the React application and deploys it to S3

set -e

echo "🚀 Starting frontend deployment..."

# Check if AWS CLI is installed
if ! command -v aws &> /dev/null; then
    echo "❌ AWS CLI is not installed. Please install it first."
    exit 1
fi

# Check if we're in the right directory
if [ ! -f "frontend/package.json" ]; then
    echo "❌ frontend/package.json not found. Please run this script from the project root."
    exit 1
fi

# Install frontend dependencies
echo "📦 Installing frontend dependencies..."
cd frontend
npm install

# Build the React application
echo "🔨 Building React application..."
npm run build

# Check if S3 bucket name is provided
if [ -z "$S3_BUCKET_NAME" ]; then
    echo "⚠️  S3_BUCKET_NAME environment variable not set."
    echo "Please set it with: export S3_BUCKET_NAME=your-bucket-name"
    exit 1
fi

# Deploy to S3
echo "☁️  Deploying to S3 bucket: $S3_BUCKET_NAME"
aws s3 sync build/ s3://$S3_BUCKET_NAME --delete

# Invalidate CloudFront cache if distribution ID is provided
if [ ! -z "$CLOUDFRONT_DISTRIBUTION_ID" ]; then
    echo "🔄 Invalidating CloudFront cache..."
    aws cloudfront create-invalidation --distribution-id $CLOUDFRONT_DISTRIBUTION_ID --paths "/*"
fi

echo "✅ Frontend deployment completed successfully!"
echo "🌐 Your application should be available at your CloudFront distribution URL"

cd ..