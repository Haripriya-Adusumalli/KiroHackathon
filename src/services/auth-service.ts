import { CognitoIdentityProviderClient, InitiateAuthCommand, RespondToAuthChallengeCommand, SignUpCommand, ConfirmSignUpCommand, ForgotPasswordCommand, ConfirmForgotPasswordCommand } from '@aws-sdk/client-cognito-identity-provider';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { defaultAWSConfig } from '../config/aws-config';

export interface AuthUser {
  userId: string;
  email: string;
  givenName: string;
  familyName: string;
  accessToken: string;
  idToken: string;
  refreshToken: string;
}

export interface SignUpRequest {
  email: string;
  password: string;
  givenName: string;
  familyName: string;
}

export interface SignInRequest {
  email: string;
  password: string;
}

export interface MicrosoftOAuthCredentials {
  clientId: string;
  clientSecret: string;
  tenantId: string;
}

export class AuthService {
  private cognitoClient: CognitoIdentityProviderClient;
  private secretsClient: SecretsManagerClient;

  constructor() {
    this.cognitoClient = new CognitoIdentityProviderClient({
      region: defaultAWSConfig.region,
    });
    this.secretsClient = new SecretsManagerClient({
      region: defaultAWSConfig.region,
    });
  }

  /**
   * Sign up a new user with email and password
   */
  async signUp(request: SignUpRequest): Promise<{ userSub: string }> {
    try {
      const command = new SignUpCommand({
        ClientId: defaultAWSConfig.userPoolClientId,
        Username: request.email,
        Password: request.password,
        UserAttributes: [
          {
            Name: 'email',
            Value: request.email,
          },
          {
            Name: 'given_name',
            Value: request.givenName,
          },
          {
            Name: 'family_name',
            Value: request.familyName,
          },
        ],
      });

      const response = await this.cognitoClient.send(command);
      
      if (!response.UserSub) {
        throw new Error('Failed to create user account');
      }

      return { userSub: response.UserSub };
    } catch (error) {
      console.error('Sign up error:', error);
      throw new Error(`Sign up failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Confirm user sign up with verification code
   */
  async confirmSignUp(email: string, confirmationCode: string): Promise<void> {
    try {
      const command = new ConfirmSignUpCommand({
        ClientId: defaultAWSConfig.userPoolClientId,
        Username: email,
        ConfirmationCode: confirmationCode,
      });

      await this.cognitoClient.send(command);
    } catch (error) {
      console.error('Confirm sign up error:', error);
      throw new Error(`Email confirmation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Sign in user with email and password
   */
  async signIn(request: SignInRequest): Promise<AuthUser> {
    try {
      const command = new InitiateAuthCommand({
        ClientId: defaultAWSConfig.userPoolClientId,
        AuthFlow: 'USER_SRP_AUTH',
        AuthParameters: {
          USERNAME: request.email,
          PASSWORD: request.password,
        },
      });

      const response = await this.cognitoClient.send(command);

      if (!response.AuthenticationResult) {
        throw new Error('Authentication failed');
      }

      const { AccessToken, IdToken, RefreshToken } = response.AuthenticationResult;

      if (!AccessToken || !IdToken || !RefreshToken) {
        throw new Error('Invalid authentication response');
      }

      // Decode ID token to get user information
      const idTokenPayload = this.decodeJWT(IdToken);
      
      return {
        userId: idTokenPayload.sub,
        email: idTokenPayload.email,
        givenName: idTokenPayload.given_name,
        familyName: idTokenPayload.family_name,
        accessToken: AccessToken,
        idToken: IdToken,
        refreshToken: RefreshToken,
      };
    } catch (error) {
      console.error('Sign in error:', error);
      throw new Error(`Sign in failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Refresh access token using refresh token
   */
  async refreshToken(refreshToken: string): Promise<{ accessToken: string; idToken: string }> {
    try {
      const command = new InitiateAuthCommand({
        ClientId: defaultAWSConfig.userPoolClientId,
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        AuthParameters: {
          REFRESH_TOKEN: refreshToken,
        },
      });

      const response = await this.cognitoClient.send(command);

      if (!response.AuthenticationResult?.AccessToken || !response.AuthenticationResult?.IdToken) {
        throw new Error('Token refresh failed');
      }

      return {
        accessToken: response.AuthenticationResult.AccessToken,
        idToken: response.AuthenticationResult.IdToken,
      };
    } catch (error) {
      console.error('Token refresh error:', error);
      throw new Error(`Token refresh failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Initiate password reset
   */
  async forgotPassword(email: string): Promise<void> {
    try {
      const command = new ForgotPasswordCommand({
        ClientId: defaultAWSConfig.userPoolClientId,
        Username: email,
      });

      await this.cognitoClient.send(command);
    } catch (error) {
      console.error('Forgot password error:', error);
      throw new Error(`Password reset failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Confirm password reset with verification code
   */
  async confirmForgotPassword(email: string, confirmationCode: string, newPassword: string): Promise<void> {
    try {
      const command = new ConfirmForgotPasswordCommand({
        ClientId: defaultAWSConfig.userPoolClientId,
        Username: email,
        ConfirmationCode: confirmationCode,
        Password: newPassword,
      });

      await this.cognitoClient.send(command);
    } catch (error) {
      console.error('Confirm forgot password error:', error);
      throw new Error(`Password reset confirmation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Get Microsoft OAuth credentials from AWS Secrets Manager
   */
  async getMicrosoftOAuthCredentials(): Promise<MicrosoftOAuthCredentials> {
    try {
      const command = new GetSecretValueCommand({
        SecretId: 'outlook-assistant/microsoft-oauth',
      });

      const response = await this.secretsClient.send(command);
      
      if (!response.SecretString) {
        throw new Error('Failed to retrieve Microsoft OAuth credentials');
      }

      const credentials = JSON.parse(response.SecretString);
      
      return {
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
        tenantId: credentials.tenantId,
      };
    } catch (error) {
      console.error('Get Microsoft OAuth credentials error:', error);
      throw new Error(`Failed to retrieve OAuth credentials: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Generate Microsoft OAuth authorization URL
   */
  async getMicrosoftAuthUrl(redirectUri: string, state?: string): Promise<string> {
    try {
      const credentials = await this.getMicrosoftOAuthCredentials();
      
      const params = new URLSearchParams({
        client_id: credentials.clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: 'openid profile email https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Calendars.ReadWrite',
        response_mode: 'query',
        ...(state && { state }),
      });

      return `https://login.microsoftonline.com/${credentials.tenantId}/oauth2/v2.0/authorize?${params.toString()}`;
    } catch (error) {
      console.error('Generate Microsoft auth URL error:', error);
      throw new Error(`Failed to generate authorization URL: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * Sign out user (client-side cleanup)
   */
  signOut(): void {
    // Clear local storage or session storage (browser only)
    if (typeof window !== 'undefined') {
      localStorage.removeItem('authUser');
      sessionStorage.removeItem('authUser');
    }
  }

  /**
   * Store authenticated user in local storage
   */
  storeAuthUser(user: AuthUser): void {
    if (typeof window !== 'undefined') {
      localStorage.setItem('authUser', JSON.stringify(user));
    }
  }

  /**
   * Get authenticated user from local storage
   */
  getStoredAuthUser(): AuthUser | null {
    if (typeof window === 'undefined') {
      return null;
    }
    
    try {
      const stored = localStorage.getItem('authUser');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  }

  /**
   * Check if user is authenticated
   */
  isAuthenticated(): boolean {
    const user = this.getStoredAuthUser();
    if (!user) return false;

    // Check if access token is expired (basic check)
    try {
      const tokenPayload = this.decodeJWT(user.accessToken);
      const now = Math.floor(Date.now() / 1000);
      return tokenPayload.exp > now;
    } catch {
      return false;
    }
  }

  /**
   * Decode JWT token (client-side only, for non-sensitive data)
   */
  private decodeJWT(token: string): any {
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(
        atob(base64)
          .split('')
          .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
          .join('')
      );
      return JSON.parse(jsonPayload);
    } catch (error) {
      throw new Error('Invalid JWT token');
    }
  }
}

// Export singleton instance
export const authService = new AuthService();