import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { Function, Runtime, Code } from 'aws-cdk-lib/aws-lambda';
import { RestApi } from 'aws-cdk-lib/aws-apigateway';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { Distribution, OriginAccessIdentity } from 'aws-cdk-lib/aws-cloudfront';
import { S3Origin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { Bucket } from 'aws-cdk-lib/aws-s3';
import { MonitoringIntegration } from '../monitoring-integration';

describe('MonitoringIntegration', () => {
  let app: App;
  let stack: Stack;
  let template: Template;

  beforeEach(() => {
    app = new App();
    stack = new Stack(app, 'TestStack');
  });

  const createTestResources = () => {
    // Create test Lambda functions
    const lambdaFunctions = [
      new Function(stack, 'TestFunction1', {
        functionName: 'test-function-1',
        runtime: Runtime.NODEJS_18_X,
        handler: 'index.handler',
        code: Code.fromInline('exports.handler = async () => ({ statusCode: 200 });'),
      }),
      new Function(stack, 'TestFunction2', {
        functionName: 'test-function-2',
        runtime: Runtime.NODEJS_18_X,
        handler: 'index.handler',
        code: Code.fromInline('exports.handler = async () => ({ statusCode: 200 });'),
      }),
    ];

    // Create test API Gateway
    const api = new RestApi(stack, 'TestApi', {
      restApiName: 'test-api',
    });

    // Create test DynamoDB tables
    const dynamoTables = [
      new Table(stack, 'TestTable1', {
        tableName: 'test-table-1',
        partitionKey: { name: 'id', type: AttributeType.STRING },
        billingMode: BillingMode.PAY_PER_REQUEST,
      }),
      new Table(stack, 'TestTable2', {
        tableName: 'test-table-2',
        partitionKey: { name: 'id', type: AttributeType.STRING },
        billingMode: BillingMode.PAY_PER_REQUEST,
      }),
    ];

    // Create test CloudFront distribution
    const bucket = new Bucket(stack, 'TestBucket');
    const oai = new OriginAccessIdentity(stack, 'TestOAI');
    const distribution = new Distribution(stack, 'TestDistribution', {
      defaultBehavior: {
        origin: new S3Origin(bucket, { originAccessIdentity: oai }),
      },
    });

    return { lambdaFunctions, api, dynamoTables, distribution };
  };

  describe('Basic Monitoring Setup', () => {
    it('should create monitoring stack with all required resources', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
        alertEmail: 'test@example.com',
      });

      template = Template.fromStack(stack);

      // Check that CloudWatch dashboard is created
      template.hasResourceProperties('AWS::CloudWatch::Dashboard', {
        DashboardName: 'outlook-assistant-operations',
      });

      // Check that SNS topic for alerts is created
      template.hasResourceProperties('AWS::SNS::Topic', {
        TopicName: 'outlook-assistant-alerts',
      });

      // Check that CloudWatch alarms are created
      template.resourceCountIs('AWS::CloudWatch::Alarm', 8); // 2 functions × 3 alarms + 2 API alarms
    });

    it('should create X-Ray tracing configuration when enabled', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
        enableXRayTracing: true,
      });

      template = Template.fromStack(stack);

      // Check that Lambda functions have X-Ray tracing enabled
      template.hasResourceProperties('AWS::Lambda::Function', {
        TracingConfig: {
          Mode: 'Active',
        },
      });

      // Check that API Gateway has tracing enabled
      template.hasResourceProperties('AWS::ApiGateway::RestApi', {
        TracingEnabled: true,
      });
    });

    it('should create log groups with proper retention', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
      });

      template = Template.fromStack(stack);

      // Check that log groups are created for each Lambda function
      template.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: '/aws/lambda/test-function-1',
        RetentionInDays: 30,
      });

      template.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: '/aws/lambda/test-function-2',
        RetentionInDays: 30,
      });
    });
  });

  describe('CloudWatch Dashboards', () => {
    it('should create operational dashboard with correct widgets', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
      });

      template = Template.fromStack(stack);

      // Check that operational dashboard exists
      template.hasResourceProperties('AWS::CloudWatch::Dashboard', {
        DashboardName: 'outlook-assistant-operations',
      });
    });

    it('should create business metrics dashboard', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
      });

      template = Template.fromStack(stack);

      // Check that business dashboard exists
      template.hasResourceProperties('AWS::CloudWatch::Dashboard', {
        DashboardName: 'outlook-assistant-business-metrics',
      });
    });

    it('should create security dashboard', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
      });

      template = Template.fromStack(stack);

      // Check that security dashboard exists
      template.hasResourceProperties('AWS::CloudWatch::Dashboard', {
        DashboardName: 'outlook-assistant-security',
      });
    });
  });

  describe('CloudWatch Alarms', () => {
    it('should create error rate alarms for Lambda functions', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
        alertEmail: 'test@example.com',
      });

      template = Template.fromStack(stack);

      // Check that error alarms are created
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'test-function-1-error-rate',
        MetricName: 'Errors',
        Namespace: 'AWS/Lambda',
        Threshold: 5,
        ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      });
    });

    it('should create duration alarms for Lambda functions', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
        alertEmail: 'test@example.com',
      });

      template = Template.fromStack(stack);

      // Check that duration alarms are created
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'test-function-1-duration',
        MetricName: 'Duration',
        Namespace: 'AWS/Lambda',
        Threshold: 30000,
        ComparisonOperator: 'GreaterThanThreshold',
      });
    });

    it('should create API Gateway error alarms', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
        alertEmail: 'test@example.com',
      });

      template = Template.fromStack(stack);

      // Check that API Gateway alarms are created
      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'api-gateway-4xx-errors',
        MetricName: '4XXError',
        Namespace: 'AWS/ApiGateway',
      });

      template.hasResourceProperties('AWS::CloudWatch::Alarm', {
        AlarmName: 'api-gateway-5xx-errors',
        MetricName: '5XXError',
        Namespace: 'AWS/ApiGateway',
      });
    });
  });

  describe('Custom Metrics', () => {
    it('should create custom metric filters for business metrics', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
      });

      template = Template.fromStack(stack);

      // Check that metric filters are created
      template.hasResourceProperties('AWS::Logs::MetricFilter', {
        MetricTransformations: [
          {
            MetricNamespace: 'OutlookAssistant/Business',
            MetricName: 'test-function-1-EmailsProcessed',
          },
        ],
      });
    });

    it('should create performance metric filters', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
      });

      template = Template.fromStack(stack);

      // Check that performance metric filters are created
      template.hasResourceProperties('AWS::Logs::MetricFilter', {
        MetricTransformations: [
          {
            MetricNamespace: 'OutlookAssistant/Performance',
          },
        ],
      });
    });
  });

  describe('Environment Variables', () => {
    it('should set monitoring environment variables on Lambda functions', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
        enableXRayTracing: true,
      });

      template = Template.fromStack(stack);

      // Check that monitoring environment variables are set
      template.hasResourceProperties('AWS::Lambda::Function', {
        Environment: {
          Variables: {
            ENABLE_BUSINESS_METRICS: 'true',
            ENABLE_PERFORMANCE_MONITORING: 'true',
            ENABLE_SECURITY_MONITORING: 'true',
            AWS_XRAY_TRACING_NAME: 'test-function-1',
          },
        },
      });
    });
  });

  describe('Monitoring Configuration Export', () => {
    it('should export monitoring configuration correctly', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      const monitoring = new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
        alertEmail: 'test@example.com',
      });

      const config = monitoring.getMonitoringConfig();

      expect(config).toHaveProperty('dashboardUrls');
      expect(config).toHaveProperty('xrayServiceMap');
      expect(config).toHaveProperty('logGroups');
      expect(config).toHaveProperty('alarmTopicArn');

      expect(config.dashboardUrls).toHaveProperty('operational');
      expect(config.dashboardUrls).toHaveProperty('business');
      expect(config.dashboardUrls).toHaveProperty('security');

      expect(config.logGroups).toContain('/aws/lambda/test-function-1');
      expect(config.logGroups).toContain('/aws/lambda/test-function-2');
    });

    it('should export monitoring resources correctly', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      const monitoring = new MonitoringIntegration(stack, 'TestMonitoring', {
        lambdaFunctions,
        api,
        dynamoTables,
        distribution,
      });

      const resources = monitoring.exportMonitoringResources();

      expect(resources).toHaveProperty('alertTopicArn');
      expect(resources).toHaveProperty('dashboardNames');
      expect(resources).toHaveProperty('logAggregationService');

      expect(resources.dashboardNames).toContain('outlook-assistant-operations');
      expect(resources.dashboardNames).toContain('outlook-assistant-business-metrics');
      expect(resources.dashboardNames).toContain('outlook-assistant-security');
    });
  });

  describe('Error Handling', () => {
    it('should handle missing optional parameters gracefully', () => {
      const { lambdaFunctions, api, dynamoTables, distribution } = createTestResources();

      expect(() => {
        new MonitoringIntegration(stack, 'TestMonitoring', {
          lambdaFunctions,
          api,
          dynamoTables,
          distribution,
          // No optional parameters
        });
      }).not.toThrow();

      template = Template.fromStack(stack);

      // Should still create basic monitoring resources
      template.hasResourceProperties('AWS::CloudWatch::Dashboard', {
        DashboardName: 'outlook-assistant-operations',
      });
    });

    it('should handle empty arrays gracefully', () => {
      const { api, distribution } = createTestResources();

      expect(() => {
        new MonitoringIntegration(stack, 'TestMonitoring', {
          lambdaFunctions: [],
          api,
          dynamoTables: [],
          distribution,
        });
      }).not.toThrow();
    });
  });
});