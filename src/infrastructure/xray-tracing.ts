import { Function, Tracing } from 'aws-cdk-lib/aws-lambda';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import { RestApi } from 'aws-cdk-lib/aws-apigateway';

export interface XRayConfig {
  samplingRate: number;
  enableServiceMap: boolean;
  enableInsights: boolean;
  customAnnotations: string[];
}

export class XRayTracing {
  /**
   * Enable X-Ray tracing for a Lambda function with enhanced configuration
   */
  static enableTracing(lambdaFunction: Function, config?: XRayConfig): void {
    // Enable X-Ray tracing
    lambdaFunction.addEnvironment('_X_AMZN_TRACE_ID', '');
    lambdaFunction.addEnvironment('AWS_XRAY_TRACING_NAME', lambdaFunction.functionName);
    
    // Add custom configuration
    if (config) {
      lambdaFunction.addEnvironment('XRAY_SAMPLING_RATE', config.samplingRate.toString());
      lambdaFunction.addEnvironment('XRAY_CUSTOM_ANNOTATIONS', config.customAnnotations.join(','));
    }
    
    // Add X-Ray permissions
    lambdaFunction.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: [
        'xray:PutTraceSegments',
        'xray:PutTelemetryRecords',
        'xray:GetSamplingRules',
        'xray:GetSamplingTargets',
        'xray:GetSamplingStatisticSummaries',
      ],
      resources: ['*'],
    }));

    // Set tracing configuration
    const cfnFunction = lambdaFunction.node.defaultChild as any;
    cfnFunction.tracingConfig = {
      mode: 'Active',
    };
  }

  /**
   * Enable X-Ray tracing for API Gateway
   */
  static enableApiGatewayTracing(api: RestApi): void {
    const cfnApi = api.node.defaultChild as any;
    cfnApi.addPropertyOverride('TracingEnabled', true);
  }

  /**
   * Enable X-Ray tracing for multiple Lambda functions
   */
  static enableTracingForFunctions(lambdaFunctions: Function[], config?: XRayConfig): void {
    lambdaFunctions.forEach(func => {
      this.enableTracing(func, config);
    });
  }

  /**
   * Create X-Ray sampling rules for the application
   */
  static createSamplingRules() {
    return {
      version: 2,
      default: {
        fixed_target: 1,
        rate: 0.1,
      },
      rules: [
        {
          description: 'Outlook Assistant - High Priority Functions',
          service_name: 'outlook-assistant',
          http_method: '*',
          url_path: '/api/v1/emails/*',
          fixed_target: 2,
          rate: 0.5,
        },
        {
          description: 'Outlook Assistant - Error Traces',
          service_name: 'outlook-assistant',
          http_method: '*',
          url_path: '*',
          fixed_target: 1,
          rate: 1.0,
          attributes: {
            error: 'true',
          },
        },
        {
          description: 'Outlook Assistant - Slow Requests',
          service_name: 'outlook-assistant',
          http_method: '*',
          url_path: '*',
          fixed_target: 1,
          rate: 1.0,
          attributes: {
            response_time: '>5000',
          },
        },
      ],
    };
  }

  /**
   * Get X-Ray insights configuration
   */
  static getInsightsConfig() {
    return {
      insightsEnabled: true,
      notificationsEnabled: true,
      insights: [
        {
          name: 'High Error Rate',
          description: 'Detect when error rate exceeds 5%',
          filterExpression: 'error = true',
          threshold: 0.05,
        },
        {
          name: 'High Latency',
          description: 'Detect when response time exceeds 10 seconds',
          filterExpression: 'response_time > 10000',
          threshold: 1,
        },
        {
          name: 'Throttling Issues',
          description: 'Detect throttling in downstream services',
          filterExpression: 'throttle = true',
          threshold: 1,
        },
      ],
    };
  }

  /**
   * Get X-Ray service map configuration
   */
  static getServiceMapConfig() {
    return {
      serviceName: 'outlook-assistant',
      services: [
        {
          name: 'email-processor',
          type: 'AWS::Lambda::Function',
        },
        {
          name: 'email-classifier',
          type: 'AWS::Lambda::Function',
        },
        {
          name: 'email-summarizer',
          type: 'AWS::Lambda::Function',
        },
        {
          name: 'deadline-extractor',
          type: 'AWS::Lambda::Function',
        },
        {
          name: 'follow-up-detector',
          type: 'AWS::Lambda::Function',
        },
        {
          name: 'notification-service',
          type: 'AWS::Lambda::Function',
        },
        {
          name: 'api-gateway',
          type: 'AWS::ApiGateway::RestApi',
        },
        {
          name: 'dynamodb',
          type: 'AWS::DynamoDB::Table',
        },
        {
          name: 'cloudfront',
          type: 'AWS::CloudFront::Distribution',
        },
      ],
    };
  }
}