# Backend Documentation - Outlook Assistant AWS Architecture

## **AWS Architecture Overview**

Your Outlook Assistant is a sophisticated serverless application built on AWS with a comprehensive set of services. Here's the complete breakdown:

### **🏗️ Core Infrastructure Components**

#### **1. Frontend Hosting & Distribution**
- **Amazon S3**: Static website hosting for React frontend
  - Bucket: `outlook-assistant-frontend-{account-id}`
  - Configured for website hosting with error handling
  - Block public access enabled (secured via CloudFront)

- **Amazon CloudFront**: Global CDN for frontend distribution
  - Origin Access Identity (OAI) for secure S3 access
  - HTTPS redirect enforced
  - Custom error pages (404/403 → index.html for SPA routing)
  - Gzip compression enabled
  - Price Class 100 (North America & Europe)

#### **2. Authentication & Authorization**
- **Amazon Cognito User Pool**: User authentication
  - Email-based sign-in
  - Password policies enforced
  - Self-registration enabled
  - Email verification required
  - Standard attributes: email, given name, family name

- **Amazon Cognito Identity Pool**: AWS resource access
  - Federated identity for authenticated users
  - IAM roles for fine-grained permissions

- **AWS Secrets Manager**: Microsoft OAuth credentials
  - Stores Microsoft Graph API credentials securely
  - Auto-generated client secret with rotation capability

#### **3. API Layer**
- **Amazon API Gateway**: RESTful API with comprehensive endpoints
  - `/api/v1/emails` - Email processing and retrieval
  - `/api/v1/classify` - Email classification
  - `/api/v1/summarize` - Email summarization
  - `/api/v1/attachments` - Attachment processing
  - `/api/v1/deadlines` - Deadline management
  - `/api/v1/followups` - Follow-up tracking
  - `/api/v1/notifications` - Notification management
  - `/api/v1/users` - User profile management
  - CORS enabled for cross-origin requests
  - Cognito authorizer for authentication
  - Request validation and throttling (100 req/sec, 200 burst)

### **🗄️ Data Storage Components**

#### **1. Primary Databases (DynamoDB)**
- **Users Table**: `outlook-assistant-users`
  - Partition Key: `userId`
  - GSI: `EmailIndex` for email lookups
  - Stores user profiles and Microsoft tokens

- **Emails Table**: `outlook-assistant-emails`
  - Partition Key: `userId`, Sort Key: `emailId`
  - GSI: `TimestampIndex` for time-based queries
  - GSI: `ClassificationIndex` for filtering by classification
  - Stores processed email metadata and analysis results

- **Feedback Table**: `outlook-assistant-feedback`
  - Partition Key: `userId`, Sort Key: `emailId`
  - GSI: `FeedbackTimestampIndex`
  - TTL enabled for automatic cleanup
  - Stores user feedback for ML model improvement

- **A/B Testing Table**: `outlook-assistant-ab-tests`
  - Partition Key: `testType`
  - Manages feature flags and experiments

- **Metrics Table**: `outlook-assistant-metrics`
  - Partition Key: `testId`, Sort Key: `modelVersion`
  - TTL enabled for metrics retention
  - Stores ML model performance metrics

#### **2. File Storage (S3)**
- **Attachments Bucket**: `outlook-assistant-attachments-{account-id}`
  - Stores email attachments securely
  - Server-side encryption enabled
  - Versioning enabled

- **ML Training Bucket**: `outlook-assistant-ml-data-{account-id}`
  - Stores training data and ML models
  - Used by SageMaker for model training
  - Versioned for model lifecycle management

### **⚡ Serverless Compute (Lambda Functions)**

#### **Core Processing Functions**
1. **User Management** (`outlook-assistant-user-management`)
   - Handles user profile operations
   - Manages Microsoft OAuth token refresh

2. **Email Processor** (`outlook-assistant-email-processor`)
   - Main email processing orchestrator
   - Integrates with Microsoft Graph API
   - Handles both API Gateway and EventBridge events

3. **Email Classifier** (`outlook-assistant-email-classifier`)
   - ML-powered email classification (actionable vs non-actionable)
   - Confidence scoring and categorization

4. **Email Summarizer** (`outlook-assistant-email-summarizer`)
   - Generates concise email summaries
   - Extracts key points and action items

