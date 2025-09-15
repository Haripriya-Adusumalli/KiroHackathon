import { 
  CloudWatchLogsClient, 
  CreateLogGroupCommand, 
  CreateLogStreamCommand,
  PutLogEventsCommand,
  DescribeLogGroupsCommand,
  DescribeLogStreamsCommand,
  FilterLogEventsCommand,
  GetLogEventsCommand,
  StartQueryCommand,
  GetQueryResultsCommand,
  QueryStatus
} from '@aws-sdk/client-cloudwatch-logs';

export interface LogEvent {
  timestamp: number;
  message: string;
  level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
  source: string;
  requestId?: string;
  userId?: string;
  metadata?: Record<string, any>;
}

export interface LogQuery {
  logGroupName: string;
  startTime: Date;
  endTime: Date;
  filterPattern?: string;
  limit?: number;
}

export interface LogAnalytics {
  totalEvents: number;
  errorCount: number;
  warnCount: number;
  infoCount: number;
  debugCount: number;
  errorRate: number;
  topErrors: Array<{ message: string; count: number }>;
  timeSeriesData: Array<{ timestamp: number; count: number; errors: number }>;
}

export class LogAggregationService {
  private cloudWatchLogs: CloudWatchLogsClient;
  private logGroupPrefix: string;

  constructor(region: string = 'us-east-1') {
    this.cloudWatchLogs = new CloudWatchLogsClient({ region });
    this.logGroupPrefix = '/aws/lambda/outlook-assistant';
  }

  /**
   * Create a structured log entry
   */
  createLogEvent(
    level: LogEvent['level'],
    message: string,
    source: string,
    metadata?: Record<string, any>
  ): LogEvent {
    return {
      timestamp: Date.now(),
      message,
      level,
      source,
      requestId: metadata?.requestId,
      userId: metadata?.userId,
      metadata,
    };
  }

  /**
   * Send log events to CloudWatch
   */
  async sendLogEvents(logGroupName: string, logStreamName: string, events: LogEvent[]): Promise<void> {
    try {
      // Ensure log group exists
      await this.ensureLogGroupExists(logGroupName);
      
      // Ensure log stream exists
      await this.ensureLogStreamExists(logGroupName, logStreamName);

      // Format events for CloudWatch
      const logEvents = events.map(event => ({
        timestamp: event.timestamp,
        message: JSON.stringify(event),
      }));

      const command = new PutLogEventsCommand({
        logGroupName,
        logStreamName,
        logEvents,
      });

      await this.cloudWatchLogs.send(command);
    } catch (error) {
      console.error('Failed to send log events:', error);
      throw error;
    }
  }

  /**
   * Query logs with CloudWatch Insights
   */
  async queryLogs(query: LogQuery): Promise<any[]> {
    try {
      const insightsQuery = this.buildInsightsQuery(query);
      
      const startQueryCommand = new StartQueryCommand({
        logGroupName: query.logGroupName,
        startTime: Math.floor(query.startTime.getTime() / 1000),
        endTime: Math.floor(query.endTime.getTime() / 1000),
        queryString: insightsQuery,
        limit: query.limit || 1000,
      });

      const startResult = await this.cloudWatchLogs.send(startQueryCommand);
      const queryId = startResult.queryId!;

      // Poll for query completion
      let status: QueryStatus = QueryStatus.Running;
      let results: any[] = [];

      while (status === QueryStatus.Running || status === QueryStatus.Scheduled) {
        await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second

        const getResultsCommand = new GetQueryResultsCommand({ queryId });
        const queryResult = await this.cloudWatchLogs.send(getResultsCommand);
        
        status = queryResult.status as QueryStatus;
        results = queryResult.results || [];
      }

      if (status === QueryStatus.Failed) {
        throw new Error('CloudWatch Insights query failed');
      }

      return results;
    } catch (error) {
      console.error('Failed to query logs:', error);
      throw error;
    }
  }

  /**
   * Get log analytics for a time period
   */
  async getLogAnalytics(
    logGroupName: string,
    startTime: Date,
    endTime: Date
  ): Promise<LogAnalytics> {
    try {
      const query: LogQuery = {
        logGroupName,
        startTime,
        endTime,
        filterPattern: '',
      };

      const results = await this.queryLogs(query);
      
      return this.analyzeLogResults(results);
    } catch (error) {
      console.error('Failed to get log analytics:', error);
      throw error;
    }
  }

  /**
   * Search for specific error patterns
   */
  async searchErrorPatterns(
    logGroupName: string,
    startTime: Date,
    endTime: Date,
    errorPatterns: string[]
  ): Promise<Array<{ pattern: string; count: number; events: any[] }>> {
    const results = [];

    for (const pattern of errorPatterns) {
      try {
        const query: LogQuery = {
          logGroupName,
          startTime,
          endTime,
          filterPattern: `"${pattern}"`,
          limit: 100,
        };

        const events = await this.queryLogs(query);
        
        results.push({
          pattern,
          count: events.length,
          events,
        });
      } catch (error) {
        console.error(`Failed to search for pattern "${pattern}":`, error);
        results.push({
          pattern,
          count: 0,
          events: [],
        });
      }
    }

    return results;
  }

