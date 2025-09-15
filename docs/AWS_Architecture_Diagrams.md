# AWS Architecture Diagrams - Outlook Assistant

## High-Level System Architecture

```mermaid
graph TB
    %% Frontend Layer
    subgraph "Frontend Layer"
        User[👤 User]
        ReactApp[React Application]
        CF[CloudFront CDN]
        S3Frontend[S3 Static Hosting]
    end

    %% API Layer
    subgraph "API Layer"
        APIGW[API Gateway]
        CognitoAuth[Cognito User Pool]
        CognitoIdentity[Cognito Identity Pool]
    end

    %% Compute Layer
    subgraph "Compute Layer - Core Processing"
        EmailProcessor[📧 Email Processor]
        UserMgmt[👤 User Management]
        Classifier[🔍 Email Classifier]
        Summarizer[📝 Email Summarizer]
        AttachmentProc[📎 Attachment Processor]
    end

    %% Intelligence Layer
    subgraph "Compute Layer - Intelligence"
        DeadlineExtractor[⏰ Deadline Extractor]
        DeadlineReminder[🔔 Deadline Reminder]
        FollowUpDetector[🔄 Follow-up Detector]
        FollowUpReminder[📬 Follow-up Reminder]
        FollowUpSuggestion[💡 Follow-up Suggestions]
        ExternalMonitor[👁️ External Response Monitor]
        NotificationSvc[📢 Notification Service]
    end

    %% ML Layer
    subgraph "ML Layer"
        MLTrainer[🤖 ML Model Trainer]
        MLInference[🧠 ML Inference]
        SageMaker[Amazon SageMaker]
    end

    %% Data Layer
    subgraph "Data Layer"
        UsersTable[(👥 Users Table)]
        EmailsTable[(📧 Emails Table)]
        FeedbackTable[(📊 Feedback Table)]
        ABTestTable[(🧪 A/B Test Table)]
        MetricsTable[(📈 Metrics Table)]
        AttachmentsBucket[📎 Attachments S3]
        MLBucket[🤖 ML Data S3]
    end

    %% Workflow Layer
    subgraph "Workflow Orchestration"
        FollowUpWorkflow[🔄 Follow-up Workflow]
        ExternalWorkflow[👁️ External Response Workflow]
        EventBridge[EventBridge]
    end

    %% External Services
    subgraph "External Services"
        MSGraph[Microsoft Graph API]
        SecretsManager[AWS Secrets Manager]
    end

    %% Monitoring Layer
    subgraph "Monitoring & Observability"
        CloudWatch[CloudWatch]
        XRay[X-Ray Tracing]
        SNS[SNS Alerts]
    end

    %% User Flow
    User --> ReactApp
    ReactApp --> CF
    CF --> S3Frontend
    ReactApp --> APIGW

    %% Authentication Flow
    APIGW --> CognitoAuth
    CognitoAuth --> CognitoIdentity

    %% API to Lambda Flow
    APIGW --> EmailProcessor
    APIGW --> UserMgmt
    APIGW --> Classifier
    APIGW --> Summarizer

    %% Core Processing Flow
    EmailProcessor --> MSGraph
    EmailProcessor --> SecretsManager
    EmailProcessor --> UsersTable
    EmailProcessor --> EmailsTable
    EmailProcessor --> AttachmentsBucket

    %% Intelligence Flow
    EmailProcessor --> EventBridge
    EventBridge --> FollowUpWorkflow
    EventBridge --> ExternalWorkflow
    
    FollowUpWorkflow --> FollowUpDetector
    FollowUpWorkflow --> FollowUpReminder
    ExternalWorkflow --> ExternalMonitor
    ExternalWorkflow --> FollowUpSuggestion

    %% ML Flow
    EmailsTable --> MLTrainer
    MLTrainer --> SageMaker
    SageMaker --> MLBucket
    MLInference --> SageMaker
    Classifier --> MLInference

    %% Data Flow
    Classifier --> EmailsTable
    Summarizer --> EmailsTable
    DeadlineExtractor --> EmailsTable
    AttachmentProc --> AttachmentsBucket
    
    %% Monitoring Flow
    EmailProcessor --> CloudWatch
    Classifier --> XRay
    CloudWatch --> SNS

    %% Styling
    classDef frontend fill:#e1f5fe
    classDef api fill:#f3e5f5
    classDef compute fill:#e8f5e8
    classDef intelligence fill:#fff3e0
    classDef ml fill:#fce4ec
    classDef data fill:#f1f8e9
    classDef workflow fill:#e0f2f1
    classDef external fill:#fff8e1
    classDef monitoring fill:#f3e5f5

    class ReactApp,CF,S3Frontend frontend
    class APIGW,CognitoAuth,CognitoIdentity api
    class EmailProcessor,UserMgmt,Classifier,Summarizer,AttachmentProc compute
    class DeadlineExtractor,DeadlineReminder,FollowUpDetector,FollowUpReminder,FollowUpSuggestion,ExternalMonitor,NotificationSvc intelligence
    class MLTrainer,MLInference,SageMaker ml
    class UsersTable,EmailsTable,FeedbackTable,ABTestTable,MetricsTable,AttachmentsBucket,MLBucket data
    class FollowUpWorkflow,ExternalWorkflow,EventBridge workflow
    class MSGraph,SecretsManager external
    class CloudWatch,XRay,SNS monitoring
```