5. **Attachment Processor** (`outlook-assistant-attachment-processor`)
   - Processes email attachments
   - Text extraction from documents
   - Higher memory allocation (1024MB) for document processing

#### **Intelligence & Automation Functions**
6. **Deadline Extractor** (`outlook-assistant-deadline-extractor`)
   - NLP-based deadline detection from email content
   - Date parsing and normalization

7. **Deadline Reminder** (`outlook-assistant-deadline-reminder`)
   - Scheduled deadline notifications
   - Escalation handling

8. **Follow-up Detector** (`outlook-assistant-follow-up-detector`)
   - Identifies emails requiring follow-up
   - 48-hour response tracking

9. **Follow-up Reminder** (`outlook-assistant-follow-up-reminder`)
   - Automated follow-up reminders
   - Escalation after multiple attempts

10. **Follow-up Suggestion Generator** (`outlook-assistant-followup-suggestion-generator`)
    - AI-powered follow-up message suggestions
    - Context-aware recommendations

11. **External Response Monitor** (`outlook-assistant-external-response-monitor`)
    - 72-hour external response tracking
    - Conversation thread monitoring

12. **Notification Service** (`outlook-assistant-notification-service`)
    - Centralized notification delivery
    - Multi-channel notification support

#### **ML & Analytics Functions**
13. **ML Model Trainer** (`outlook-assistant-ml-model-trainer`)
    - Automated model training pipeline
    - Integration with SageMaker

14. **ML Model Inference** (`outlook-assistant-ml-model-inference`)
    - Real-time ML predictions
    - Model serving and A/B testing

### **🔄 Workflow Orchestration (Step Functions)**

#### **1. Follow-up Workflow** (`followup-workflow.json`)
- **Purpose**: 48-hour email response tracking
- **States**:
  - Wait for follow-up time
  - Check email status
  - Send reminders if needed
  - Track reminder count
  - Escalate after 3 attempts
  - Mark as resolved when appropriate

#### **2. External Response Workflow** (`external-response-workflow.json`)
- **Purpose**: 72-hour external response monitoring
- **States**:
  - Wait 72 hours for external response
  - Check for external responses
  - Generate follow-up suggestions
  - Send notifications
  - Update tracking status

### **📊 Monitoring & Observability**

#### **CloudWatch Components**
- **Custom Dashboards**:
  - Operational Dashboard: System health metrics
  - Business Dashboard: KPI tracking
  - Security Dashboard: Security events monitoring

- **Alarms & Notifications**:
  - Lambda error rate alarms
  - API Gateway 4xx/5xx error alarms
  - DynamoDB throttling alarms
  - CloudFront error rate alarms
  - SNS topic for alert notifications

- **Custom Metrics**:
  - `EmailsProcessed`: Business volume tracking
  - `ClassificationAccuracy`: ML model performance
  - `SummarizationLatency`: Performance monitoring
  - `AuthenticationFailures`: Security monitoring

#### **X-Ray Tracing**
- Distributed tracing across all Lambda functions
- Service map visualization
- Performance insights and bottleneck identification

#### **Log Aggregation**
- Centralized logging for all Lambda functions
- 30-day retention policy
- Structured logging with correlation IDs

### **🚀 CI/CD Pipeline (CodePipeline)**

#### **Pipeline Stages**
1. **Source**: CodeCommit repository
2. **Build**: Parallel builds for Lambda and Frontend
   - Lambda build: Tests, TypeScript compilation, CDK synthesis
   - Frontend build: React production build with optimization
3. **Deploy**: Infrastructure and application deployment
4. **Validate**: Post-deployment validation and smoke tests

#### **Build Projects (CodeBuild)**
- **Lambda Build**: Node.js 18, runs tests, builds deployment packages
- **Frontend Build**: React optimization, static asset generation
- **Validation**: Infrastructure validation and smoke tests

### **🔐 Security Components**

#### **IAM Roles & Policies**
- **Lambda Execution Roles**: Function-specific permissions
- **SageMaker Role**: ML model training permissions
- **Authenticated User Role**: Frontend AWS SDK access
- **CodeBuild Role**: Deployment permissions

#### **Security Features**
- **Encryption**: All data encrypted at rest and in transit
- **VPC**: Optional VPC deployment for enhanced security
- **Secrets Management**: Secure credential storage
- **CORS**: Properly configured cross-origin policies
- **Authentication**: Multi-factor authentication support

