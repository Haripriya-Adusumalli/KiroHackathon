# Outlook Assistant Frontend

A React TypeScript application for intelligent email management with Microsoft Outlook integration.

## Features

- **Responsive Design**: Optimized for desktop, tablet, and mobile devices
- **Material-UI Components**: Modern, accessible UI components
- **AWS Amplify Integration**: Authentication and API management
- **TypeScript**: Type-safe development
- **Email Management Interface**: Dashboard, email list, and settings pages

## Getting Started

### Prerequisites

- Node.js 16+ 
- npm or yarn

### Installation

```bash
# Install dependencies
npm install

# Start development server
npm start
```

### Environment Configuration

Copy `.env.example` to `.env.local` and configure:

```
REACT_APP_AWS_REGION=us-east-1
REACT_APP_USER_POOL_ID=your-user-pool-id
REACT_APP_USER_POOL_CLIENT_ID=your-user-pool-client-id
REACT_APP_API_ENDPOINT=https://your-api-gateway-endpoint
REACT_APP_S3_BUCKET=your-s3-bucket-name
```

### Build for Production

```bash
# Build for production
npm run build

# Deploy to S3 (requires AWS CLI configured)
npm run build:s3
```

## Project Structure

```
src/
├── components/          # Reusable UI components
│   ├── Auth/           # Authentication components
│   └── Layout/         # Layout components
├── contexts/           # React contexts
├── pages/              # Page components
│   ├── Auth/          # Authentication pages
│   ├── Dashboard/     # Dashboard page
│   ├── EmailList/     # Email management page
│   └── Settings/      # Settings page
├── theme/             # Material-UI theme configuration
├── types/             # TypeScript type definitions
└── config/            # Configuration files
```

## Available Scripts

- `npm start` - Start development server
- `npm run build` - Build for production
- `npm test` - Run tests
- `npm run build:s3` - Build and deploy to S3

## Responsive Design

The application is built with responsive design principles:

- **Mobile First**: Optimized for mobile devices
- **Breakpoints**: xs (0px), sm (600px), md (960px), lg (1280px), xl (1920px)
- **Adaptive Layout**: Navigation drawer collapses on mobile
- **Touch-Friendly**: Appropriate touch targets and spacing

## Authentication

- **AWS Cognito Integration**: Complete user management with sign up, sign in, and profile management
- **Microsoft OAuth**: Full Microsoft Graph API integration for Outlook access
- **Protected Routes**: Authentication guards and Microsoft account verification
- **Automatic Token Refresh**: Seamless token management for both AWS and Microsoft services
- **User Profile Management**: Complete profile interface with account linking

## Microsoft Integration

The application integrates with Microsoft Graph API to provide:

- **Email Access**: Read and analyze Outlook emails
- **Calendar Integration**: Create events for deadlines and reminders
- **Secure Authentication**: OAuth 2.0 flow with proper scope management
- **Token Management**: Automatic token refresh and error handling

### Required Microsoft Permissions

- `Mail.Read` - Read user emails
- `Mail.ReadWrite` - Manage email metadata
- `Calendars.ReadWrite` - Create calendar events
- `User.Read` - Access user profile information

## Deployment

### Environment Variables

Set these environment variables before deployment:

```bash
# For PowerShell
$env:S3_BUCKET_NAME="your-s3-bucket-name"
$env:CLOUDFRONT_DISTRIBUTION_ID="your-cloudfront-distribution-id"

# For Bash
export S3_BUCKET_NAME="your-s3-bucket-name"
export CLOUDFRONT_DISTRIBUTION_ID="your-cloudfront-distribution-id"
```

### Deploy to AWS

```bash
# Using npm script (PowerShell)
npm run deploy:frontend

# Using script directly
powershell -ExecutionPolicy Bypass -File scripts/deploy-frontend.ps1
```