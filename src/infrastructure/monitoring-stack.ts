import { Stack, StackProps, Duration } from 'aws-cdk-lib';
import { 
  Dashboard, 
  GraphWidget, 
  Metric, 
  TextWidget, 
  SingleValueWidget,
  Alarm,
  ComparisonOperator,
  TreatMissingData,
  AlarmWidget
} from 'aws-cdk-lib/aws-cloudwatch';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { Function } from 'aws-cdk-lib/aws-lambda';
import { RestApi } from 'aws-cdk-lib/aws-apigateway';
import { Table } from 'aws-cdk-lib/aws-dynamodb';
import { Distribution } from 'aws-cdk-lib/aws-cloudfront';
import { CfnTrail } from 'aws-cdk-lib/aws-cloudtrail';
import { Bucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

interface MonitoringStackProps extends StackProps {
  lambdaFunctions: Function[];
  api: RestApi;
  dynamoTables: Table[];
  distribution: Distribution;
  alertEmail?: string;
}

export class MonitoringStack extends Stack {
  public readonly dashboard: Dashboard;
  public readonly alertTopic: Topic;
  public readonly alarms: Alarm[];

  constructor(scope: Construct, id: string, props: MonitoringStackProps) {
    super(scope, id, props);

    // SNS Topic for alerts
    this.alertTopic = new Topic(this, 'AlertTopic', {
      topicName: 'outlook-assistant-alerts',
      displayName: 'Outlook Assistant Alerts',
    });

    // Subscribe email to alerts if provided
    if (props.alertEmail) {
      this.alertTopic.addSubscription(new EmailSubscription(props.alertEmail));
    }

    // CloudTrail for API logging
    const cloudTrailBucket = new Bucket(this, 'CloudTrailBucket', {
      bucketName: `outlook-assistant-cloudtrail-${this.account}`,
    });

    new CfnTrail(this, 'CloudTrail', {
      trailName: 'outlook-assistant-trail',
      s3BucketName: cloudTrailBucket.bucketName,
      includeGlobalServiceEvents: true,
      isMultiRegionTrail: true,
      enableLogFileValidation: true,
      isLogging: true,
      eventSelectors: [
        {
          readWriteType: 'All',
          includeManagementEvents: true,
          dataResources: [
            {
              type: 'AWS::S3::Object',
              values: ['arn:aws:s3:::*/*'],
            },
            {
              type: 'AWS::Lambda::Function',
              values: ['*'],
            },
          ],
        },
      ],
    });

    // Log Groups for Lambda functions
    props.lambdaFunctions.forEach(func => 
      new LogGroup(this, `${func.functionName}LogGroup`, {
        logGroupName: `/aws/lambda/${func.functionName}`,
        retention: RetentionDays.ONE_MONTH,
      })
    );

    // Create alarms
    this.alarms = this.createAlarms(props);

    // Create CloudWatch Dashboard
    this.dashboard = this.createDashboard(props);
  }

  private createAlarms(props: MonitoringStackProps): Alarm[] {
    const alarms: Alarm[] = [];

    // Lambda function alarms
    props.lambdaFunctions.forEach(func => {
      // Error rate alarm
      const errorAlarm = new Alarm(this, `${func.functionName}ErrorAlarm`, {
        alarmName: `${func.functionName}-error-rate`,
        alarmDescription: `High error rate for ${func.functionName}`,
        metric: func.metricErrors({
          period: Duration.minutes(5),
        }),
        threshold: 5,
        evaluationPeriods: 2,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      });
      errorAlarm.addAlarmAction(new SnsAction(this.alertTopic));
      alarms.push(errorAlarm);

      // Duration alarm
      const durationAlarm = new Alarm(this, `${func.functionName}DurationAlarm`, {
        alarmName: `${func.functionName}-duration`,
        alarmDescription: `High duration for ${func.functionName}`,
        metric: func.metricDuration({
          period: Duration.minutes(5),
        }),
        threshold: 30000, // 30 seconds
        evaluationPeriods: 3,
        comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      });
      durationAlarm.addAlarmAction(new SnsAction(this.alertTopic));
      alarms.push(durationAlarm);

      // Throttle alarm
      const throttleAlarm = new Alarm(this, `${func.functionName}ThrottleAlarm`, {
        alarmName: `${func.functionName}-throttles`,
        alarmDescription: `Throttles detected for ${func.functionName}`,
        metric: func.metricThrottles({
          period: Duration.minutes(5),
        }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      });
      throttleAlarm.addAlarmAction(new SnsAction(this.alertTopic));
      alarms.push(throttleAlarm);
    });

    // API Gateway alarms
    const api4xxAlarm = new Alarm(this, 'Api4xxAlarm', {
      alarmName: 'api-gateway-4xx-errors',
      alarmDescription: 'High 4xx error rate on API Gateway',
      metric: new Metric({
        namespace: 'AWS/ApiGateway',
        metricName: '4XXError',
        dimensionsMap: {
          ApiName: props.api.restApiName,
        },
        period: Duration.minutes(5),
      }),
      threshold: 10,
      evaluationPeriods: 2,
      comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
    api4xxAlarm.addAlarmAction(new SnsAction(this.alertTopic));
    alarms.push(api4xxAlarm);

    const api5xxAlarm = new Alarm(this, 'Api5xxAlarm', {
      alarmName: 'api-gateway-5xx-errors',
      alarmDescription: 'High 5xx error rate on API Gateway',
      metric: new Metric({
        namespace: 'AWS/ApiGateway',
        metricName: '5XXError',
        dimensionsMap: {
          ApiName: props.api.restApiName,
        },
        period: Duration.minutes(5),
      }),
      threshold: 5,
      evaluationPeriods: 2,
      comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
    api5xxAlarm.addAlarmAction(new SnsAction(this.alertTopic));
    alarms.push(api5xxAlarm);

    // DynamoDB alarms
    props.dynamoTables.forEach(table => {
      const throttleAlarm = new Alarm(this, `${table.tableName}ThrottleAlarm`, {
        alarmName: `${table.tableName}-throttles`,
        alarmDescription: `Throttles detected for ${table.tableName}`,
        metric: new Metric({
          namespace: 'AWS/DynamoDB',
          metricName: 'ThrottledRequests',
          dimensionsMap: {
            TableName: table.tableName,
          },
          period: Duration.minutes(5),
        }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      });
      throttleAlarm.addAlarmAction(new SnsAction(this.alertTopic));
      alarms.push(throttleAlarm);
    });

    // CloudFront alarms
    const cloudFront4xxAlarm = new Alarm(this, 'CloudFront4xxAlarm', {
      alarmName: 'cloudfront-4xx-errors',
      alarmDescription: 'High 4xx error rate on CloudFront',
      metric: new Metric({
        namespace: 'AWS/CloudFront',
        metricName: '4xxErrorRate',
        dimensionsMap: {
          DistributionId: props.distribution.distributionId,
        },
        period: Duration.minutes(5),
      }),
      threshold: 5, // 5% error rate
      evaluationPeriods: 3,
      comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
    cloudFront4xxAlarm.addAlarmAction(new SnsAction(this.alertTopic));
    alarms.push(cloudFront4xxAlarm);

    return alarms;
  }

  private createDashboard(props: MonitoringStackProps): Dashboard {
    const dashboard = new Dashboard(this, 'OutlookAssistantDashboard', {
      dashboardName: 'outlook-assistant-monitoring',
    });

    // Title widget
    dashboard.addWidgets(
      new TextWidget({
        markdown: '# Outlook Assistant Monitoring Dashboard\n\nReal-time monitoring and metrics for the Outlook Assistant application.',
        width: 24,
        height: 2,
      })
    );

    // API Gateway metrics
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## API Gateway Metrics',
        width: 24,
        height: 1,
      })
    );

    dashboard.addWidgets(
      new GraphWidget({
        title: 'API Gateway Requests',
        left: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Count',
            dimensionsMap: {
              ApiName: props.api.restApiName,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'API Gateway Errors',
        left: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: '4XXError',
            dimensionsMap: {
              ApiName: props.api.restApiName,
            },
            period: Duration.minutes(5),
          }),
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: '5XXError',
            dimensionsMap: {
              ApiName: props.api.restApiName,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 12,
        height: 6,
      })
    );

    dashboard.addWidgets(
      new SingleValueWidget({
        title: 'API Gateway Latency (avg)',
        metrics: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Latency',
            dimensionsMap: {
              ApiName: props.api.restApiName,
            },
            period: Duration.minutes(5),
            statistic: 'Average',
          }),
        ],
        width: 8,
        height: 6,
      }),
      new SingleValueWidget({
        title: 'API Gateway Latency (p99)',
        metrics: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Latency',
            dimensionsMap: {
              ApiName: props.api.restApiName,
            },
            period: Duration.minutes(5),
            statistic: 'p99',
          }),
        ],
        width: 8,
        height: 6,
      }),
      new SingleValueWidget({
        title: 'Total Requests (24h)',
        metrics: [
          new Metric({
            namespace: 'AWS/ApiGateway',
            metricName: 'Count',
            dimensionsMap: {
              ApiName: props.api.restApiName,
            },
            period: Duration.hours(24),
            statistic: 'Sum',
          }),
        ],
        width: 8,
        height: 6,
      })
    );

    // Lambda metrics
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Lambda Function Metrics',
        width: 24,
        height: 1,
      })
    );

    // Create widgets for each Lambda function
    const lambdaWidgets = props.lambdaFunctions.map(func => [
      new GraphWidget({
        title: `${func.functionName} - Invocations & Errors`,
        left: [func.metricInvocations({ period: Duration.minutes(5) })],
        right: [func.metricErrors({ period: Duration.minutes(5) })],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: `${func.functionName} - Duration & Throttles`,
        left: [func.metricDuration({ period: Duration.minutes(5) })],
        right: [func.metricThrottles({ period: Duration.minutes(5) })],
        width: 12,
        height: 6,
      }),
    ]).flat();

    // Add Lambda widgets in pairs
    for (let i = 0; i < lambdaWidgets.length; i += 2) {
      dashboard.addWidgets(lambdaWidgets[i], lambdaWidgets[i + 1] || lambdaWidgets[i]);
    }

    // DynamoDB metrics
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## DynamoDB Metrics',
        width: 24,
        height: 1,
      })
    );

    props.dynamoTables.forEach(table => {
      dashboard.addWidgets(
        new GraphWidget({
          title: `${table.tableName} - Read/Write Capacity`,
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
          title: `${table.tableName} - Throttles & Errors`,
          left: [
            new Metric({
              namespace: 'AWS/DynamoDB',
              metricName: 'ThrottledRequests',
              dimensionsMap: {
                TableName: table.tableName,
              },
              period: Duration.minutes(5),
            }),
            new Metric({
              namespace: 'AWS/DynamoDB',
              metricName: 'SystemErrors',
              dimensionsMap: {
                TableName: table.tableName,
              },
              period: Duration.minutes(5),
            }),
          ],
          width: 12,
          height: 6,
        })
      );
    });

    // CloudFront metrics
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## CloudFront Metrics',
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
              DistributionId: props.distribution.distributionId,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 12,
        height: 6,
      }),
      new GraphWidget({
        title: 'CloudFront Error Rates',
        left: [
          new Metric({
            namespace: 'AWS/CloudFront',
            metricName: '4xxErrorRate',
            dimensionsMap: {
              DistributionId: props.distribution.distributionId,
            },
            period: Duration.minutes(5),
          }),
          new Metric({
            namespace: 'AWS/CloudFront',
            metricName: '5xxErrorRate',
            dimensionsMap: {
              DistributionId: props.distribution.distributionId,
            },
            period: Duration.minutes(5),
          }),
        ],
        width: 12,
        height: 6,
      })
    );

    // Alarms section
    dashboard.addWidgets(
      new TextWidget({
        markdown: '## Active Alarms',
        width: 24,
        height: 1,
      })
    );

    // Add alarm widgets
    const alarmWidgets = this.alarms.map(alarm => 
      new AlarmWidget({
        title: alarm.alarmName,
        alarm: alarm,
        width: 8,
        height: 6,
      })
    );

    // Add alarm widgets in groups of 3
    for (let i = 0; i < alarmWidgets.length; i += 3) {
      const widgetsGroup = alarmWidgets.slice(i, i + 3);
      dashboard.addWidgets(...widgetsGroup);
    }

    return dashboard;
  }
}