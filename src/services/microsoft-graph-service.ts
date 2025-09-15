import { authService, MicrosoftOAuthCredentials } from './auth-service';

export interface OutlookEmail {
  id: string;
  subject: string;
  bodyPreview: string;
  body: {
    contentType: string;
    content: string;
  };
  from: {
    emailAddress: {
      name: string;
      address: string;
    };
  };
  toRecipients: Array<{
    emailAddress: {
      name: string;
      address: string;
    };
  }>;
  receivedDateTime: string;
  hasAttachments: boolean;
  importance: string;
  isRead: boolean;
  webLink: string;
}

export interface OutlookAttachment {
  id: string;
  name: string;
  contentType: string;
  size: number;
  isInline: boolean;
  contentBytes?: string;
}

export interface CalendarEvent {
  id: string;
  subject: string;
  start: {
    dateTime: string;
    timeZone: string;
  };
  end: {
    dateTime: string;
    timeZone: string;
  };
  location?: {
    displayName: string;
  };
  body: {
    contentType: string;
    content: string;
  };
}

export class MicrosoftGraphService {
  private baseUrl = 'https://graph.microsoft.com/v1.0';
  private accessToken: string | null = null;

  /**
   * Set access token for Microsoft Graph API calls
   */
  setAccessToken(token: string): void {
    this.accessToken = token;
  }

  /**
   * Exchange authorization code for access token
   */
  async exchangeCodeForToken(code: string, redirectUri: string): Promise<{ accessToken: string; refreshToken: string }> {
    try {
      const credentials = await authService.getMicrosoftOAuthCredentials();
      
      const response = await fetch(`https://login.microsoftonline.com/${credentials.tenantId}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          code,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          scope: 'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Calendars.ReadWrite',
        }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Token exchange failed: ${error}`);
      }

      const data = await response.json() as any;
      
      return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
      };
    } catch (error) {
      console.error('Token exchange error:', error);
      throw new Error(`Failed to exchange code for token: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Refresh Microsoft Graph access token
   */
  async refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
    try {
      const credentials = await authService.getMicrosoftOAuthCredentials();
      
      const response = await fetch(`https://login.microsoftonline.com/${credentials.tenantId}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
          scope: 'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Calendars.ReadWrite',
        }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Token refresh failed: ${error}`);
      }

      const data = await response.json() as any;
      
      return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || refreshToken, // Some responses don't include new refresh token
      };
    } catch (error) {
      console.error('Token refresh error:', error);
      throw new Error(`Failed to refresh access token: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get user's emails from Outlook
   */
  async getEmails(top: number = 50, skip: number = 0): Promise<OutlookEmail[]> {
    try {
      if (!this.accessToken) {
        throw new Error('Access token not set');
      }

      const response = await fetch(
        `${this.baseUrl}/me/messages?$top=${top}&$skip=${skip}&$orderby=receivedDateTime desc`,
        {
          headers: {
            'Authorization': `Bearer ${this.accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to fetch emails: ${error}`);
      }

      const data = await response.json() as any;
      return data.value || [];
    } catch (error) {
      console.error('Get emails error:', error);
      throw new Error(`Failed to retrieve emails: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get specific email by ID
   */
  async getEmail(emailId: string): Promise<OutlookEmail> {
    try {
      if (!this.accessToken) {
        throw new Error('Access token not set');
      }

      const response = await fetch(`${this.baseUrl}/me/messages/${emailId}`, {
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to fetch email: ${error}`);
      }

      return await response.json() as OutlookEmail;
    } catch (error) {
      console.error('Get email error:', error);
      throw new Error(`Failed to retrieve email: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get email attachments
   */
  async getEmailAttachments(emailId: string): Promise<OutlookAttachment[]> {
    try {
      if (!this.accessToken) {
        throw new Error('Access token not set');
      }

      const response = await fetch(`${this.baseUrl}/me/messages/${emailId}/attachments`, {
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to fetch attachments: ${error}`);
      }

      const data = await response.json() as any;
      return data.value || [];
    } catch (error) {
      console.error('Get attachments error:', error);
      throw new Error(`Failed to retrieve attachments: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Mark email as read
   */
  async markEmailAsRead(emailId: string): Promise<void> {
    try {
      if (!this.accessToken) {
        throw new Error('Access token not set');
      }

      const response = await fetch(`${this.baseUrl}/me/messages/${emailId}`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          isRead: true,
        }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to mark email as read: ${error}`);
      }
    } catch (error) {
      console.error('Mark email as read error:', error);
      throw new Error(`Failed to mark email as read: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Create calendar event
   */
  async createCalendarEvent(event: Omit<CalendarEvent, 'id'>): Promise<CalendarEvent> {
    try {
      if (!this.accessToken) {
        throw new Error('Access token not set');
      }

      const response = await fetch(`${this.baseUrl}/me/events`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(event),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to create calendar event: ${error}`);
      }

      return await response.json() as CalendarEvent;
    } catch (error) {
      console.error('Create calendar event error:', error);
      throw new Error(`Failed to create calendar event: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get user's calendar events
   */
  async getCalendarEvents(startTime?: string, endTime?: string): Promise<CalendarEvent[]> {
    try {
      if (!this.accessToken) {
        throw new Error('Access token not set');
      }

      let url = `${this.baseUrl}/me/events?$orderby=start/dateTime`;
      
      if (startTime && endTime) {
        url += `&$filter=start/dateTime ge '${startTime}' and end/dateTime le '${endTime}'`;
      }

      const response = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to fetch calendar events: ${error}`);
      }

      const data = await response.json() as any;
      return data.value || [];
    } catch (error) {
      console.error('Get calendar events error:', error);
      throw new Error(`Failed to retrieve calendar events: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get user profile information
   */
  async getUserProfile(): Promise<{ displayName: string; mail: string; userPrincipalName: string }> {
    try {
      if (!this.accessToken) {
        throw new Error('Access token not set');
      }

      const response = await fetch(`${this.baseUrl}/me`, {
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to fetch user profile: ${error}`);
      }

      return await response.json() as { displayName: string; mail: string; userPrincipalName: string };
    } catch (error) {
      console.error('Get user profile error:', error);
      throw new Error(`Failed to retrieve user profile: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}

// Export singleton instance
export const microsoftGraphService = new MicrosoftGraphService();