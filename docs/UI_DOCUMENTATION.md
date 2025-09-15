# Outlook Assistant - User Interface Documentation

## Overview

The Outlook Assistant is a comprehensive email management application that leverages AI to help users efficiently process, classify, and manage their Outlook emails. This document provides a detailed overview of all user interface screens and their functionality.

## Application Architecture

The application follows a single-page application (SPA) architecture built with React and Material-UI, featuring:
- Responsive design that adapts to desktop, tablet, and mobile devices
- Protected routes requiring authentication
- Consistent navigation and layout structure
- Real-time updates and status feedback

## Screen Inventory

### 1. Authentication Screens

#### Login Screen (`/login`)
**Purpose**: Primary entry point for user authentication and account management.

**Key Features**:
- **Dual Authentication Methods**:
  - Traditional email/password authentication
  - Microsoft OAuth integration ("Continue with Microsoft")
- **Account Management**:
  - Sign-in form for existing users
  - Sign-up form with first name, last name, email, and password fields
  - Toggle between sign-in and sign-up modes
- **Account Verification**:
  - Email confirmation flow for new registrations
  - Confirmation code input screen
  - Automatic redirect to dashboard after successful authentication

**Visual Design**:
- Clean, centered card layout on full-screen background
- Material-UI form components with validation
- Clear visual separation between authentication methods
- Responsive design for all screen sizes

**User Flow**:
```
Login Screen → [Authentication] → Dashboard
     ↓
Sign Up → Email Confirmation → Login → Dashboard
     ↓
Microsoft OAuth → Dashboard
```

### 2. Main Application Layout

Once authenticated, all screens share a consistent layout structure:

#### Navigation Components
- **Top App Bar**:
  - Application title: "Email Management"
  - User avatar with dropdown menu (Profile, Logout)
  - Mobile hamburger menu for drawer toggle
- **Side Navigation Drawer**:
  - Application branding: "Outlook Assistant"
  - Main navigation menu items
  - Responsive behavior (permanent on desktop, temporary on mobile)
  - 240px width on desktop

#### Main Content Area
- Full-height scrollable content area
- 24px padding on all sides
- Responsive width calculation accounting for drawer

### 3. Dashboard Screen (`/dashboard`)

**Purpose**: Central command center providing overview of email management status and recent activity.

#### Key Sections

**Statistics Cards (Top Row)**:
Four metric cards displaying:
1. **Actionable Emails**: Count of emails requiring user action
2. **Pending Deadlines**: Number of upcoming deadlines
3. **Follow-ups Due**: Count of emails needing follow-up
4. **Processed Today**: Daily processing statistics

Each card features:
- Large numeric display
- Descriptive title
- Relevant icon with color coding
- Responsive grid layout (4 columns on desktop, 2 on tablet, 1 on mobile)

**Recent Activity Panels (Bottom Row)**:

1. **Recent Actionable Emails Panel**:
   - List of latest emails requiring action
   - Each item shows: subject, sender, timestamp, priority chip
   - Priority color coding (urgent=red, high=orange, medium=blue)

2. **Upcoming Deadlines Panel**:
   - List of tasks with approaching deadlines
   - Each item shows: task description, deadline, priority chip
   - Urgency-based color coding

**Visual Elements**:
- Material-UI Card components for clean separation
- Chip components for priority/status indicators
- Consistent spacing and typography
- Icons from Material-UI icon set

### 4. Email Management Screen (`/emails`)

**Purpose**: Comprehensive interface for viewing, searching, and managing processed emails.

#### Search and Filter Controls

**Search Bar**:
- Full-width text input with search icon
- Real-time filtering across email subjects and senders
- Placeholder text: "Search emails..."

**Filter Dropdown**:
- Multi-option filter selection:
  - All Emails (default)
  - Actionable emails only
  - Non-Actionable emails only
  - Emails with deadlines
  - Emails needing follow-up

#### Email List Display

**Email Cards**:
Each email is displayed as a full-width card containing:
- **Header Section**:
  - Email subject (prominent typography)
  - Multiple status chips (classification, priority, special indicators)
- **Metadata Section**:
  - Sender email address
  - Timestamp (formatted for readability)
- **Content Section**:
  - AI-generated summary text
  - Key points extraction

**Status Indicators**:
- **Classification Chips**: "actionable" (blue) or "non-actionable" (gray)
- **Priority Chips**: urgent (red), high (orange), medium (blue), low (default)
- **Special Indicators**: "Deadline" (red), "Follow-up" (orange)

#### Pagination
- Material-UI Pagination component
- 10 emails per page
- Centered below email list
- Page number display and navigation controls

#### Empty State
- Centered message when no emails match search/filter criteria
- Clear typography indicating no results found

### 5. Settings Screen (`/settings`)

**Purpose**: Comprehensive configuration interface for all application preferences and integrations.

#### Notification Preferences Section

**Notification Channels**:
- **Email Notifications**: Toggle with test button
- **Web Push Notifications**: Toggle with test button and browser permission handling
- **SMS Notifications**: Toggle with test button and phone number requirement notice

**Notification Types**:
- Deadline Reminders
- Follow-up Reminders  
- Email Classification Complete
- External Response Needed

**Priority & Timing Controls**:
- **Minimum Priority Dropdown**: Low/Medium/High/Urgent Only
- **Quiet Hours Toggle**: Enable/disable do-not-disturb periods
- **Time Pickers**: Start and end times for quiet hours
- **Timezone Display**: Automatic timezone detection

#### Processing Settings Section