## Data Flow Architecture

```mermaid
graph LR
    %% Email Processing Flow
    subgraph "Email Ingestion"
        MSGraph[Microsoft Graph API]
        EmailSync[Email Sync Process]
    end

    subgraph "Core Processing Pipeline"
        EmailProcessor[📧 Email Processor]
        Classifier[🔍 Classifier]
        Summarizer[📝 Summarizer]
        DeadlineExtractor[⏰ Deadline Extractor]
        AttachmentProcessor[📎 Attachment Processor]
    end

    subgraph "Intelligence Pipeline"
        FollowUpDetector[🔄 Follow-up Detector]
        ResponseMonitor[👁️ Response Monitor]
        SuggestionGenerator[💡 Suggestion Generator]
        ReminderService[🔔 Reminder Service]
    end

    subgraph "Data Storage"
        EmailsDB[(📧 Emails Table)]
        UsersDB[(👥 Users Table)]
        AttachmentsS3[📎 Attachments S3]
        MLDataS3[🤖 ML Data S3]
    end

    subgraph "ML Pipeline"
        MLTrainer[🤖 ML Trainer]
        MLInference[🧠 ML Inference]
        SageMaker[Amazon SageMaker]
    end

    %% Flow connections
    MSGraph --> EmailSync
    EmailSync --> EmailProcessor
    EmailProcessor --> Classifier
    EmailProcessor --> Summarizer
    EmailProcessor --> DeadlineExtractor
    EmailProcessor --> AttachmentProcessor

    %% Data storage connections
    EmailProcessor --> EmailsDB
    EmailProcessor --> UsersDB
    AttachmentProcessor --> AttachmentsS3

    %% Intelligence flow
    EmailsDB --> FollowUpDetector
    EmailsDB --> ResponseMonitor
    FollowUpDetector --> SuggestionGenerator
    ResponseMonitor --> ReminderService

    %% ML flow
    EmailsDB --> MLTrainer
    MLTrainer --> SageMaker
    SageMaker --> MLDataS3
    MLInference --> SageMaker
    Classifier --> MLInference

    %% Styling
    classDef ingestion fill:#e3f2fd
    classDef processing fill:#e8f5e8
    classDef intelligence fill:#fff3e0
    classDef storage fill:#f1f8e9
    classDef ml fill:#fce4ec

    class MSGraph,EmailSync ingestion
    class EmailProcessor,Classifier,Summarizer,DeadlineExtractor,AttachmentProcessor processing
    class FollowUpDetector,ResponseMonitor,SuggestionGenerator,ReminderService intelligence
    class EmailsDB,UsersDB,AttachmentsS3,MLDataS3 storage
    class MLTrainer,MLInference,SageMaker ml
```

## Security Architecture