  /**
   * Get performance metrics from logs
   */
  async getPerformanceMetrics(
    logGroupName: string,
    startTime: Date,
    endTime: Date
  ): Promise<{
    averageResponseTime: number;
    p95ResponseTime: number;
    p99ResponseTime: number;
    slowestRequests: any[];
  }> {
    try {
      const query: LogQuery = {
        logGroupName,
        startTime,
        endTime,
      };

      // Query for duration metrics
      const insightsQuery = `
        fields @timestamp, @duration
        | filter @type = "REPORT"
        | stats avg(@duration), pct(@duration, 95), pct(@duration, 99) by bin(5m)
        | sort @timestamp desc
      `;

      const startQueryCommand = new StartQueryCommand({
        logGroupName: query.logGroupName,
        startTime: Math.floor(query.startTime.getTime() / 1000),
        endTime: Math.floor(query.endTime.getTime() / 1000),
        queryString: insightsQuery,
      });

      const startResult = await this.cloudWatchLogs.send(startQueryCommand);
      const queryId = startResult.queryId!;

      // Poll for results
      let status: QueryStatus = QueryStatus.Running;
      let results: any[] = [];

      while (status === QueryStatus.Running || status === QueryStatus.Scheduled) {
        await new Promise(resolve => setTimeout(resolve, 1000));

        const getResultsCommand = new GetQueryResultsCommand({ queryId });
        const queryResult = await this.cloudWatchLogs.send(getResultsCommand);
        
        status = queryResult.status as QueryStatus;
        results = queryResult.results || [];
      }

      // Process results
      const metrics = this.processPerformanceResults(results);
      
      return metrics;
    } catch (error) {
      console.error('Failed to get performance metrics:', error);
      throw error;
    }
  }

  private async ensureLogGroupExists(logGroupName: string): Promise<void> {
    try {
      const command = new DescribeLogGroupsCommand({
        logGroupNamePrefix: logGroupName,
      });
      
      const result = await this.cloudWatchLogs.send(command);
      const exists = result.logGroups?.some((group: any) => group.logGroupName === logGroupName);
      
      if (!exists) {
        const createCommand = new CreateLogGroupCommand({
          logGroupName,
        });
        await this.cloudWatchLogs.send(createCommand);
      }
    } catch (error) {
      console.error('Failed to ensure log group exists:', error);
      throw error;
    }
  }

  private async ensureLogStreamExists(logGroupName: string, logStreamName: string): Promise<void> {
    try {
      const command = new DescribeLogStreamsCommand({
        logGroupName,
        logStreamNamePrefix: logStreamName,
      });
      
      const result = await this.cloudWatchLogs.send(command);
      const exists = result.logStreams?.some((stream: any) => stream.logStreamName === logStreamName);
      
      if (!exists) {
        const createCommand = new CreateLogStreamCommand({
          logGroupName,
          logStreamName,
        });
        await this.cloudWatchLogs.send(createCommand);
      }
    } catch (error) {
      console.error('Failed to ensure log stream exists:', error);
      throw error;
    }
  }

  private buildInsightsQuery(query: LogQuery): string {
    let insightsQuery = 'fields @timestamp, @message';
    
    if (query.filterPattern) {
      insightsQuery += ` | filter @message like /${query.filterPattern}/`;
    }
    
    insightsQuery += ' | sort @timestamp desc';
    
    if (query.limit) {
      insightsQuery += ` | limit ${query.limit}`;
    }
    
    return insightsQuery;
  }

  private analyzeLogResults(results: any[]): LogAnalytics {
    let totalEvents = 0;
    let errorCount = 0;
    let warnCount = 0;
    let infoCount = 0;
    let debugCount = 0;
    const errorMessages: Record<string, number> = {};
    const timeSeriesData: Array<{ timestamp: number; count: number; errors: number }> = [];

    results.forEach(result => {
      totalEvents++;
      
      try {
        const logData = JSON.parse(result.message || '{}');
        
        switch (logData.level) {
          case 'ERROR':
            errorCount++;
            errorMessages[logData.message] = (errorMessages[logData.message] || 0) + 1;
            break;
          case 'WARN':
            warnCount++;
            break;
          case 'INFO':
            infoCount++;
            break;
          case 'DEBUG':
            debugCount++;
            break;
        }
      } catch (error) {
        // Handle non-JSON log messages
        if (result.message?.includes('ERROR')) {
          errorCount++;
        }
      }
    });

    const topErrors = Object.entries(errorMessages)
      .map(([message, count]) => ({ message, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const errorRate = totalEvents > 0 ? (errorCount / totalEvents) * 100 : 0;

    return {
      totalEvents,
      errorCount,
      warnCount,
      infoCount,
      debugCount,
      errorRate,
      topErrors,
      timeSeriesData,
    };
  }

  private processPerformanceResults(results: any[]): {
    averageResponseTime: number;
    p95ResponseTime: number;
    p99ResponseTime: number;
    slowestRequests: any[];
  } {
    // Process CloudWatch Insights results for performance metrics
    let averageResponseTime = 0;
    let p95ResponseTime = 0;
    let p99ResponseTime = 0;
    const slowestRequests: any[] = [];

    if (results.length > 0) {
      // Extract metrics from results
      const latestResult = results[0];
      averageResponseTime = parseFloat(latestResult.avg || '0');
      p95ResponseTime = parseFloat(latestResult.p95 || '0');
      p99ResponseTime = parseFloat(latestResult.p99 || '0');
    }

    return {
      averageResponseTime,
      p95ResponseTime,
      p99ResponseTime,
      slowestRequests,
    };
  }
}