**Slider Controls** (with real-time value display):
- **Summary Threshold**: 100-1000 words
- **Classification Sensitivity**: 0-100%
- **Reminder Interval**: 12-168 hours
- **Follow-up Interval**: 24-168 hours

#### Account Integration Section

**Microsoft Outlook Connection**:
- Connection status display
- Microsoft icon and branding
- Connect/Disconnect button based on status
- Success alert when connected
- Account information display (username when connected)

#### Privacy & Security Section

**Privacy Controls**:
- Local Processing Only toggle
- Encrypt Local Storage toggle
- Data Retention period (1-365 days) number input

#### Save Functionality
- Prominent "Save Settings" button
- Real-time save status feedback (saving/saved/error)
- Success/error alert messages
- Automatic status reset after 3 seconds

### 6. System Test Screen (`/test`)

**Purpose**: Technical diagnostic interface for testing and validating system components.

#### Test Controls Panel

**System Testing**:
- **"Run All Tests" Button**: Comprehensive system check
- **Test Email Configuration**:
  - Editable subject field
  - Multi-line body text area
  - "Process Test Email" button for end-to-end testing

**Default Test Email**:
```
Subject: "Test Email - Please respond by Friday"
Body: "Hi there, I need your feedback on the project proposal. The deadline is this Friday at 5 PM. Please review the attached document and let me know your thoughts. This is urgent and requires immediate attention."
```

#### Test Results Panel

**Results Display**:
- Real-time status updates during test execution
- Status chips: Success (green), Error (red), Pending (orange)
- Detailed result messages
- Expandable sections for technical details

**Test Categories**:
1. AWS Connection verification
2. Email Classification testing
3. Email Summarization testing
4. Deadline Extraction testing
5. Follow-up Detection testing
6. Notification Service testing
7. User Management testing

#### Environment Information Section

**Configuration Display**:
- AWS Region information
- API endpoint status
- User authentication status
- Environment variable validation
- Demo mode indicators when backend unavailable

#### Demo Mode Features
- Fallback responses when backend services unavailable
- Realistic demo data for all test scenarios
- Clear indicators when running in demo mode
- Educational value showing expected functionality

### 7. User Profile Modal

**Trigger**: Accessible via avatar dropdown in top navigation bar

**Content**:
- User account information display
- Profile management options
- Modal overlay design with backdrop
- Close functionality

**Design**:
- Material-UI Modal component
- Centered positioning
- Responsive sizing
- Consistent with application theme

## Navigation Flow

```
Authentication Flow:
Login → Dashboard (default landing)

Main Navigation:
Dashboard ↔ Emails ↔ Settings ↔ System Test

Secondary Navigation:
Profile Modal (accessible from any authenticated screen)
Logout (returns to Login screen)
```

## Key UI/UX Features

### Responsive Design
- **Desktop**: Full sidebar navigation, multi-column layouts
- **Tablet**: Collapsible sidebar, adjusted grid layouts
- **Mobile**: Temporary drawer navigation, single-column layouts

### Material-UI Design System
- **Components**: Cards, Chips, Buttons, Form Controls, Navigation
- **Typography**: Consistent heading hierarchy and text styles
- **Color Scheme**: Primary blue theme with semantic color coding
- **Spacing**: 8px grid system for consistent layouts

### Interactive Elements
- **Loading States**: Circular progress indicators during async operations
- **Status Feedback**: Real-time updates for save operations and test results
- **Form Validation**: Input validation with error messages
- **Hover Effects**: Interactive feedback on clickable elements

### Accessibility Features
- **ARIA Labels**: Proper labeling for screen readers
- **Keyboard Navigation**: Full keyboard accessibility
- **Color Contrast**: WCAG compliant color combinations
- **Focus Management**: Visible focus indicators

### Error Handling
- **Error Boundaries**: React error boundaries for graceful failure handling
- **User Feedback**: Clear error messages and recovery suggestions
- **Fallback States**: Demo mode when backend services unavailable
- **Validation**: Form validation with helpful error messages

## AI-Powered Features Display

### Email Classification
- **Visual Indicators**: Color-coded chips for actionable vs informational
- **Confidence Scoring**: Percentage confidence in classification decisions
- **Reasoning Display**: Explanation of classification logic

### Smart Summarization
- **Key Points Extraction**: Bullet-point summaries of email content
- **Length Optimization**: Configurable summary length thresholds
- **Compression Ratios**: Display of original vs summary length

### Deadline Detection
- **Automatic Extraction**: AI identification of time-sensitive content
- **Visual Highlighting**: Special chips and indicators for deadlines
- **Urgency Assessment**: Priority scoring based on deadline proximity

### Follow-up Tracking
- **Intelligent Reminders**: AI-suggested follow-up timeframes
- **Status Tracking**: Visual indicators for pending responses
- **Action Suggestions**: Recommended next steps for each email

### Priority Assessment
- **AI-Driven Scoring**: Automatic priority assignment
- **Visual Hierarchy**: Color-coded priority levels throughout interface
- **Filtering Options**: Priority-based email filtering and sorting

## Technical Implementation Notes

### State Management
- React Context for authentication state
- Local component state for UI interactions
- Real-time updates using React hooks

### API Integration
- RESTful API client with error handling
- Fallback responses for offline/demo mode
- Loading states and progress indicators

### Performance Optimization
- Lazy loading for large email lists
- Pagination for improved performance
- Responsive image loading
- Component memoization where appropriate

### Security Considerations
- Protected routes requiring authentication
- Secure token handling
- Input sanitization and validation
- HTTPS enforcement

This documentation provides a comprehensive overview of the Outlook Assistant user interface, serving as a reference for developers, designers, and stakeholders involved in the project.