```mermaid
graph TB
    %% User Layer
    subgraph "User Access"
        User[👤 User]
        Browser[Web Browser]
    end

    %% Security Layer
    subgraph "Authentication & Authorization"
        CloudFront[CloudFront + WAF]
        CognitoUserPool[Cognito User Pool]
        CognitoIdentityPool[Cognito Identity Pool]
        IAMRoles[IAM Roles & Policies]
    end

    %% API Security
    subgraph "API Security"
        APIGateway[API Gateway]
        Authorizer[Cognito Authorizer]
        Throttling[Rate Limiting & Throttling]
    end

    %% Application Security
    subgraph "Application Security"
        LambdaFunctions[Lambda Functions]
        VPCEndpoints[VPC Endpoints]
        SecurityGroups[Security Groups]
    end

    %% Data Security
    subgraph "Data Protection"
        SecretsManager[Secrets Manager]
        KMS[AWS KMS]
        DynamoDBEncryption[DynamoDB Encryption]
        S3Encryption[S3 Encryption]
    end

    %% External Security
    subgraph "External Integration Security"
        MSGraphOAuth[Microsoft Graph OAuth]
        TLS[TLS/SSL Encryption]
    end

    %% Monitoring Security
    subgraph "Security Monitoring"
        CloudTrail[CloudTrail]
        GuardDuty[GuardDuty]
        SecurityHub[Security Hub]
        CloudWatchLogs[CloudWatch Logs]
    end

    %% Flow connections
    User --> Browser
    Browser --> CloudFront
    CloudFront --> APIGateway
    APIGateway --> Authorizer
    Authorizer --> CognitoUserPool
    CognitoUserPool --> CognitoIdentityPool
    CognitoIdentityPool --> IAMRoles

    APIGateway --> Throttling
    APIGateway --> LambdaFunctions
    LambdaFunctions --> VPCEndpoints
    LambdaFunctions --> SecurityGroups

    LambdaFunctions --> SecretsManager
    SecretsManager --> KMS
    LambdaFunctions --> DynamoDBEncryption
    LambdaFunctions --> S3Encryption

    LambdaFunctions --> MSGraphOAuth
    MSGraphOAuth --> TLS

    %% Monitoring connections
    LambdaFunctions --> CloudTrail
    APIGateway --> CloudWatchLogs
    CloudTrail --> SecurityHub
    GuardDuty --> SecurityHub

    %% Styling
    classDef user fill:#e3f2fd
    classDef auth fill:#f3e5f5
    classDef api fill:#e8f5e8
    classDef app fill:#fff3e0
    classDef data fill:#fce4ec
    classDef external fill:#f1f8e9
    classDef monitoring fill:#e0f2f1

    class User,Browser user
    class CloudFront,CognitoUserPool,CognitoIdentityPool,IAMRoles auth
    class APIGateway,Authorizer,Throttling api
    class LambdaFunctions,VPCEndpoints,SecurityGroups app
    class SecretsManager,KMS,DynamoDBEncryption,S3Encryption data
    class MSGraphOAuth,TLS external
    class CloudTrail,GuardDuty,SecurityHub,CloudWatchLogs monitoring
```

## CI/CD Pipeline Architecture

