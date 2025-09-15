import { 
  Dashboard, 
  GraphWidget, 
  Metric, 
  TextWidget, 
  SingleValueWidget,
  LogQueryWidget,
  Row
} from 'aws-cdk-lib/aws-cloudwatch';
import { Function } from 'aws-cdk-lib/aws-lambda';
import { RestApi } from 'aws-cdk-lib/aws-apigateway';
import { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Distribution } from 'aws-cdk-lib/aws-cloudfront';
import { Duration } from 'aws-cdk-lib';
import { Construct } from 'constructs';

export interface DashboardConfig {
  lambdaFunctions: Function[];
  api: RestApi;
  dynamoTables: Table[];
  distribution: Distribution;
}

export class CloudWatchDashboards {
  private scope: Construct;

  constructor(scope: Construct) {
    this.scope = scope;
  }

  /**
   * Create the main operational dashboard
   */
  createOperationalDashboard(config: DashboardConfig): Dashboard {
    const dashboard = new Dashboard(this.scope, 'OperationalDashboard', {
      dashboardName: 'outlook-assistant-operations',
    });

    // Add title and overview
    dashboard.addWidgets(
      new TextWidget({
        markdown: '# Outlook Assistant - Operational Dashboard\n\nReal-time monitoring of system health and performance.',
        width: 24,
        height: 2,
      })
    );

    // System overview row
    this.addSystemOverviewRow(dashboard, config);

    // API Gateway metrics row
    this.addApiGatewayRow(dashboard, config);

    // Lambda functions metrics rows
    this.addLambdaFunctionsRows(dashboard, config);

    // DynamoDB metrics row
    this.addDynamoDBRow(dashboard, config);

    // CloudFront metrics row
    this.addCloudFrontRow(dashboard, config);

    // Error analysis row
    this.addErrorAnalysisRow(dashboard, config);

    return dashboard;
  }

  /**
   * Create the business metrics dashboard
   */
  createBusinessDashboard(config: DashboardConfig): Dashboard {
    const dashboard = new Dashboard(this.scope, 'BusinessDashboard', {
      dashboardName: 'outlook-assistant-business-metrics',
    });

    dashboard.addWidgets(
      new TextWidget({
        markdown: '# Outlook Assistant - Business Metrics\n\nKey business and user engagement metrics.',
        width: 24,
        height: 2,
      })
    );

    // Email processing metrics
    this.addEmailProcessingMetrics(dashboard);

    // Classification accuracy metrics
    this.addClassificationMetrics(dashboard);

    // User engagement metrics
    this.addUserEngagementMetrics(dashboard);

    // Performance metrics
    this.addPerformanceMetrics(dashboard, config);

    return dashboard;
  }

  /**
   * Create the security and compliance dashboard
   */
  createSecurityDashboard(config: DashboardConfig): Dashboard {
    const dashboard = new Dashboard(this.scope, 'SecurityDashboard', {
      dashboardName: 'outlook-assistant-security',
    });

    dashboard.addWidgets(
      new TextWidget({
        markdown: '# Outlook Assistant - Security & Compliance\n\nSecurity events, access patterns, and compliance metrics.',
        width: 24,
        height: 2,
      })
    );

    // Authentication metrics
    this.addAuthenticationMetrics(dashboard);

    // API security metrics
    this.addApiSecurityMetrics(dashboard, config);

    // Data access patterns
    this.addDataAccessMetrics(dashboard, config);

    return dashboard;
  }

