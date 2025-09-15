# Outlook Assistant - Monitoring and Logging Guide

This guide provides comprehensive information about the monitoring and logging implementation for the Outlook Assistant application.

## Overview

The Outlook Assistant monitoring system provides comprehensive observability across all application components using AWS CloudWatch, X-Ray, and custom metrics. The system includes:

- **Real-time Dashboards**: Operational, business, and security metrics
- **Distributed Tracing**: X-Ray integration for request flow analysis
- **Automated Alerting**: CloudWatch alarms with SNS notifications
- **Log Aggregation**: Centralized logging with structured log analysis
- **Performance Monitoring**: Response time and resource utilization tracking

## Architecture

```
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│   Application   │───▶│   CloudWatch    │───▶│   Dashboards    │
│   Components    │    │     Logs        │    │                 │
└─────────────────┘    └─────────────────┘    └─────────────────┘
         │                       │                       │
         ▼                       ▼                       ▼
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│     X-Ray       │    │   CloudWatch    │    │      SNS        │
│    Tracing      │    │    Metrics      │    │    Alerts       │
└─────────────────┘    └─────────────────┘    └─────────────────┘
```

## Components

### 1. CloudWatch Dashboards

#### Operational Dashboard
- **URL**: `https://console.aws.amazon.com/cloudwatch/home#dashboards:name=outlook-assistant-operations`
- **Purpose**: Real-time system health and performance monitoring
- **Widgets**:
  - API Gateway request rates and error rates
  - Lambda function invocations, errors, and duration
  - DynamoDB read/write capacity and throttles
  - CloudFront request rates and cache performance

#### Business Metrics Dashboard
- **URL**: `https://console.aws.amazon.com/cloudwatch/home#dashboards:name=outlook-assistant-business-metrics`
- **Purpose**: Key business and user engagement metrics
- **Widgets**:
  - Email processing volume and success rates
  - Classification accuracy metrics
  - User engagement and feature usage
  - Performance metrics (response times, throughput)

#### Security Dashboard
- **URL**: `https://console.aws.amazon.com/cloudwatch/home#dashboards:name=outlook-assistant-security`
- **Purpose**: Security events and compliance monitoring
- **Widgets**:
  - Authentication events (success/failure rates)
  - API security metrics (unauthorized access attempts)
  - Rate limiting events
  - Suspicious data access patterns

### 2. X-Ray Distributed Tracing

#### Configuration
- **Service Map**: `https://console.aws.amazon.com/xray/home#/service-map`
- **Sampling Rate**: 10% for normal operations, 100% for errors
- **Custom Annotations**: userId, emailId, functionType

#### Features
- End-to-end request tracing across all services
- Performance bottleneck identification
- Error root cause analysis
- Service dependency mapping

### 3. CloudWatch Alarms

#### Lambda Function Alarms
- **Error Rate**: Triggers when error count ≥ 5 in 5 minutes
- **Duration**: Triggers when execution time > 30 seconds
- **Throttles**: Triggers on any throttling events

#### API Gateway Alarms
- **4XX Errors**: Triggers when 4XX error count > 10 in 5 minutes
- **5XX Errors**: Triggers when 5XX error count > 5 in 5 minutes

#### DynamoDB Alarms
- **Throttles**: Triggers on any throttling events
- **System Errors**: Triggers on DynamoDB system errors

#### CloudFront Alarms
- **4XX Error Rate**: Triggers when error rate > 5%
- **5XX Error Rate**: Triggers when error rate > 1%

### 4. Custom Metrics

#### Business Metrics
- `OutlookAssistant/Business/EmailsProcessed`: Number of emails processed
- `OutlookAssistant/Business/ActionableEmails`: Actionable email count
- `OutlookAssistant/Business/NonActionableEmails`: Non-actionable email count
- `OutlookAssistant/Features/SummarizationRequests`: Summarization requests
- `OutlookAssistant/Features/DeadlineExtractions`: Deadline extractions
- `OutlookAssistant/Features/FollowUpReminders`: Follow-up reminders sent

