import { get, put, post } from '@aws-amplify/api';
import {
  getNotificationPreferences,
  updateNotificationPreferences,
  testNotification,
  convertToBackendFormat,
  convertFromBackendFormat,
} from '../notificationPreferences';

// Mock AWS Amplify API
jest.mock('aws-amplify', () => ({
  API: {
    get: jest.fn(),
    put: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
  },
}));

const mockAPI = API as jest.Mocked<typeof API>;

describe('Notification Preferences Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getNotificationPreferences', () => {
    it('should fetch notification preferences successfully', async () => {
      const mockPreferences = {
        emailNotifications: true,
        pushNotifications: false,
        smsNotifications: false,
        deadlineReminders: true,
        followUpReminders: true,
        classificationComplete: false,
        externalResponseNeeded: true,
        minNotificationPriority: 'medium',
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        quietHoursTimezone: 'UTC',
      };

      mockAPI.get.mockResolvedValue({ data: mockPreferences });

      const result = await getNotificationPreferences();

      expect(result.success).toBe(true);
      expect(result.data).toEqual(mockPreferences);
      expect(mockAPI.get).toHaveBeenCalledWith(
        'outlook-assistant-api',
        '/user/notification-preferences',
        {}
      );
    });

    it('should handle API errors', async () => {
      const error = new Error('API Error');
      mockAPI.get.mockRejectedValue(error);

      const result = await getNotificationPreferences();

      expect(result.success).toBe(false);
      expect(result.error).toBe('Failed to load notification preferences');
    });
  });

  describe('updateNotificationPreferences', () => {
    it('should update notification preferences successfully', async () => {
      const preferences = {
        emailNotifications: true,
        pushNotifications: true,
        smsNotifications: false,
        deadlineReminders: true,
        followUpReminders: true,
        classificationComplete: false,
        externalResponseNeeded: true,
        minNotificationPriority: 'high' as const,
        quietHoursEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        quietHoursTimezone: 'America/New_York',
      };

      mockAPI.put.mockResolvedValue({ data: preferences });

      const result = await updateNotificationPreferences(preferences);

      expect(result.success).toBe(true);
      expect(result.data).toEqual(preferences);
      expect(mockAPI.put).toHaveBeenCalledWith(
        'outlook-assistant-api',
        '/user/notification-preferences',
        { body: preferences }
      );
    });

    it('should handle update errors', async () => {
      const preferences = {
        emailNotifications: true,
        pushNotifications: false,
        smsNotifications: false,
        deadlineReminders: true,
        followUpReminders: true,
        classificationComplete: false,
        externalResponseNeeded: true,
        minNotificationPriority: 'medium' as const,
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        quietHoursTimezone: 'UTC',
      };

      const error = new Error('Update failed');
      mockAPI.put.mockRejectedValue(error);

      const result = await updateNotificationPreferences(preferences);

      expect(result.success).toBe(false);
      expect(result.error).toBe('Failed to save notification preferences');
    });
  });

  describe('testNotification', () => {
    it('should send test notification successfully', async () => {
      mockAPI.post.mockResolvedValue({});

      const result = await testNotification('email', 'deadline_reminder');

      expect(result.success).toBe(true);
      expect(mockAPI.post).toHaveBeenCalledWith(
        'outlook-assistant-api',
        '/user/test-notification',
        { body: { channel: 'email', type: 'deadline_reminder' } }
      );
    });

    it('should handle test notification errors', async () => {
      const error = new Error('Test failed');
      mockAPI.post.mockRejectedValue(error);

      const result = await testNotification('push', 'follow_up_reminder');

      expect(result.success).toBe(false);
      expect(result.error).toBe('Failed to send test notification');
    });
  });

  describe('convertToBackendFormat', () => {
    it('should convert frontend preferences to backend format', () => {
      const frontendPrefs = {
        emailNotifications: true,
        pushNotifications: false,
        smsNotifications: true,
        deadlineReminders: true,
        followUpReminders: false,
        classificationComplete: true,
        externalResponseNeeded: false,
        minNotificationPriority: 'high',
        quietHoursEnabled: true,
        quietHoursStart: '23:00',
        quietHoursEnd: '07:00',
        quietHoursTimezone: 'America/Los_Angeles',
      };

      const result = convertToBackendFormat(frontendPrefs);

      expect(result).toEqual({
        emailNotifications: true,
        pushNotifications: false,
        smsNotifications: true,
        deadlineReminders: true,
        followUpReminders: false,
        classificationComplete: true,
        externalResponseNeeded: false,
        minNotificationPriority: 'high',
        quietHoursEnabled: true,
        quietHoursStart: '23:00',
        quietHoursEnd: '07:00',
        quietHoursTimezone: 'America/Los_Angeles',
      });
    });
  });

  describe('convertFromBackendFormat', () => {
    it('should convert backend preferences to frontend format', () => {
      const backendPrefs = {
        emailNotifications: false,
        pushNotifications: true,
        smsNotifications: false,
        deadlineReminders: false,
        followUpReminders: true,
        classificationComplete: false,
        externalResponseNeeded: true,
        minNotificationPriority: 'urgent' as const,
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        quietHoursTimezone: 'UTC',
      };

      const result = convertFromBackendFormat(backendPrefs);

      expect(result).toEqual({
        emailNotifications: false,
        pushNotifications: true,
        smsNotifications: false,
        deadlineReminders: false,
        followUpReminders: true,
        classificationComplete: false,
        externalResponseNeeded: true,
        minNotificationPriority: 'urgent',
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '08:00',
        quietHoursTimezone: 'UTC',
      });
    });
  });
});