  private addSystemOverviewRow(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## System Overview',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new SingleValueWidget({
        title: 'Total API Requests (24h)',
        metrics: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Count',
            dimensionsMap: {
              ApiName: config.api.restApiName,
            },
            period: Duration.hours(24),
            statistic: 'Sum',
          }),
        ],
        width: 6,
        height: 6,
      }),
      new SingleValueWidget({
        title: 'Average Response Time',
        metrics: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Latency',
            dimensionsMap: {
              ApiName: config.api.restApiName,
            },
            period: Duration.minutes(5),
            statistic: 'Average',
          }),
        ],
        width: 6,
        height: 6,
      }),
      new SingleValueWidget({
        title: 'Error Rate (%)',
        metrics: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: '4XXError',
            dimensionsMap: {
              ApiName: config.api.restApiName,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 6,
        height: 6,
      }),
      new SingleValueWidget({
        title: 'Active Lambda Functions',
        metrics: [
          new Metric({
            namespace: 'OutlookAssistant/System',
            metricName: 'ActiveFunctions',
            period: Duration.minutes(5),
          }),
        ],
        width: 6,
        height: 6,
      })
    );
  }

  private addApiGatewayRow(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## API Gateway Metrics',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'API Requests per Minute',
        left: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Count',
            dimensionsMap: {
              ApiName: config.api.restApiName,
            },
            period: Duration.minutes(1),
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'API Response Times',
        left: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Latency',
            dimensionsMap: {
              ApiName: config.api.restApiName,
            },
            period: Duration.minutes(5),
            statistic: 'Average',
            label: 'Average',
          }),
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Latency',
            dimensionsMap: {
              ApiName: config.api.restApiName,
            },
            period: Duration.minutes(5),
            statistic: 'p95',
            label: 'P95',
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addLambdaFunctionsRows(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Lambda Functions',
        width: 24,
        height: 1,
      })
    );

    // Group functions by type for better organization
    const processingFunctions = config.lambdaFunctions.filter(f => 
      f.functionName.includes('processor') || f.functionName.includes('classifier') || f.functionName.includes('summarizer')
    );
    
    const trackingFunctions = config.lambdaFunctions.filter(f => 
      f.functionName.includes('deadline') || f.functionName.includes('follow-up') || f.functionName.includes('reminder')
    );

    const notificationFunctions = config.lambdaFunctions.filter(f => 
      f.functionName.includes('notification') || f.functionName.includes('alert')
    );

    // Processing functions metrics
    if (processingFunctions.length > 0) {
      dashboard.addWidgets(
        new TextWidget({
          markdown: '### Email Processing Functions',
          width: 24,
          height: 1,
        })
      );

      this.addLambdaFunctionMetrics(dashboard, processingFunctions);
    }

    // Tracking functions metrics
    if (trackingFunctions.length > 0) {
      dashboard.addWidgets(
        new TextWidget({
          markdown: '### Tracking & Reminder Functions',
          width: 24,
          height: 1,
        })
      );

      this.addLambdaFunctionMetrics(dashboard, trackingFunctions);
    }

    // Notification functions metrics
    if (notificationFunctions.length > 0) {
      dashboard.addWidgets(
        new TextWidget({
          markdown: '### Notification Functions',
          width: 24,
          height: 1,
        })
      );

      this.addLambdaFunctionMetrics(dashboard, notificationFunctions);
    }
  }

  private addLambdaFunctionMetrics(dashboard: Dashboard, functions: Function[]): void {
    functions.forEach(func => {
      dashboard.addWidgets(
        new GraphWidget({
          title: `${func.functionName} - Invocations & Errors`,
          left: [func.metricInvocations({ period: Duration.minutes(5) })],
          right: [func.metricErrors({ period: Duration.minutes(5) })],
          width: 12,
          height: 6,
        }),
        new GraphWidget({
          title: `${func.functionName} - Duration & Memory`,
          left: [func.metricDuration({ period: Duration.minutes(5) })],
          right: [
            new Metric({
              namespace: 'OutlookAssistant/Lambda',
              metricName: `${func.functionName}-MemoryUsed`,
              period: Duration.minutes(5),
            }),
          ],
          width: 12,
          height: 6,
        })
      );
    });
  }

  private addDynamoDBRow(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## DynamoDB Tables',
        width: 24,
        height: 1,
      })
    );

    config.dynamoTables.forEach(table => {
      dashboard.addWidgets(
        new GraphWidget({
          title: `${table.tableName} - Read/Write Operations`,
          left: [
            new Metric({
              namespace: 'AWS/DynamoDB',
              metricName: 'ConsumedReadCapacityUnits',
              dimensionsMap: {
                TableName: table.tableName,
              },
              period: Duration.minutes(5),
            }),
            new Metric({
              namespace: 'AWS/DynamoDB',
              metricName: 'ConsumedWriteCapacityUnits',
              dimensionsMap: {
                TableName: table.tableName,
              },
              period: Duration.minutes(5),
            }),
          ],
          width: 12,
          height: 6,
        }),
        new GraphWidget({
          title: `${table.tableName} - Throttles & Latency`,
          left: [
            new Metric({
              namespace: 'AWS/DynamoDB',
              metricName: 'ThrottledRequests',
              dimensionsMap: {
                TableName: table.tableName,
              },
              period: Duration.minutes(5),
            }),
          ],
          right: [
            new Metric({
              namespace: 'AWS/DynamoDB',
              metricName: 'SuccessfulRequestLatency',
              dimensionsMap: {
                TableName: table.tableName,
                Operation: 'Query',
              },
              period: Duration.minutes(5),
            }),
          ],
          width: 12,
          height: 6,
        })
      );
    });
  }

  private addCloudFrontRow(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## CloudFront Distribution',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'CloudFront Requests',
        left: [
          new Metric({
            namespace: 'AWS/CloudFront',
            metricName: 'Requests',
            dimensionsMap: {
              DistributionId: config.distribution.distributionId,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'CloudFront Cache Performance',
        left: [
          new Metric({
            namespace: 'AWS/CloudFront',
            metricName: 'CacheHitRate',
            dimensionsMap: {
              DistributionId: config.distribution.distributionId,
            },
            period: Duration.minutes(5),
          }),
        ],
        right: [
          new Metric({
            namespace: 'AWS/CloudFront',
            metricName: 'OriginLatency',
            dimensionsMap: {
              DistributionId: config.distribution.distributionId,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addErrorAnalysisRow(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Error Analysis',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new LogQueryWidget({
        title: 'Recent Errors',
        logGroups: config.lambdaFunctions.map(func => `/aws/lambda/${func.functionName}`),
        queryLines: [
          'fields @timestamp, @message',
          'filter @message like /ERROR/',
          'sort @timestamp desc',
          'limit 100',
        ],
        width: 24,
        height: 8,
      })
    );
  }

  private addEmailProcessingMetrics(dashboard: Dashboard): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Email Processing Metrics',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'Emails Processed per Hour',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Business',
            metricName: 'EmailsProcessed',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'Processing Success Rate',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Business',
            metricName: 'ProcessingSuccessRate',
            period: Duration.minutes(15),
            statistic: 'Average',
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addClassificationMetrics(dashboard: Dashboard): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Classification Metrics',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'Classification Accuracy',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/ML',
            metricName: 'ClassificationAccuracy',
            period: Duration.hours(1),
            statistic: 'Average',
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'Actionable vs Non-Actionable Emails',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Business',
            metricName: 'ActionableEmails',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
          new Metric({
            namespace: 'OutlookAssistant/Business',
            metricName: 'NonActionableEmails',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addUserEngagementMetrics(dashboard: Dashboard): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## User Engagement',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'Active Users',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Users',
            metricName: 'ActiveUsers',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'Feature Usage',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Features',
            metricName: 'SummarizationRequests',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
          new Metric({
            namespace: 'OutlookAssistant/Features',
            metricName: 'DeadlineExtractions',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
          new Metric({
            namespace: 'OutlookAssistant/Features',
            metricName: 'FollowUpReminders',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addPerformanceMetrics(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Performance Metrics',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'End-to-End Processing Time',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Performance',
            metricName: 'EmailProcessingLatency',
            period: Duration.minutes(5),
            statistic: 'Average',
          }),
          new Metric({
            namespace: 'OutlookAssistant/Performance',
            metricName: 'SummarizationLatency',
            period: Duration.minutes(5),
            statistic: 'Average',
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'System Resource Utilization',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Resources',
            metricName: 'MemoryUtilization',
            period: Duration.minutes(5),
            statistic: 'Average',
          }),
          new Metric({
            namespace: 'OutlookAssistant/Resources',
            metricName: 'CPUUtilization',
            period: Duration.minutes(5),
            statistic: 'Average',
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addAuthenticationMetrics(dashboard: Dashboard): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Authentication & Access',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'Authentication Events',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Security',
            metricName: 'SuccessfulLogins',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
          new Metric({
            namespace: 'OutlookAssistant/Security',
            metricName: 'FailedLogins',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'Token Refresh Events',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Security',
            metricName: 'TokenRefreshes',
            period: Duration.hours(1),
            statistic: 'Sum',
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addApiSecurityMetrics(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## API Security',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'Unauthorized Access Attempts',
        left: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: '4XXError',
            dimensionsMap: {
              ApiName: config.api.restApiName,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'Rate Limiting Events',
        left: [
          new Metric({
            namespace: 'OutlookAssistant/Security',
            metricName: 'RateLimitExceeded',
            period: Duration.minutes(5),
            statistic: 'Sum',
          }),
        ],
        width: 12,
        height: 6,
      })
    );
  }

  private addDataAccessMetrics(dashboard: Dashboard, config: DashboardConfig): void {
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Data Access Patterns',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new LogQueryWidget({
        title: 'Suspicious Data Access Patterns',
        logGroups: config.lambdaFunctions.map(func => `/aws/lambda/${func.functionName}`),
        queryLines: [
          'fields @timestamp, @message',
          'filter @message like /SUSPICIOUS_ACCESS/',
          'sort @timestamp desc',
          'limit 50',
        ],
        width: 24,
        height: 6,
      })
    );
  }
}