#### Performance Metrics
- `OutlookAssistant/Performance/EmailProcessingLatency`: Email processing time
- `OutlookAssistant/Performance/SummarizationLatency`: Summarization time
- `OutlookAssistant/Resources/MemoryUtilization`: Memory usage
- `OutlookAssistant/Resources/CPUUtilization`: CPU usage

#### Security Metrics
- `OutlookAssistant/Security/SuccessfulLogins`: Successful authentication events
- `OutlookAssistant/Security/FailedLogins`: Failed authentication attempts
- `OutlookAssistant/Security/TokenRefreshes`: Token refresh events
- `OutlookAssistant/Security/RateLimitExceeded`: Rate limiting events

#### ML/AI Metrics
- `OutlookAssistant/ML/ClassificationAccuracy`: Classification accuracy scores
- `OutlookAssistant/ML/ModelInferenceLatency`: ML model response time
- `OutlookAssistant/ML/ModelConfidenceScores`: Confidence score distribution

## Log Structure

### Structured Logging Format

All application logs follow a structured JSON format:

```json
{
  "timestamp": "2024-01-15T10:30:00.000Z",
  "level": "INFO",
  "message": "EMAIL_PROCESSED",
  "requestId": "abc123-def456-ghi789",
  "userId": "user123",
  "emailId": "email456",
  "functionName": "outlook-assistant-email-processor",
  "traceId": "1-5e1b4151-1234567890abcdef",
  "metadata": {
    "processingTimeMs": 1250,
    "classification": "actionable",
    "confidence": 0.85
  }
}
```

### Log Levels

- **DEBUG**: Detailed diagnostic information
- **INFO**: General application flow and business events
- **WARN**: Warning conditions and recoverable errors
- **ERROR**: Error conditions that require attention

### Log Retention

- **Lambda Functions**: 30 days
- **API Gateway**: 30 days
- **Application Logs**: 30 days
- **Security Logs**: 90 days (configurable)

## Monitoring Utilities

### MonitoringUtils Class

The `MonitoringUtils` class provides standardized logging and metrics collection:

```typescript
import { MonitoringUtils } from '../utils/monitoring-utils';

// Initialize monitoring for Lambda function
MonitoringUtils.initializeLambdaMonitoring('email-processor');

// Log business events
MonitoringUtils.logEmailProcessing('PROCESSED', emailId, context);

// Log performance metrics
const timer = MonitoringUtils.createTimer('email-classification', context);
// ... perform operation
timer.end({ success: true, confidence: 0.85 });

// Log security events
MonitoringUtils.logSecurityEvent('AuthenticationFailure', 'MEDIUM', context);

// Send custom metrics to CloudWatch
await MonitoringUtils.putMetric({
  metricName: 'CustomBusinessMetric',
  namespace: 'OutlookAssistant/Business',
  value: 1,
  dimensions: { UserId: 'user123' }
});
```

### Performance Monitoring Wrapper

Wrap functions with automatic performance monitoring:

```typescript
const monitoredFunction = MonitoringUtils.withPerformanceMonitoring(
  originalFunction,
  'email-classification',
  context
);
```

## Alert Configuration

### SNS Topic
- **Topic Name**: `outlook-assistant-alerts`
- **Subscribers**: Admin email addresses
- **Message Format**: JSON with alarm details

### Alert Severity Levels
- **CRITICAL**: System down, data loss, security breach
- **HIGH**: Service degradation, high error rates
- **MEDIUM**: Performance issues, capacity warnings
- **LOW**: Informational alerts, maintenance notifications

### Alert Routing
```
Critical Alerts → Immediate notification (SMS + Email)
High Alerts → Email notification within 5 minutes
Medium Alerts → Email notification within 15 minutes
Low Alerts → Daily digest email
```