```mermaid
graph LR
    %% Source
    subgraph "Source Control"
        Developer[👨‍💻 Developer]
        CodeCommit[CodeCommit Repository]
        GitHub[GitHub Repository]
    end

    %% Build Pipeline
    subgraph "Build Stage"
        CodePipeline[CodePipeline]
        LambdaBuild[Lambda Build Project]
        FrontendBuild[Frontend Build Project]
        TestRunner[Test Runner]
    end

    %% Artifacts
    subgraph "Artifacts"
        S3Artifacts[S3 Artifacts Bucket]
        LambdaPackage[Lambda Deployment Package]
        FrontendAssets[Frontend Build Assets]
        CDKTemplates[CDK CloudFormation Templates]
    end

    %% Deployment
    subgraph "Deployment Stage"
        CloudFormation[CloudFormation]
        S3Deploy[S3 Deployment]
        LambdaDeploy[Lambda Deployment]
        CloudFrontInvalidation[CloudFront Invalidation]
    end

    %% Validation
    subgraph "Validation Stage"
        SmokeTests[Smoke Tests]
        IntegrationTests[Integration Tests]
        HealthChecks[Health Checks]
    end

    %% Monitoring
    subgraph "Post-Deployment"
        CloudWatch[CloudWatch Monitoring]
        Rollback[Automated Rollback]
        Notifications[SNS Notifications]
    end

    %% Flow
    Developer --> CodeCommit
    Developer --> GitHub
    CodeCommit --> CodePipeline
    GitHub --> CodePipeline

    CodePipeline --> LambdaBuild
    CodePipeline --> FrontendBuild
    LambdaBuild --> TestRunner
    FrontendBuild --> TestRunner

    LambdaBuild --> S3Artifacts
    FrontendBuild --> S3Artifacts
    S3Artifacts --> LambdaPackage
    S3Artifacts --> FrontendAssets
    S3Artifacts --> CDKTemplates

    CDKTemplates --> CloudFormation
    FrontendAssets --> S3Deploy
    LambdaPackage --> LambdaDeploy
    S3Deploy --> CloudFrontInvalidation

    CloudFormation --> SmokeTests
    LambdaDeploy --> IntegrationTests
    CloudFrontInvalidation --> HealthChecks

    SmokeTests --> CloudWatch
    IntegrationTests --> Rollback
    HealthChecks --> Notifications

    %% Styling
    classDef source fill:#e3f2fd
    classDef build fill:#e8f5e8
    classDef artifacts fill:#fff3e0
    classDef deploy fill:#fce4ec
    classDef validation fill:#f1f8e9
    classDef monitoring fill:#e0f2f1

    class Developer,CodeCommit,GitHub source
    class CodePipeline,LambdaBuild,FrontendBuild,TestRunner build
    class S3Artifacts,LambdaPackage,FrontendAssets,CDKTemplates artifacts
    class CloudFormation,S3Deploy,LambdaDeploy,CloudFrontInvalidation deploy
    class SmokeTests,IntegrationTests,HealthChecks validation
    class CloudWatch,Rollback,Notifications monitoring
```

## Monitoring & Observability Architecture

```mermaid
graph TB
    %% Application Layer
    subgraph "Application Components"
        ReactApp[React Application]
        APIGateway[API Gateway]
        LambdaFunctions[Lambda Functions]
        DynamoDB[DynamoDB Tables]
        S3Buckets[S3 Buckets]
        StepFunctions[Step Functions]
    end

    %% Monitoring Services
    subgraph "AWS Monitoring Services"
        CloudWatch[CloudWatch Metrics]
        CloudWatchLogs[CloudWatch Logs]
        XRay[X-Ray Tracing]
        CloudTrail[CloudTrail]
    end

    %% Custom Monitoring
    subgraph "Custom Monitoring"
        BusinessMetrics[Business Metrics]
        CustomDashboards[Custom Dashboards]
        LogAggregation[Log Aggregation Service]
    end

    %% Alerting
    subgraph "Alerting & Notifications"
        CloudWatchAlarms[CloudWatch Alarms]
        SNSTopic[SNS Topic]
        EmailAlerts[Email Alerts]
        SlackIntegration[Slack Integration]
    end

    %% Analytics
    subgraph "Analytics & Insights"
        PerformanceInsights[Performance Insights]
        CostExplorer[Cost Explorer]
        TrustedAdvisor[Trusted Advisor]
    end

    %% Data Flow
    ReactApp --> CloudWatch
    APIGateway --> CloudWatch
    APIGateway --> CloudWatchLogs
    LambdaFunctions --> CloudWatch
    LambdaFunctions --> CloudWatchLogs
    LambdaFunctions --> XRay
    DynamoDB --> CloudWatch
    S3Buckets --> CloudTrail
    StepFunctions --> CloudWatch

    %% Custom monitoring flow
    LambdaFunctions --> BusinessMetrics
    BusinessMetrics --> CustomDashboards
    CloudWatchLogs --> LogAggregation

    %% Alerting flow
    CloudWatch --> CloudWatchAlarms
    CloudWatchAlarms --> SNSTopic
    SNSTopic --> EmailAlerts
    SNSTopic --> SlackIntegration

    %% Analytics flow
    CloudWatch --> PerformanceInsights
    CloudTrail --> CostExplorer
    CloudWatch --> TrustedAdvisor

    %% Styling
    classDef app fill:#e3f2fd
    classDef monitoring fill:#e8f5e8
    classDef custom fill:#fff3e0
    classDef alerting fill:#fce4ec
    classDef analytics fill:#f1f8e9

    class ReactApp,APIGateway,LambdaFunctions,DynamoDB,S3Buckets,StepFunctions app
    class CloudWatch,CloudWatchLogs,XRay,CloudTrail monitoring
    class BusinessMetrics,CustomDashboards,LogAggregation custom
    class CloudWatchAlarms,SNSTopic,EmailAlerts,SlackIntegration alerting
    class PerformanceInsights,CostExplorer,TrustedAdvisor analytics
```

