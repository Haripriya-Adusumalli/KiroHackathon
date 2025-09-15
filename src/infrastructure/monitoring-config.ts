import { Function } from 'aws-cdk-lib/aws-lambda';
import { RestApi } from 'aws-cdk-lib/aws-apigateway';
import { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Distribution } from 'aws-cdk-lib/aws-cloudfront';
import { XRayTracing } from './xray-tracing';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { MetricFilter, FilterPattern } from 'aws-cdk-lib/aws-cloudwatch';
import { Construct } from 'constructs';

export interface MonitoringConfig {
  enableXRayTracing: boolean;
  logRetentionDays: RetentionDays;
  enableDetailedMonitoring: boolean;
  alertEmail?: string;
  customMetrics: CustomMetricConfig[];
}

export interface CustomMetricConfig {
  name: string;
  namespace: string;
  filterPattern: string;
  metricValue: string;
  defaultValue?: number;
}

export class MonitoringConfigService {
  private scope: Construct;
  private config: MonitoringConfig;

  constructor(scope: Construct, config: MonitoringConfig) {
    this.scope = scope;
    this.config = config;
  }

  /**
   * Configure monitoring for Lambda functions
   */
  configureLambdaMonitoring(functions: Function[]): void {
    functions.forEach(func => {
      // Enable X-Ray tracing if configured
      if (this.config.enableXRayTracing) {
        XRayTracing.enableTracing(func);
      }

      // Create log group with retention policy
      const logGroup = new LogGroup(this.scope, `${func.functionName}LogGroup`, {
        logGroupName: `/aws/lambda/${func.functionName}`,
        retention: this.config.logRetentionDays,
      });

      // Create custom metric filters
      this.createCustomMetricFilters(logGroup, func.functionName);
    });
  }

  /**
   * Configure API Gateway monitoring
   */
  configureApiGatewayMonitoring(api: RestApi): void {
    if (this.config.enableDetailedMonitoring) {
      // Enable detailed CloudWatch metrics for API Gateway
      const cfnApi = api.node.defaultChild as any;
      cfnApi.addPropertyOverride('TracingEnabled', true);
    }
  }

  /**
   * Configure DynamoDB monitoring
   */
  configureDynamoDBMonitoring(tables: Table[]): void {
    tables.forEach(table => {
      if (this.config.enableDetailedMonitoring) {
        // Enable point-in-time recovery and contributor insights
        const cfnTable = table.node.defaultChild as any;
        cfnTable.addPropertyOverride('PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled', true);
        cfnTable.addPropertyOverride('ContributorInsightsSpecification.Enabled', true);
      }
    });
  }

  /**
   * Configure CloudFront monitoring
   */
  configureCloudFrontMonitoring(distribution: Distribution): void {
    if (this.config.enableDetailedMonitoring) {
      // Enable real-time logs for CloudFront
      const cfnDistribution = distribution.node.defaultChild as any;
      cfnDistribution.addPropertyOverride('DistributionConfig.Logging.Bucket', 'outlook-assistant-access-logs');
      cfnDistribution.addPropertyOverride('DistributionConfig.Logging.IncludeCookies', false);
      cfnDistribution.addPropertyOverride('DistributionConfig.Logging.Prefix', 'cloudfront-logs/');
    }
  }

  private createCustomMetricFilters(logGroup: LogGroup, functionName: string): void {
    // Error rate metric filter
    new MetricFilter(this.scope, `${functionName}ErrorMetricFilter`, {
      logGroup,
      metricNamespace: 'OutlookAssistant/Lambda',
      metricName: `${functionName}-Errors`,
      filterPattern: FilterPattern.literal('[timestamp, requestId, level="ERROR", ...]'),
      metricValue: '1',
      defaultValue: 0,
    });

    // Cold start metric filter
    new MetricFilter(this.scope, `${functionName}ColdStartMetricFilter`, {
      logGroup,
      metricNamespace: 'OutlookAssistant/Lambda',
      metricName: `${functionName}-ColdStarts`,
      filterPattern: FilterPattern.literal('[timestamp, requestId, level, message="INIT_START", ...]'),
      metricValue: '1',
      defaultValue: 0,
    });

    // Memory usage metric filter
    new MetricFilter(this.scope, `${functionName}MemoryMetricFilter`, {
      logGroup,
      metricNamespace: 'OutlookAssistant/Lambda',
      metricName: `${functionName}-MemoryUsed`,
      filterPattern: FilterPattern.literal('[timestamp, requestId, level="REPORT", ..., memorySize="Memory", memoryUsed, ...]'),
      metricValue: '$memoryUsed',
      defaultValue: 0,
    });

    // Custom application metrics
    this.config.customMetrics.forEach(metric => {
      new MetricFilter(this.scope, `${functionName}${metric.name}MetricFilter`, {
        logGroup,
        metricNamespace: metric.namespace,
        metricName: `${functionName}-${metric.name}`,
        filterPattern: FilterPattern.literal(metric.filterPattern),
        metricValue: metric.metricValue,
        defaultValue: metric.defaultValue || 0,
      });
    });
  }

  /**
   * Get default monitoring configuration
   */
  static getDefaultConfig(): MonitoringConfig {
    return {
      enableXRayTracing: true,
      logRetentionDays: RetentionDays.ONE_MONTH,
      enableDetailedMonitoring: true,
      customMetrics: [
        {
          name: 'EmailsProcessed',
          namespace: 'OutlookAssistant/Business',
          filterPattern: '[timestamp, requestId, level, message="EMAIL_PROCESSED", ...]',
          metricValue: '1',
        },
        {
          name: 'ClassificationAccuracy',
          namespace: 'OutlookAssistant/ML',
          filterPattern: '[timestamp, requestId, level, message="CLASSIFICATION_RESULT", accuracy, ...]',
          metricValue: '$accuracy',
        },
        {
          name: 'SummarizationLatency',
          namespace: 'OutlookAssistant/Performance',
          filterPattern: '[timestamp, requestId, level, message="SUMMARIZATION_COMPLETE", latency, ...]',
          metricValue: '$latency',
        },
      ],
    };
  }
}