## Troubleshooting

### Common Issues

#### High Lambda Duration
1. Check CloudWatch Logs for the specific function
2. Review X-Ray traces for bottlenecks
3. Analyze memory usage patterns
4. Check external API response times

#### API Gateway Errors
1. Review API Gateway execution logs
2. Check Lambda function errors
3. Verify authentication configuration
4. Review request validation failures

#### DynamoDB Throttling
1. Check read/write capacity utilization
2. Review access patterns for hot partitions
3. Consider enabling auto-scaling
4. Optimize query patterns

### Log Analysis Queries

#### Find Recent Errors
```
fields @timestamp, @message, level, functionName
| filter level = "ERROR"
| sort @timestamp desc
| limit 100
```

#### Performance Analysis
```
fields @timestamp, @message, durationMs
| filter @message like /PERFORMANCE_METRIC/
| stats avg(durationMs), max(durationMs), min(durationMs) by bin(5m)
```

#### Security Event Analysis
```
fields @timestamp, @message, eventType, severity
| filter @message like /SECURITY_EVENT/
| stats count() by eventType, severity
| sort count desc
```

## Best Practices

### Logging
1. Use structured logging with consistent field names
2. Include correlation IDs for request tracing
3. Log business events for analytics
4. Avoid logging sensitive information (PII, credentials)
5. Use appropriate log levels

### Metrics
1. Create custom metrics for business KPIs
2. Use dimensions for filtering and grouping
3. Set up alarms for critical metrics
4. Monitor both technical and business metrics
5. Track error rates and performance trends

### Alerting
1. Set meaningful thresholds based on historical data
2. Avoid alert fatigue with proper severity levels
3. Include actionable information in alert messages
4. Test alert delivery regularly
5. Document escalation procedures

### Performance
1. Monitor end-to-end request latency
2. Track resource utilization trends
3. Set up capacity planning alerts
4. Monitor external dependency performance
5. Use distributed tracing for complex workflows

## Maintenance

### Regular Tasks
- Review and update alarm thresholds monthly
- Analyze log retention policies quarterly
- Update dashboard widgets based on new features
- Review and optimize custom metrics
- Test alert delivery mechanisms

### Capacity Planning
- Monitor resource utilization trends
- Plan for traffic growth patterns
- Review and adjust auto-scaling policies
- Optimize costs based on usage patterns

### Security
- Review access logs for anomalies
- Monitor authentication patterns
- Update security alert thresholds
- Audit monitoring access permissions

## Integration with CI/CD

The monitoring infrastructure is deployed as part of the main CDK stack:

```typescript
// In your CDK stack
const monitoring = new MonitoringIntegration(this, 'Monitoring', {
  lambdaFunctions: allLambdaFunctions,
  api: this.api,
  dynamoTables: allDynamoTables,
  distribution: this.distribution,
  alertEmail: 'admin@example.com',
  enableXRayTracing: true,
  enableDetailedMonitoring: true,
});
```

### Environment-Specific Configuration
- **Development**: Reduced alerting, shorter retention
- **Staging**: Full monitoring, test alert delivery
- **Production**: Full monitoring, all alerts enabled

## Cost Optimization

### CloudWatch Costs
- Use log retention policies to control storage costs
- Optimize custom metrics to avoid unnecessary charges
- Use metric filters instead of custom metrics where possible
- Monitor CloudWatch usage and costs regularly

### X-Ray Costs
- Adjust sampling rates based on traffic volume
- Use conditional sampling for error traces
- Monitor X-Ray usage and optimize as needed

## Support and Escalation

### Monitoring Team Contacts
- **Primary**: monitoring-team@company.com
- **Escalation**: engineering-leads@company.com
- **Emergency**: on-call-engineer@company.com

### Documentation Updates
This guide should be updated whenever:
- New monitoring components are added
- Alert thresholds are changed
- New dashboards are created
- Troubleshooting procedures are updated