## Network Architecture

```mermaid
graph TB
    %% Internet
    Internet[🌐 Internet]

    %% Edge Layer
    subgraph "Edge Layer"
        CloudFront[CloudFront Distribution]
        WAF[AWS WAF]
        Route53[Route 53 DNS]
    end

    %% Public Subnet
    subgraph "Public Subnet"
        NATGateway[NAT Gateway]
        InternetGateway[Internet Gateway]
    end

    %% Private Subnet
    subgraph "Private Subnet"
        LambdaFunctions[Lambda Functions]
        VPCEndpoints[VPC Endpoints]
    end

    %% AWS Services
    subgraph "AWS Managed Services"
        APIGateway[API Gateway]
        DynamoDB[DynamoDB]
        S3[S3 Buckets]
        SecretsManager[Secrets Manager]
        SageMaker[SageMaker]
    end

    %% External Services
    subgraph "External Services"
        MSGraph[Microsoft Graph API]
        ThirdPartyAPIs[Third-party APIs]
    end

    %% Network Flow
    Internet --> Route53
    Route53 --> CloudFront
    CloudFront --> WAF
    WAF --> InternetGateway
    InternetGateway --> APIGateway

    APIGateway --> LambdaFunctions
    LambdaFunctions --> VPCEndpoints
    LambdaFunctions --> NATGateway
    NATGateway --> InternetGateway

    VPCEndpoints --> DynamoDB
    VPCEndpoints --> S3
    VPCEndpoints --> SecretsManager
    VPCEndpoints --> SageMaker

    NATGateway --> MSGraph
    NATGateway --> ThirdPartyAPIs

    %% Styling
    classDef edge fill:#e3f2fd
    classDef public fill:#e8f5e8
    classDef private fill:#fff3e0
    classDef aws fill:#fce4ec
    classDef external fill:#f1f8e9

    class CloudFront,WAF,Route53 edge
    class NATGateway,InternetGateway public
    class LambdaFunctions,VPCEndpoints private
    class APIGateway,DynamoDB,S3,SecretsManager,SageMaker aws
    class MSGraph,ThirdPartyAPIs external
```

## Cost Optimization Architecture

```mermaid
graph TB
    %% Cost Centers
    subgraph "Compute Costs"
        Lambda[Lambda Functions<br/>Pay-per-execution]
        APIGateway[API Gateway<br/>Pay-per-request]
        StepFunctions[Step Functions<br/>Pay-per-transition]
    end

    subgraph "Storage Costs"
        DynamoDB[DynamoDB<br/>On-demand billing]
        S3Standard[S3 Standard<br/>Frequent access]
        S3IA[S3 Infrequent Access<br/>Archive data]
        S3Glacier[S3 Glacier<br/>Long-term backup]
    end

    subgraph "Network Costs"
        CloudFront[CloudFront<br/>Edge caching]
        DataTransfer[Data Transfer<br/>Optimized routing]
        VPCEndpoints[VPC Endpoints<br/>Avoid NAT costs]
    end

    subgraph "ML Costs"
        SageMaker[SageMaker<br/>Training & inference]
        Comprehend[Comprehend<br/>NLP processing]
        Bedrock[Bedrock<br/>AI/ML services]
    end

    %% Cost Optimization Strategies
    subgraph "Cost Optimization"
        AutoScaling[Auto Scaling<br/>Match demand]
        Reserved[Reserved Capacity<br/>Predictable workloads]
        Lifecycle[Lifecycle Policies<br/>Automated archiving]
        Monitoring[Cost Monitoring<br/>Budget alerts]
    end

    %% Optimization Flow
    Lambda --> AutoScaling
    DynamoDB --> Reserved
    S3Standard --> Lifecycle
    S3Standard --> S3IA
    S3IA --> S3Glacier
    
    CloudFront --> Monitoring
    SageMaker --> AutoScaling
    APIGateway --> Monitoring

    %% Styling
    classDef compute fill:#e3f2fd
    classDef storage fill:#e8f5e8
    classDef network fill:#fff3e0
    classDef ml fill:#fce4ec
    classDef optimization fill:#f1f8e9

    class Lambda,APIGateway,StepFunctions compute
    class DynamoDB,S3Standard,S3IA,S3Glacier storage
    class CloudFront,DataTransfer,VPCEndpoints network
    class SageMaker,Comprehend,Bedrock ml
    class AutoScaling,Reserved,Lifecycle,Monitoring optimization
```

