import { Construct } from 'constructs';
import { Stack, StackProps } from 'aws-cdk-lib';
import { Function } from 'aws-cdk-lib/aws-lambda';
import { RestApi } from 'aws-cdk-lib/aws-apigateway';
import { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Distribution } from 'aws-cdk-lib/aws-cloudfront';
import { MonitoringStack } from './monitoring-stack';
import { MonitoringConfigService, MonitoringConfig } from './monitoring-config';
import { CloudWatchDashboards } from './cloudwatch-dashboards';
import { XRayTracing, XRayConfig } from './xray-tracing';
import { LogAggregationService } from '../services/log-aggregation-service';

export interface MonitoringIntegrationProps extends StackProps {
  lambdaFunctions: Function[];
  api: RestApi;
  dynamoTables: Table[];
  distribution: Distribution;
  alertEmail?: string;
  enableXRayTracing?: boolean;
  enableDetailedMonitoring?: boolean;
}

export class MonitoringIntegration extends Stack {
  public readonly monitoringStack: MonitoringStack;
  public readonly dashboards: {
    operational: any;
    business: any;
    security: any;
  };
  public readonly logAggregationService: LogAggregationService;

  constructor(scope: Construct, id: string, props: MonitoringIntegrationProps) {
    super(scope, id, props);

    // Initialize monitoring configuration
    const monitoringConfig = this.createMonitoringConfig(props);
    const monitoringConfigService = new MonitoringConfigService(this, monitoringConfig);

    // Configure monitoring for all services
    this.configureServiceMonitoring(monitoringConfigService, props);

    // Create monitoring stack with alarms and notifications
    this.monitoringStack = new MonitoringStack(this, 'MonitoringStack', {
      lambdaFunctions: props.lambdaFunctions,
      api: props.api,
      dynamoTables: props.dynamoTables,
      distribution: props.distribution,
      alertEmail: props.alertEmail,
    });

    // Create CloudWatch dashboards
    this.dashboards = this.createDashboards(props);

    // Initialize log aggregation service
    this.logAggregationService = new LogAggregationService();

    // Set up custom monitoring workflows
    this.setupCustomMonitoring(props);
  }

  private createMonitoringConfig(props: MonitoringIntegrationProps): MonitoringConfig {
    return {
      enableXRayTracing: props.enableXRayTracing ?? true,
      logRetentionDays: 30 as any, // RetentionDays.ONE_MONTH
      enableDetailedMonitoring: props.enableDetailedMonitoring ?? true,
      alertEmail: props.alertEmail,
      customMetrics: [
        {
          name: 'EmailsProcessed',
          namespace: 'OutlookAssistant/Business',
          filterPattern: '[timestamp, requestId, level, message="EMAIL_PROCESSED", count, ...]',
          metricValue: '$count',
          defaultValue: 0,
        },
        {
          name: 'ClassificationAccuracy',
          namespace: 'OutlookAssistant/ML',
          filterPattern: '[timestamp, requestId, level, message="CLASSIFICATION_RESULT", accuracy, ...]',
          metricValue: '$accuracy',
          defaultValue: 0,
        },
        {
          name: 'SummarizationLatency',
          namespace: 'OutlookAssistant/Performance',
          filterPattern: '[timestamp, requestId, level, message="SUMMARIZATION_COMPLETE", latency, ...]',
          metricValue: '$latency',
          defaultValue: 0,
        },
        {
          name: 'DeadlineExtractions',
          namespace: 'OutlookAssistant/Features',
          filterPattern: '[timestamp, requestId, level, message="DEADLINE_EXTRACTED", ...]',
          metricValue: '1',
          defaultValue: 0,
        },
        {
          name: 'FollowUpReminders',
          namespace: 'OutlookAssistant/Features',
          filterPattern: '[timestamp, requestId, level, message="FOLLOWUP_REMINDER_SENT", ...]',
          metricValue: '1',
          defaultValue: 0,
        },
        {
          name: 'AuthenticationFailures',
          namespace: 'OutlookAssistant/Security',
          filterPattern: '[timestamp, requestId, level="ERROR", message="AUTH_FAILED", ...]',
          metricValue: '1',
          defaultValue: 0,
        },
        {
          name: 'ApiRateLimitExceeded',
          namespace: 'OutlookAssistant/Security',
          filterPattern: '[timestamp, requestId, level="WARN", message="RATE_LIMIT_EXCEEDED", ...]',
          metricValue: '1',
          defaultValue: 0,
        },
      ],
    };
  }

  private configureServiceMonitoring(
    configService: MonitoringConfigService,
    props: MonitoringIntegrationProps
  ): void {
    // Configure Lambda monitoring
    configService.configureLambdaMonitoring(props.lambdaFunctions);

    // Configure API Gateway monitoring
    configService.configureApiGatewayMonitoring(props.api);

    // Configure DynamoDB monitoring
    configService.configureDynamoDBMonitoring(props.dynamoTables);

    // Configure CloudFront monitoring
    configService.configureCloudFrontMonitoring(props.distribution);

    // Configure X-Ray tracing if enabled
    if (props.enableXRayTracing) {
      const xrayConfig: XRayConfig = {
        samplingRate: 0.1,
        enableServiceMap: true,
        enableInsights: true,
        customAnnotations: ['userId', 'emailId', 'functionType'],
      };

      XRayTracing.enableTracingForFunctions(props.lambdaFunctions, xrayConfig);
      XRayTracing.enableApiGatewayTracing(props.api);
    }
  }

