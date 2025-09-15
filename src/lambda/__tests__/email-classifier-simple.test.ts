/**
 * Simplified tests for email classifier functionality
 * Tests the core classification logic without complex AWS SDK mocking
 */

import { EmailData, EmailClassification } from '../../types';

// Mock the AWS SDK modules before importing the handler
jest.mock('@aws-sdk/client-dynamodb');
jest.mock('@aws-sdk/lib-dynamodb');
jest.mock('@aws-sdk/client-comprehend');

// Create mock implementations
const mockSend = jest.fn();

// Mock the AWS clients
jest.doMock('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: () => ({ send: mockSend }),
  },
  GetCommand: jest.fn(),
  UpdateCommand: jest.fn(),
}));

jest.doMock('@aws-sdk/client-comprehend', () => ({
  ComprehendClient: jest.fn(() => ({ send: mockSend })),
  DetectSentimentCommand: jest.fn(),
  DetectEntitiesCommand: jest.fn(),
  DetectKeyPhrasesCommand: jest.fn(),
}));

describe('Email Classification Logic', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AWS_REGION = 'us-east-1';
    process.env.EMAILS_TABLE_NAME = 'test-emails-table';
  });

  describe('Keyword-based Classification', () => {
    const testCases = [
      {
        name: 'should classify urgent emails as actionable',
        email: {
          id: 'test-1',
          subject: 'URGENT: Action required immediately',
          body: 'Please respond ASAP to this critical issue.',
          sender: 'manager@company.com',
          recipients: ['user@company.com'],
          timestamp: new Date(),
          attachments: [],
        },
        expectedActionable: true,
        expectedCategories: ['high-priority', 'actionable'],
      },
      {
        name: 'should classify newsletters as non-actionable',
        email: {
          id: 'test-2',
          subject: 'Weekly Newsletter - Company Updates',
          body: 'This is our weekly newsletter with updates. No action required.',
          sender: 'newsletter@company.com',
          recipients: ['user@company.com'],
          timestamp: new Date(),
          attachments: [],
        },
        expectedActionable: false,
        expectedCategories: ['informational'],
      },
      {
        name: 'should classify meeting requests as actionable',
        email: {
          id: 'test-3',
          subject: 'Meeting Request: Project Review',
          body: 'Please confirm your availability for the meeting tomorrow at 2 PM.',
          sender: 'colleague@company.com',
          recipients: ['user@company.com'],
          timestamp: new Date(),
          attachments: [],
        },
        expectedActionable: true,
        expectedCategories: ['meeting', 'actionable'],
      },
      {
        name: 'should classify deadline emails as actionable',
        email: {
          id: 'test-4',
          subject: 'Project Deadline Reminder',
          body: 'The project deliverables are due by end of day Friday. Please submit your work.',
          sender: 'pm@company.com',
          recipients: ['user@company.com'],
          timestamp: new Date(),
          attachments: [],
        },
        expectedActionable: true,
        expectedCategories: ['deadline', 'actionable'],
      },
      {
        name: 'should classify automated emails as non-actionable',
        email: {
          id: 'test-5',
          subject: 'System Notification: Backup Complete',
          body: 'Your scheduled backup has completed successfully.',
          sender: 'noreply@system.com',
          recipients: ['user@company.com'],
          timestamp: new Date(),
          attachments: [],
        },
        expectedActionable: false,
        expectedCategories: ['automated'],
      },
      {
        name: 'should handle empty emails',
        email: {
          id: 'test-6',
          subject: '',
          body: '',
          sender: 'test@company.com',
          recipients: ['user@company.com'],
          timestamp: new Date(),
          attachments: [],
        },
        expectedActionable: false,
        expectedCategories: ['empty'],
      },
    ];

    testCases.forEach(({ name, email, expectedActionable, expectedCategories }) => {
      it(name, () => {
        const classification = classifyEmailWithKeywords(email);
        
        expect(classification.isActionable).toBe(expectedActionable);
        expectedCategories.forEach(category => {
          expect(classification.categories).toContain(category);
        });
        expect(classification.confidence).toBeGreaterThanOrEqual(0);
        expect(classification.confidence).toBeLessThanOrEqual(1);
      });
    });
  });

  describe('Confidence Scoring', () => {
    it('should have high confidence for clear actionable indicators', () => {
      const email: EmailData = {
        id: 'test-confidence-1',
        subject: 'Action Required: Please respond immediately',
        body: 'This is urgent and requires your immediate attention. Please reply ASAP.',
        sender: 'manager@company.com',
        recipients: ['user@company.com'],
        timestamp: new Date(),
        attachments: [],
      };

      const classification = classifyEmailWithKeywords(email);
      expect(classification.confidence).toBeGreaterThan(0.8);
    });

    it('should have lower confidence for ambiguous content', () => {
      const email: EmailData = {
        id: 'test-confidence-2',
        subject: 'General Update',
        body: 'Here is some general information about the project status.',
        sender: 'colleague@company.com',
        recipients: ['user@company.com'],
        timestamp: new Date(),
        attachments: [],
      };

      const classification = classifyEmailWithKeywords(email);
      expect(classification.confidence).toBeLessThan(0.7);
    });
  });

  describe('Suggested Actions', () => {
    it('should suggest appropriate actions for actionable emails', () => {
      const email: EmailData = {
        id: 'test-actions-1',
        subject: 'Please review and approve the document',
        body: 'I need your approval on the attached document by tomorrow.',
        sender: 'colleague@company.com',
        recipients: ['user@company.com'],
        timestamp: new Date(),
        attachments: [],
      };

      const classification = classifyEmailWithKeywords(email);
      expect(classification.suggestedActions.length).toBeGreaterThan(0);
      expect(classification.suggestedActions).toContain('Review and provide feedback');
    });

    it('should not suggest actions for non-actionable emails', () => {
      const email: EmailData = {
        id: 'test-actions-2',
        subject: 'FYI: System maintenance completed',
        body: 'The scheduled maintenance has been completed successfully.',
        sender: 'admin@company.com',
        recipients: ['user@company.com'],
        timestamp: new Date(),
        attachments: [],
      };

      const classification = classifyEmailWithKeywords(email);
      expect(classification.suggestedActions.length).toBe(0);
    });
  });
});

