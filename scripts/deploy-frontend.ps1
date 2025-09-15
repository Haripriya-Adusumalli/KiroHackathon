# Frontend deployment script for Outlook Assistant (PowerShell)
# This script builds the React application and deploys it to S3

Write-Host "🚀 Starting frontend deployment..." -ForegroundColor Green

# Check if AWS CLI is installed
if (-not (Get-Command aws -ErrorAction SilentlyContinue)) {
    Write-Host "❌ AWS CLI is not installed. Please install it first." -ForegroundColor Red
    exit 1
}

# Check if we're in the right directory
if (-not (Test-Path "frontend/package.json")) {
    Write-Host "❌ frontend/package.json not found. Please run this script from the project root." -ForegroundColor Red
    exit 1
}

# Install frontend dependencies
Write-Host "📦 Installing frontend dependencies..." -ForegroundColor Yellow
Set-Location frontend
npm install

# Build the React application
Write-Host "🔨 Building React application..." -ForegroundColor Yellow
npm run build

# Check if S3 bucket name is provided
if (-not $env:S3_BUCKET_NAME) {
    Write-Host "⚠️  S3_BUCKET_NAME environment variable not set." -ForegroundColor Yellow
    Write-Host "Please set it with: `$env:S3_BUCKET_NAME='your-bucket-name'" -ForegroundColor Yellow
    exit 1
}

# Deploy to S3
Write-Host "☁️  Deploying to S3 bucket: $env:S3_BUCKET_NAME" -ForegroundColor Cyan
aws s3 sync build/ s3://$env:S3_BUCKET_NAME --delete

# Invalidate CloudFront cache if distribution ID is provided
if ($env:CLOUDFRONT_DISTRIBUTION_ID) {
    Write-Host "🔄 Invalidating CloudFront cache..." -ForegroundColor Cyan
    aws cloudfront create-invalidation --distribution-id $env:CLOUDFRONT_DISTRIBUTION_ID --paths "/*"
}

Write-Host "✅ Frontend deployment completed successfully!" -ForegroundColor Green
Write-Host "🌐 Your application should be available at your CloudFront distribution URL" -ForegroundColor Green

Set-Location ..