  private createDashboards(props: MonitoringIntegrationProps) {
    const dashboardService = new CloudWatchDashboards(this);

    const dashboardConfig = {
      lambdaFunctions: props.lambdaFunctions,
      api: props.api,
      dynamoTables: props.dynamoTables,
      distribution: props.distribution,
    };

    return {
      operational: dashboardService.createOperationalDashboard(dashboardConfig),
      business: dashboardService.createBusinessDashboard(dashboardConfig),
      security: dashboardService.createSecurityDashboard(dashboardConfig),
    };
  }

  private setupCustomMonitoring(props: MonitoringIntegrationProps): void {
    // Add custom monitoring logic for business metrics
    this.setupBusinessMetricsMonitoring(props);

    // Add performance monitoring
    this.setupPerformanceMonitoring(props);

    // Add security monitoring
    this.setupSecurityMonitoring(props);

    // Add cost monitoring
    this.setupCostMonitoring(props);
  }

  private setupBusinessMetricsMonitoring(props: MonitoringIntegrationProps): void {
    // Create custom metrics for business KPIs
    props.lambdaFunctions.forEach(func => {
      // Add environment variables for business metrics tracking
      func.addEnvironment('ENABLE_BUSINESS_METRICS', 'true');
      func.addEnvironment('METRICS_NAMESPACE', 'OutlookAssistant/Business');
      
      // Add function-specific business metrics
      if (func.functionName.includes('email-processor')) {
        func.addEnvironment('TRACK_EMAIL_VOLUME', 'true');
        func.addEnvironment('TRACK_PROCESSING_TIME', 'true');
      }
      
      if (func.functionName.includes('classifier')) {
        func.addEnvironment('TRACK_CLASSIFICATION_ACCURACY', 'true');
        func.addEnvironment('TRACK_CONFIDENCE_SCORES', 'true');
      }
      
      if (func.functionName.includes('summarizer')) {
        func.addEnvironment('TRACK_SUMMARIZATION_QUALITY', 'true');
        func.addEnvironment('TRACK_CONTENT_LENGTH', 'true');
      }
    });
  }

  private setupPerformanceMonitoring(props: MonitoringIntegrationProps): void {
    // Add performance tracking environment variables
    props.lambdaFunctions.forEach(func => {
      func.addEnvironment('ENABLE_PERFORMANCE_MONITORING', 'true');
      func.addEnvironment('PERFORMANCE_THRESHOLD_MS', '5000');
      func.addEnvironment('MEMORY_THRESHOLD_MB', '512');
    });

    // Add API Gateway performance monitoring
    const cfnApi = props.api.node.defaultChild as any;
    cfnApi.addPropertyOverride('TracingEnabled', true);
  }

  private setupSecurityMonitoring(props: MonitoringIntegrationProps): void {
    // Add security monitoring environment variables
    props.lambdaFunctions.forEach(func => {
      func.addEnvironment('ENABLE_SECURITY_MONITORING', 'true');
      func.addEnvironment('LOG_SECURITY_EVENTS', 'true');
      func.addEnvironment('DETECT_ANOMALIES', 'true');
    });
  }

  private setupCostMonitoring(props: MonitoringIntegrationProps): void {
    // Add cost tracking tags to all resources
    const costTags = {
      Project: 'OutlookAssistant',
      Environment: this.stackName.includes('prod') ? 'production' : 'development',
      CostCenter: 'Engineering',
    };

    // Tag Lambda functions
    props.lambdaFunctions.forEach(func => {
      Object.entries(costTags).forEach(([key, value]) => {
        func.node.addMetadata(key, value);
      });
    });

    // Tag DynamoDB tables
    props.dynamoTables.forEach(table => {
      Object.entries(costTags).forEach(([key, value]) => {
        table.node.addMetadata(key, value);
      });
    });
  }

  /**
   * Get monitoring configuration for external use
   */
  public getMonitoringConfig() {
    return {
      dashboardUrls: {
        operational: `https://console.aws.amazon.com/cloudwatch/home?region=${this.region}#dashboards:name=outlook-assistant-operations`,
        business: `https://console.aws.amazon.com/cloudwatch/home?region=${this.region}#dashboards:name=outlook-assistant-business-metrics`,
        security: `https://console.aws.amazon.com/cloudwatch/home?region=${this.region}#dashboards:name=outlook-assistant-security`,
      },
      xrayServiceMap: `https://console.aws.amazon.com/xray/home?region=${this.region}#/service-map`,
      logGroups: props.lambdaFunctions?.map((func: Function) => `/aws/lambda/${func.functionName}`) || [],
      alarmTopicArn: this.monitoringStack.alertTopic.topicArn,
    };
  }

  /**
   * Export monitoring resources for other stacks
   */
  public exportMonitoringResources() {
    return {
      alertTopicArn: this.monitoringStack.alertTopic.topicArn,
      dashboardNames: [
        'outlook-assistant-operations',
        'outlook-assistant-business-metrics',
        'outlook-assistant-security',
      ],
      logAggregationService: this.logAggregationService,
    };
  }
}