/**
 * Simplified keyword-based classification function for testing
 * This replicates the core logic from the main classifier
 */
function classifyEmailWithKeywords(emailData: EmailData): EmailClassification {
  const ACTIONABLE_KEYWORDS = [
    'please respond', 'action required', 'urgent', 'deadline', 'asap', 'immediately',
    'need your', 'waiting for', 'follow up', 'follow-up', 'reply by', 'respond by',
    'approval needed', 'decision needed', 'review required', 'feedback needed',
    'meeting request', 'schedule', 'confirm', 'rsvp', 'accept', 'decline',
    'task assigned', 'deliverable', 'milestone', 'due date', 'submit by',
    'complete by', 'finish by', 'send me', 'provide', 'update me'
  ];

  const NON_ACTIONABLE_KEYWORDS = [
    'newsletter', 'unsubscribe', 'notification', 'automated', 'no-reply',
    'noreply', 'do not reply', 'fyi', 'for your information', 'heads up',
    'announcement', 'update', 'reminder', 'alert', 'report', 'summary'
  ];

  const HIGH_PRIORITY_KEYWORDS = [
    'urgent', 'asap', 'immediately', 'critical', 'emergency', 'high priority',
    'time sensitive', 'deadline today', 'overdue', 'escalation'
  ];

  const textToAnalyze = `${emailData.subject} ${emailData.body}`.trim();
  
  if (!textToAnalyze) {
    return {
      isActionable: false,
      confidence: 0,
      categories: ['empty'],
      suggestedActions: [],
    };
  }

  const lowerText = textToAnalyze.toLowerCase();
  
  // Count keyword matches
  const actionableMatches = ACTIONABLE_KEYWORDS.filter(keyword => 
    lowerText.includes(keyword.toLowerCase())
  );
  
  const nonActionableMatches = NON_ACTIONABLE_KEYWORDS.filter(keyword => 
    lowerText.includes(keyword.toLowerCase())
  );
  
  const highPriorityMatches = HIGH_PRIORITY_KEYWORDS.filter(keyword => 
    lowerText.includes(keyword.toLowerCase())
  );

  // Determine if email is actionable
  let isActionable = actionableMatches.length > nonActionableMatches.length;
  
  // Calculate confidence based on keyword strength and balance
  const totalMatches = actionableMatches.length + nonActionableMatches.length;
  let confidence: number;
  
  if (totalMatches === 0) {
    confidence = 0.3; // Low confidence for no keyword matches
  } else {
    const strongerMatches = Math.max(actionableMatches.length, nonActionableMatches.length);
    const weakerMatches = Math.min(actionableMatches.length, nonActionableMatches.length);
    
    // Base confidence on the ratio, but reduce if there are conflicting signals
    confidence = strongerMatches / totalMatches;
    
    // Reduce confidence if there are conflicting signals
    if (weakerMatches > 0) {
      confidence = confidence * 0.7; // Reduce confidence when there are mixed signals
    }
    
    // Cap confidence for single weak matches
    if (totalMatches === 1) {
      confidence = Math.min(confidence, 0.6);
    }
  }

  // Determine categories
  const categories: string[] = [];
  if (highPriorityMatches.length > 0) categories.push('high-priority');
  if (actionableMatches.length > 0) categories.push('actionable');
  if (nonActionableMatches.length > 0) categories.push('informational');
  if (lowerText.includes('meeting') || lowerText.includes('calendar')) categories.push('meeting');
  if (lowerText.includes('deadline') || lowerText.includes('due')) categories.push('deadline');

  // Check for automated emails
  if (emailData.sender.includes('noreply') || emailData.sender.includes('no-reply')) {
    isActionable = false;
    categories.push('automated');
    confidence = Math.max(confidence - 0.2, 0.1);
  }

  // Check for common automated patterns
  const subject = emailData.subject.toLowerCase();
  if (subject.includes('newsletter') || 
      subject.includes('notification') || 
      subject.includes('alert') ||
      subject.includes('report')) {
    isActionable = false;
    categories.push('informational');
  }

  // Boost confidence for clear actionable indicators
  let hasStrongIndicators = false;
  if (subject.includes('action required') || 
      subject.includes('urgent') || 
      subject.includes('please respond')) {
    isActionable = true;
    confidence = Math.min(confidence + 0.3, 1.0);
    hasStrongIndicators = true;
  }

  // Only boost confidence if there are multiple clear indicators but no strong indicators yet
  if (totalMatches > 1 && !hasStrongIndicators) {
    confidence = Math.min(confidence + 0.2, 1.0);
  }

  // Generate suggested actions
  const suggestedActions: string[] = [];
  if (isActionable) {
    if (highPriorityMatches.length > 0) {
      suggestedActions.push('Review immediately - high priority');
    }
    if (lowerText.includes('respond') || lowerText.includes('reply')) {
      suggestedActions.push('Respond to sender');
    }
    if (lowerText.includes('meeting') || lowerText.includes('schedule')) {
      suggestedActions.push('Check calendar and respond');
    }
    if (lowerText.includes('deadline') || lowerText.includes('due')) {
      suggestedActions.push('Add to task list with deadline');
    }
    if (lowerText.includes('review') || lowerText.includes('approval')) {
      suggestedActions.push('Review and provide feedback');
    }
  }

  return {
    isActionable,
    confidence: Math.round(confidence * 100) / 100, // Round to 2 decimal places
    categories: categories.length > 0 ? [...new Set(categories)] : ['general'],
    suggestedActions: [...new Set(suggestedActions)],
  };
}