## Disaster Recovery Architecture

```mermaid
graph TB
    %% Primary Region
    subgraph "Primary Region (us-east-1)"
        PrimaryApp[Application Stack]
        PrimaryData[DynamoDB Tables]
        PrimaryS3[S3 Buckets]
        PrimaryLambda[Lambda Functions]
    end

    %% Secondary Region
    subgraph "Secondary Region (us-west-2)"
        SecondaryApp[Standby Stack]
        SecondaryData[DynamoDB Global Tables]
        SecondaryS3[S3 Cross-Region Replication]
        SecondaryLambda[Lambda Functions]
    end

    %% Global Services
    subgraph "Global Services"
        Route53[Route 53 Health Checks]
        CloudFront[CloudFront Distribution]
        IAM[IAM Roles & Policies]
    end

    %% Backup & Recovery
    subgraph "Backup & Recovery"
        DynamoDBBackup[DynamoDB Point-in-Time Recovery]
        S3Versioning[S3 Versioning]
        CodeCommit[Source Code Repository]
        CloudFormation[Infrastructure as Code]
    end

    %% Monitoring & Alerting
    subgraph "Monitoring"
        HealthChecks[Health Checks]
        Alarms[CloudWatch Alarms]
        SNSAlerts[SNS Notifications]
        RunBooks[Automated Runbooks]
    end

    %% Replication Flow
    PrimaryData --> SecondaryData
    PrimaryS3 --> SecondaryS3
    PrimaryApp --> SecondaryApp

    %% Global routing
    Route53 --> CloudFront
    CloudFront --> PrimaryApp
    Route53 --> SecondaryApp

    %% Backup flow
    PrimaryData --> DynamoDBBackup
    PrimaryS3 --> S3Versioning
    PrimaryApp --> CloudFormation

    %% Monitoring flow
    PrimaryApp --> HealthChecks
    HealthChecks --> Route53
    HealthChecks --> Alarms
    Alarms --> SNSAlerts
    SNSAlerts --> RunBooks

    %% Styling
    classDef primary fill:#e3f2fd
    classDef secondary fill:#e8f5e8
    classDef global fill:#fff3e0
    classDef backup fill:#fce4ec
    classDef monitoring fill:#f1f8e9

    class PrimaryApp,PrimaryData,PrimaryS3,PrimaryLambda primary
    class SecondaryApp,SecondaryData,SecondaryS3,SecondaryLambda secondary
    class Route53,CloudFront,IAM global
    class DynamoDBBackup,S3Versioning,CodeCommit,CloudFormation backup
    class HealthChecks,Alarms,SNSAlerts,RunBooks monitoring
```

---

## Architecture Summary

This comprehensive set of diagrams illustrates the complete AWS architecture for the Outlook Assistant application, covering:

1. **High-Level System Architecture**: Overall system components and their relationships
2. **Data Flow Architecture**: How data moves through the system
3. **Security Architecture**: Security controls and data protection measures
4. **CI/CD Pipeline**: Automated deployment and testing processes
5. **Monitoring & Observability**: Comprehensive monitoring and alerting setup
6. **Network Architecture**: Network topology and connectivity
7. **Cost Optimization**: Cost management strategies and optimization techniques
8. **Disaster Recovery**: Business continuity and disaster recovery planning

Each diagram provides a different perspective on the system, helping stakeholders understand the architecture from various viewpoints including technical implementation, security, operations, and business continuity.