### **🤖 Machine Learning Infrastructure**

#### **SageMaker Integration**
- **Training Jobs**: Automated model training
- **Endpoints**: Real-time inference
- **Model Registry**: Version management
- **A/B Testing**: Model comparison framework

#### **ML Pipeline**
- Data collection from user interactions
- Feature engineering and preprocessing
- Model training and validation
- Deployment and monitoring
- Feedback loop for continuous improvement

### **💰 Cost Optimization Features**

- **DynamoDB**: Pay-per-request billing
- **Lambda**: Pay-per-execution with optimized memory allocation
- **S3**: Intelligent tiering for cost optimization
- **CloudFront**: Edge caching to reduce origin requests
- **Resource Tagging**: Cost tracking and allocation

### **🔄 Integration Points**

#### **Microsoft Graph API**
- OAuth 2.0 authentication flow
- Email synchronization
- Attachment download
- Calendar integration (future)

#### **External Services**
- **Amazon Comprehend**: NLP for classification
- **Amazon Bedrock**: Advanced AI capabilities
- **Amazon Textract**: Document text extraction
- **Amazon SES**: Email notifications

## **Architecture Diagrams**

### **High-Level Architecture**
```
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   React App     │────│   CloudFront     │────│      S3         │
│   (Frontend)    │    │   (CDN)          │    │   (Static)      │
└─────────────────┘    └──────────────────┘    └─────────────────┘
         │
         │ HTTPS/API Calls
         ▼
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   API Gateway   │────│   Lambda         │────│   DynamoDB      │
│   (REST API)    │    │   (Functions)    │    │   (Database)    │
└─────────────────┘    └──────────────────┘    └─────────────────┘
         │                       │
         │                       │
         ▼                       ▼
┌─────────────────┐    ┌──────────────────┐
│   Cognito       │    │   Step Functions │
│   (Auth)        │    │   (Workflows)    │
└─────────────────┘    └──────────────────┘
```

### **Data Flow Architecture**
```
Microsoft Graph API
         │
         ▼
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│ Email Processor │────│   Classifier     │────│   Summarizer    │
│    Lambda       │    │    Lambda        │    │    Lambda       │
└─────────────────┘    └──────────────────┘    └─────────────────┘
         │                       │                       │
         ▼                       ▼                       ▼
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   DynamoDB      │    │   DynamoDB       │    │   DynamoDB      │
│   (Emails)      │    │ (Classifications)│    │  (Summaries)    │
└─────────────────┘    └──────────────────┘    └─────────────────┘
```

## **Performance Characteristics**

### **Scalability**
- **Auto-scaling**: All services scale automatically based on demand
- **Concurrent Executions**: Lambda functions can handle thousands of concurrent requests
- **Global Distribution**: CloudFront provides global edge locations
- **Database Performance**: DynamoDB provides single-digit millisecond latency

### **Availability**
- **Multi-AZ**: All services deployed across multiple availability zones
- **Fault Tolerance**: Automatic failover and recovery
- **Backup & Recovery**: Point-in-time recovery for DynamoDB
- **Monitoring**: Comprehensive health checks and alerting

### **Security**
- **Encryption**: End-to-end encryption for all data
- **Authentication**: Multi-factor authentication support
- **Authorization**: Fine-grained IAM permissions
- **Compliance**: SOC, PCI, HIPAA compliant infrastructure

This architecture provides a highly scalable, secure, and cost-effective solution for intelligent email processing with comprehensive monitoring, automated workflows, and machine learning capabilities. The serverless design ensures automatic scaling and minimal operational overhead while maintaining high availability and performance.

## **Getting Started**

### **Prerequisites**
- AWS CLI configured with appropriate permissions
- Node.js 18+ installed
- AWS CDK CLI installed
- Microsoft Azure AD application registered

### **Deployment**
1. Clone the repository
2. Install dependencies: `npm install`
3. Configure AWS credentials
4. Deploy infrastructure: `npm run deploy`
5. Configure Microsoft OAuth credentials in Secrets Manager
6. Deploy frontend: `npm run deploy:frontend`

### **Configuration**
- Update `src/config/aws-config.js` with deployed resource ARNs
- Configure Microsoft Graph API credentials
- Set up monitoring alerts and dashboards
- Configure notification preferences

For detailed deployment instructions, see [DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md).