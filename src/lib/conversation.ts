import { TimeParser, ParsedTimePreference } from './timeParser';

export interface ConversationState {
  sessionId: string;
  step: 'initial' | 'gathering_info' | 'confirming_details' | 'scheduling' | 'completed' | 'cancelling' | 'rescheduling' | 'checking_calendar';
  meetingDetails: {
    duration?: number; // minutes
    timePreference?: ParsedTimePreference;
    timePreferenceString?: string; // Original user input for calendar API
    attendees?: string[];
    title?: string;
    description?: string;
    selectedSlot?: {
      start: string;
      end: string;
      formatted: string;
    };
  };
  availableSlots?: Array<{
    start: string;
    end: string;
    formatted: string;
  }>;
  conversationHistory: Array<{
    role: 'user' | 'assistant';
    content: string;
    timestamp: Date;
  }>;
  missingInfo: string[];
  lastAction?: string;
}

export class ConversationManager {
  private static sessions = new Map<string, ConversationState>();

  static createSession(sessionId?: string): string {
    const id = sessionId || this.generateSessionId();

    const initialState: ConversationState = {
      sessionId: id,
      step: 'initial',
      meetingDetails: {},
      conversationHistory: [],
      missingInfo: [],
    };

    this.sessions.set(id, initialState);
    return id;
  }

  static getSession(sessionId: string): ConversationState | undefined {
    return this.sessions.get(sessionId);
  }

  static updateSession(sessionId: string, updates: Partial<ConversationState>): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      // Deep merge for nested objects like meetingDetails
      if (updates.meetingDetails) {
        session.meetingDetails = { ...session.meetingDetails, ...updates.meetingDetails };
      }
      if (updates.missingInfo !== undefined) {
        session.missingInfo = updates.missingInfo;
      }
      if (updates.step !== undefined) {
        session.step = updates.step;
      }
      if (updates.availableSlots !== undefined) {
        session.availableSlots = updates.availableSlots;
      }
      if (updates.conversationHistory !== undefined) {
        session.conversationHistory = updates.conversationHistory;
      }
      this.sessions.set(sessionId, session);
    }
  }

  static addMessage(sessionId: string, role: 'user' | 'assistant', content: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.conversationHistory.push({
        role,
        content,
        timestamp: new Date()
      });
      this.sessions.set(sessionId, session);
    }
  }

  static analyzeUserInput(sessionId: string, userInput: string): {
    intent: 'schedule_meeting' | 'provide_duration' | 'provide_time' | 'confirm_slot' | 'confirm_details' | 'modify_request' | 'cancel_meeting' | 'reschedule_meeting' | 'check_calendar' | 'follow_up' | 'other';
    extractedInfo: Partial<ConversationState['meetingDetails']>;
    missingInfo: string[];
    suggestedResponse: string;
    nextStep: ConversationState['step'];
  } {
    const session = this.getSession(sessionId);
    if (!session) {
      throw new Error('Session not found');
    }

    const lowercaseInput = userInput.toLowerCase().trim();
    let intent: any = 'other';
    let extractedInfo: any = {};
    let missingInfo: string[] = [];
    let suggestedResponse = '';
    let nextStep: ConversationState['step'] = session.step;

    // Detect intent based on conversation state and input
    console.log(`[DEBUG] Current step: ${session.step}, Input: "${userInput}", Available slots: ${session.availableSlots?.length || 0}`);
    console.log('🤔 Intent detection check:', {
      isSchedulingRequest: this.isSchedulingRequest(lowercaseInput),
      isDurationProvided: this.isDurationProvided(lowercaseInput),
      isTimePreferenceProvided: this.isTimePreferenceProvided(lowercaseInput),
      lowercaseInput
    });

    // When we're in confirming_details state, handle confirmation responses
    if (session.step === 'confirming_details') {
      if (session.availableSlots && session.availableSlots.length > 0) {
        // We have slots, so this is slot selection
        const slotIndex = this.extractSlotSelection(userInput, session.availableSlots);
        if (slotIndex >= 0) {
          intent = 'confirm_slot';
        } else if (this.isConfirmation(lowercaseInput)) {
          intent = 'confirm_slot';
        } else if (this.isModificationRequest(lowercaseInput) || this.isTimePreferenceProvided(lowercaseInput)) {
          intent = 'modify_request';
        }
      } else {
        // We don't have slots yet, so this is basic detail confirmation
        if (this.isConfirmation(lowercaseInput)) {
          intent = 'confirm_details';
        } else if (this.isRejection(lowercaseInput)) {
          intent = 'confirm_details';
        } else if (this.isModificationRequest(lowercaseInput) || this.isTimePreferenceProvided(lowercaseInput)) {
          intent = 'modify_request';
        }
      }
    }

    // Fallback to other intents if not confirmed slot selection
    if (intent === 'other') {
      // Check for cancellation requests first (highest priority)
      if (this.isCancellationRequest(lowercaseInput)) {
        intent = 'cancel_meeting';
      } else if (this.isRescheduleRequest(lowercaseInput)) {
        intent = 'reschedule_meeting';
      } else if (this.isCalendarCheckRequest(lowercaseInput)) {
        intent = 'check_calendar';
      } else if (this.isModificationRequest(lowercaseInput) || this.isTimePreferenceProvided(lowercaseInput)) {
        intent = 'modify_request';
      } else if (this.isFollowUpQuestion(lowercaseInput)) {
        intent = 'follow_up';
      } else if (this.isSchedulingRequest(lowercaseInput)) {
        intent = 'schedule_meeting';
        console.log('🎯 Detected as scheduling request:', lowercaseInput);
      } else if (this.isDurationProvided(lowercaseInput)) {
        intent = 'provide_duration';
      } else if (this.isTimePreferenceProvided(lowercaseInput)) {
        intent = 'provide_time';
      }
    }

    console.log('✅ Final detected intent:', intent);

    // Extract information based on intent
    switch (intent) {
      case 'schedule_meeting':
        extractedInfo = this.extractMeetingInfo(userInput);
        console.log('📋 Extracted info:', extractedInfo);

        // Check if this is a complete deadline-based request
        const isDeadlineRequest = this.isDeadlineBasedRequest(userInput);
        console.log('🔍 Deadline request detection:', { isDeadlineRequest, userInput });

        if (isDeadlineRequest && extractedInfo.duration && extractedInfo.timePreference) {
          // Complete deadline request - go straight to scheduling
          nextStep = 'scheduling';
          const dayMatch = userInput.match(/\bon\s+([a-zA-Z]+)/i);
          const timeMatch = userInput.match(/(\d+)\s*(AM|PM|am|pm)/i);
          const dayName = dayMatch ? dayMatch[1] : 'that day';
          const timeStr = timeMatch ? `${timeMatch[1]} ${timeMatch[2].toUpperCase()}` : 'your scheduled time';
          suggestedResponse = `I understand you need a ${extractedInfo.duration}-minute meeting before your flight that leaves on ${dayName} at ${timeStr}. Let me find available slots for you.`;
        } else if (!session.meetingDetails.duration && !extractedInfo.duration) {
          // Standard step-by-step flow
          nextStep = 'gathering_info';
          missingInfo = ['duration'];
          suggestedResponse = "Okay! How long should the meeting be?";
        } else if (!session.meetingDetails.timePreference && !extractedInfo.timePreference) {
          nextStep = 'gathering_info';
          missingInfo = ['time_preference'];
          suggestedResponse = "Got it. I'm checking for " + (extractedInfo.duration || session.meetingDetails.duration) + "-minute slots. Do you have a preferred day or time?";
        } else {
          nextStep = 'scheduling';
          suggestedResponse = "Perfect! I have all the details I need. Let me check your calendar for available time slots.";
        }
        break;

      case 'provide_duration':
        const parsedDuration = TimeParser.parse(userInput);
        if (parsedDuration.duration) {
          extractedInfo.duration = parsedDuration.duration;

          // Check if we still need time preference
          if (!session.meetingDetails.timePreference) {
            nextStep = 'gathering_info';
            missingInfo = ['time_preference'];
            suggestedResponse = "Got it. I'm checking for " + parsedDuration.duration + "-minute slots. Do you have a preferred day or time?";
          } else {
            nextStep = 'scheduling';
            suggestedResponse = "Perfect! I have everything I need. Let me find the best available time slots for you.";
          }
        } else {
          // Fallback if no duration was parsed
          nextStep = 'gathering_info';
          missingInfo = ['duration'];
          suggestedResponse = "I didn't catch the duration. Could you tell me how long the meeting should be? For example, 30 minutes or 1 hour.";
        }
        break;

      case 'provide_time':
        const timePreference = TimeParser.parse(userInput);
        extractedInfo.timePreference = timePreference;
        extractedInfo.timePreferenceString = userInput;

        // Check if we have all required info (duration and time)
        const currentDuration = session.meetingDetails.duration || extractedInfo.duration;
        if (currentDuration) {
          nextStep = 'scheduling';
          suggestedResponse = "Excellent! Let me check your calendar and find the best available times.";
        } else {
          // This shouldn't happen in our step-by-step flow, but just in case
          nextStep = 'gathering_info';
          missingInfo = ['duration'];
          suggestedResponse = "I have your time preference. How long should the meeting be?";
        }
        break;

      case 'confirm_slot':
        if (session.availableSlots && session.availableSlots.length > 0) {
          const slotIndex = this.extractSlotSelection(userInput, session.availableSlots);
          console.log(`[DEBUG] Slot selection - Input: "${userInput}", Index: ${slotIndex}`);
          if (slotIndex >= 0) {
            extractedInfo.selectedSlot = session.availableSlots[slotIndex];
            nextStep = 'completed';
            suggestedResponse = `Perfect! I'll schedule your meeting for ${extractedInfo.selectedSlot.formatted}. The meeting has been added to your calendar.`;
          } else {
            // If we can't extract a specific slot but they seem to be confirming
            if (this.isConfirmation(userInput)) {
              // Don't auto-select! Ask for clarification instead
              const slotOptions = session.availableSlots.map((slot, index) => 
                `${index + 1}. ${slot.formatted}`
              ).join('\n');
              suggestedResponse = `I want to make sure I get the right time for you. Here are your options:\n\n${slotOptions}\n\nWhich one works best? You can say "first", "second", or mention a specific time.`;
              nextStep = 'confirming_details';
            } else {
              // Provide clearer guidance on how to select a slot
              const slotOptions = session.availableSlots.map((slot, index) => 
                `${index + 1}. ${slot.formatted}`
              ).join('\n');
              suggestedResponse = `I didn't catch which time you prefer. Here are your options again:\n\n${slotOptions}\n\nYou can say "first", "second", "third", or mention a specific time like "9 AM".`;
            }
          }
        } else {
          suggestedResponse = "I don't have any available slots to confirm. Let me find some new options for you.";
          nextStep = 'scheduling';
        }
        break;

      case 'confirm_details':
        // Handle yes/no responses to confirmation
        if (this.isConfirmation(lowercaseInput)) {
          // User confirmed, go to scheduling
          nextStep = 'scheduling';
          suggestedResponse = "Great! Let me check your calendar for available time slots.";
        } else if (this.isRejection(lowercaseInput)) {
          // User said no, ask what to change
          nextStep = 'gathering_info';
          suggestedResponse = "What would you like to change?";
        } else {
          suggestedResponse = "Please say yes to confirm or no to make changes.";
        }
        break;

      case 'modify_request':
        // Handle modifications to existing request
        const modifications = this.extractMeetingInfo(userInput);
        extractedInfo = modifications;
        
        // Merge with existing meeting details and return the merged details
        const updatedDetails = { ...session.meetingDetails, ...extractedInfo };
        extractedInfo = updatedDetails; // Return merged details instead of just modifications
        
        missingInfo = this.determineMissingInfo(updatedDetails);
        
        // Determine next step based on current state and what was modified
        if (session.step === 'confirming_details' && session.availableSlots) {
          // User is modifying time preference while viewing slots - go back to scheduling
          nextStep = 'scheduling';
          suggestedResponse = "I've updated your time preference. Let me find new options that match your requirements.";
        } else if (missingInfo.length > 0) {
          nextStep = 'gathering_info';
          suggestedResponse = "I've updated your preferences. " + this.generateMissingInfoQuestion(missingInfo[0]);
        } else {
          nextStep = 'scheduling';
          suggestedResponse = "Perfect! I've updated your preferences. Let me find the best available time slots for you.";
        }
        break;

      case 'follow_up':
        // Handle follow-up questions without changing the conversation state
        nextStep = session.step; // Keep current step
        suggestedResponse = this.generateFollowUpResponse(userInput, session);
        break;

      case 'cancel_meeting':
        // Handle meeting cancellation requests
        nextStep = 'cancelling';
        suggestedResponse = this.generateCancellationResponse(userInput, session);
        break;

      case 'reschedule_meeting':
        // Handle meeting rescheduling requests
        nextStep = 'rescheduling';
        suggestedResponse = this.generateRescheduleResponse(userInput, session);
        break;

      case 'check_calendar':
        // Handle calendar check requests
        nextStep = 'checking_calendar';
        suggestedResponse = this.generateCalendarCheckResponse(userInput, session);
        break;

      default:
        const defaultResponses = [
          "I'm here to help you schedule a meeting! Could you tell me what kind of meeting you'd like to set up?",
          "I'd be happy to help you find a meeting time. What type of meeting are you looking to schedule?",
          "Let's get your meeting scheduled! What kind of meeting would you like to arrange?"
        ];
        suggestedResponse = defaultResponses[Math.floor(Math.random() * defaultResponses.length)];
    }

    return {
      intent,
      extractedInfo,
      missingInfo,
      suggestedResponse,
      nextStep
    };
  }

  private static isSchedulingRequest(input: string): boolean {
    const patterns = [
      /\b(?:schedule|book|set up|arrange|plan)\s+(?:a\s+)?meeting\b/i,
      /\b(?:i\s+)?need\s+(?:to\s+)?meet\b/i, // Fixed: added optional "i" at the beginning
      /\blet'?s\s+meet\b/i,
      /\bfind\s+(?:a\s+)?time\b/i,
      /\b(?:can you|could you)\s+(?:help\s+)?(?:me\s+)?(?:schedule|book|arrange)\b/i,
      /\b(?:i\s+)?(?:want|need|would like)\s+(?:to\s+)?(?:schedule|book|arrange|set up)\b/i,
      /\b(?:meeting|appointment|call|session)\s+(?:scheduling|booking|arrangement)\b/i,
      // Add specific deadline-based patterns
      /\bmeet\s+for\s+\d+\s*(?:minutes?|hours?)\s+(?:sometime\s+)?before\b/i,
      /\bneed\s+to\s+meet\s+for\s+\d+\s*(?:minutes?|hours?)\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static isDurationProvided(input: string): boolean {
    return TimeParser.parse(input).duration !== undefined;
  }

  private static isTimePreferenceProvided(input: string): boolean {
    const parsed = TimeParser.parse(input);
    return parsed.startDate !== undefined || parsed.timeOfDay !== undefined;
  }

  private static isRejection(input: string): boolean {
    const patterns = [
      /\b(?:no|nope|nah|not correct|wrong|incorrect|that's not right|that's wrong|change|modify|different)\b/i,
      /\b(?:that's not|that is not|it's not|it is not)\b/i,
      /\b(?:I meant|I want|I need)\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static isConfirmation(input: string): boolean {
    const patterns = [
      /\b(?:yes|yeah|yep|ok|okay|sure|sounds good|perfect|great|good|fine|works|excellent|awesome|fantastic)\b/i,
      /\b(?:first|second|third|1st|2nd|3rd|option \d+)\b/i,
      /\b(?:that works|that's good|looks good|i'll take|book it|schedule it|confirm|proceed)\b/i,
      /\b(?:the first|the second|the third)\b/i,
      /\b(?:9 am|11 am|1 pm|morning|afternoon|evening)\b/i,
      /\b(?:let's go|go ahead|do it|make it|set it)\b/i,
      /\b(?:i'll take|i want|i choose|i pick)\b/i,
      /\b(?:that one|this one|the first option|the second option)\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static isFollowUpQuestion(input: string): boolean {
    const patterns = [
      /\b(?:what|when|where|how|why|which|who)\b/i,
      /\b(?:can you|could you|would you|will you)\b/i,
      /\b(?:tell me|show me|explain|describe)\b/i,
      /\b(?:is there|are there|do you have|does it)\b/i,
      /\b(?:what about|how about|what if)\b/i,
      /\b(?:i need|i want|i'd like)\s+(?:to know|to understand|more information)\b/i,
      /\b(?:clarify|explain|help me understand)\b/i,
      /\b(?:what time|when is|where is)\s+(?:my|the)\s+(?:meeting|appointment|call|session)\b/i,
      /\b(?:do i have|are there|is there)\s+(?:any\s+)?(?:meetings|appointments|calls|sessions)\b/i,
      /\b(?:my\s+)?(?:schedule|calendar|agenda)\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static isCancellationRequest(input: string): boolean {
    const patterns = [
      /\b(?:cancel|delete|remove|stop)\s+(?:my\s+)?(?:meeting|appointment|call|session)\b/i,
      /\b(?:i\s+)?(?:want|need|would like)\s+(?:to\s+)?(?:cancel|delete|remove|stop)\b/i,
      /\b(?:don'?t|do not)\s+(?:want|need)\s+(?:this\s+)?(?:meeting|appointment|call|session)\b/i,
      /\b(?:forget|ignore|skip)\s+(?:the\s+)?(?:meeting|appointment|call|session)\b/i,
      /\b(?:no longer|not\s+)?(?:need|want)\s+(?:this\s+)?(?:meeting|appointment|call|session)\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static isRescheduleRequest(input: string): boolean {
    const patterns = [
      /\b(?:reschedule|move|change|postpone|delay)\s+(?:my\s+)?(?:meeting|appointment|call|session)\b/i,
      /\b(?:i\s+)?(?:want|need|would like)\s+(?:to\s+)?(?:reschedule|move|change|postpone|delay)\b/i,
      /\b(?:different\s+)?(?:time|day|date)\s+(?:for\s+)?(?:my\s+)?(?:meeting|appointment|call|session)\b/i,
      /\b(?:can we|could we)\s+(?:move|change|reschedule)\b/i,
      /\b(?:instead\s+of|rather than)\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static isCalendarCheckRequest(input: string): boolean {
    const patterns = [
      /\b(?:what|show|tell me)\s+(?:meetings|appointments|calls|sessions)\s+(?:do i have|are scheduled|are planned)\b/i,
      /\b(?:my\s+)?(?:schedule|calendar|agenda)\s+(?:for|on|tomorrow|today|this week|next week)\b/i,
      /\b(?:do i have|are there|is there)\s+(?:any\s+)?(?:meetings|appointments|calls|sessions)\b/i,
      /\b(?:when|what time)\s+(?:do i have|are my)\s+(?:meetings|appointments|calls|sessions)\b/i,
      /\b(?:check|look at|view)\s+(?:my\s+)?(?:schedule|calendar|agenda)\b/i,
      /\b(?:free|available|open)\s+(?:time|slots|periods)\b/i,
      /\b(?:busy|booked|scheduled)\s+(?:times|periods|slots)\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static isModificationRequest(input: string): boolean {
    const patterns = [
      /\b(?:actually|wait|change|different|instead|rather)\b/i,
      /\b(?:not|don't want|can't do)\b/i,
      /\b(?:something else|another time)\b/i,
      /\b(?:i want|i need|i prefer|i'd like)\b/i,
      /\b(?:on friday|on monday|on tuesday|on wednesday|on thursday|on saturday|on sunday)\b/i,
      /\b(?:friday|monday|tuesday|wednesday|thursday|saturday|sunday)\b/i,
      /\b(?:morning|afternoon|evening)\b/i,
      /\b(?:before|after)\b/i,
      // Add duration change patterns
      /\b(?:we'll need|need it for|make it|change it to|extend to|full|whole)\s+(?:a\s+)?(?:full\s+)?(?:hour|minutes?)\b/i,
      /\b(?:longer|shorter|more time|less time)\b/i,
      /\b(?:\d+\s*(?:minutes?|hrs?|hours?))\b/i
    ];
    return patterns.some(pattern => pattern.test(input));
  }

  private static generateFollowUpResponse(input: string, session: ConversationState): string {
    const lowercaseInput = input.toLowerCase();
    
    // Handle common follow-up questions
    if (lowercaseInput.includes('what') && lowercaseInput.includes('available')) {
      if (session.availableSlots && session.availableSlots.length > 0) {
        const slotOptions = session.availableSlots.map((slot, index) => 
          `${index + 1}. ${slot.formatted}`
        ).join('\n');
        return `Here are your available options:\n\n${slotOptions}`;
      } else {
        return "I don't have any available slots yet. Let me find some options for you.";
      }
    }
    
    if (lowercaseInput.includes('when') || lowercaseInput.includes('time')) {
      if (session.meetingDetails.timePreference) {
        const timePref = session.meetingDetails.timePreference;
        if (timePref.startDate) {
          return `You requested a meeting on ${timePref.startDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}.`;
        } else if (timePref.timeOfDay) {
          return `You requested a meeting in the ${timePref.timeOfDay}.`;
        }
      }
      return "I'm still gathering information about your preferred time. What day and time would work best for you?";
    }
    
    if (lowercaseInput.includes('how long') || lowercaseInput.includes('duration')) {
      if (session.meetingDetails.duration) {
        return `The meeting is scheduled for ${session.meetingDetails.duration} minutes.`;
      }
      return "I'm still gathering information about the meeting duration. How long should the meeting be?";
    }
    
    if (lowercaseInput.includes('what') && lowercaseInput.includes('meeting')) {
      if (session.meetingDetails.title) {
        return `This is for a ${session.meetingDetails.title} meeting.`;
      }
      return "I'm helping you schedule a meeting. What type of meeting would you like to set up?";
    }
    
    // Default follow-up response
    return "I'm here to help! Could you be more specific about what you'd like to know?";
  }

  private static generateCancellationResponse(input: string, session: ConversationState): string {
    const responses = [
      "I understand you'd like to cancel your meeting. To help you with this, I'll need to know which meeting you'd like to cancel. Do you have a specific meeting in mind?",
      "I can help you cancel a meeting. Could you tell me which meeting you'd like to cancel?",
      "Sure, I can help you cancel a meeting. Which meeting would you like to cancel?"
    ];
    return responses[Math.floor(Math.random() * responses.length)];
  }

  private static generateRescheduleResponse(input: string, session: ConversationState): string {
    const responses = [
      "I can help you reschedule your meeting. What new time would work better for you?",
      "Let's find a new time for your meeting. When would you prefer to reschedule it?",
      "I'll help you reschedule your meeting. What day and time would work better?"
    ];
    return responses[Math.floor(Math.random() * responses.length)];
  }

  private static generateCalendarCheckResponse(input: string, session: ConversationState): string {
    const responses = [
      "I can check your calendar for you. What time period would you like me to look at? For example, today, tomorrow, or this week?",
      "I'd be happy to check your schedule. What day or time period are you interested in?",
      "Let me check your calendar. What specific time period would you like me to look at?"
    ];
    return responses[Math.floor(Math.random() * responses.length)];
  }

  private static extractMeetingInfo(input: string): Partial<ConversationState['meetingDetails']> {
    const info: any = {};

    // Extract duration
    const parsed = TimeParser.parse(input);
    if (parsed.duration) {
      info.duration = parsed.duration;
    } else {
      // Fallback: look for duration patterns manually
      const durationMatch = input.match(/(\d+)\s*minute/i);
      if (durationMatch) {
        info.duration = parseInt(durationMatch[1]);
      }
    }
    if (parsed.startDate || parsed.timeOfDay) {
      info.timePreference = parsed;
      info.timePreferenceString = input; // Store original input for calendar API
    }
    
    // Always set timePreferenceString if input contains day names or time references
    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const hasDay = dayNames.some(day => input.toLowerCase().includes(day));
    const hasTimeReference = /\b(?:tomorrow|next week|morning|afternoon|evening|before|after)\b/i.test(input);
    
    if (hasDay || hasTimeReference) {
      info.timePreferenceString = input;
    }

    // Extract meeting title/type
    const titlePatterns = [
      /(?:for\s+(?:a\s+)?|schedule\s+(?:a\s+)?)([a-zA-Z\s]+?)(?:\s+meeting|\s+call|\s+session)/i,
      /(?:meeting\s+(?:about|for|regarding)\s+)([a-zA-Z\s]+)/i
    ];

    for (const pattern of titlePatterns) {
      const match = input.match(pattern);
      if (match && match[1]) {
        info.title = match[1].trim();
        break;
      }
    }

    return info;
  }

  private static determineMissingInfo(details: ConversationState['meetingDetails']): string[] {
    const missing = [];

    if (!details.duration) {
      missing.push('duration');
    }
    if (!details.timePreference && !details.timePreferenceString) {
      missing.push('time_preference');
    }

    return missing;
  }

  private static generateConfirmationMessage(details: ConversationState['meetingDetails']): string {
    const parts = [];
    
    if (details.duration) {
      parts.push(`${details.duration} minutes`);
    }
    
    // Check for timePreferenceString first (more reliable)
    if (details.timePreferenceString) {
      parts.push(details.timePreferenceString);
    } else if (details.timePreference) {
      if (details.timePreference.startDate) {
        const dayName = details.timePreference.startDate.toLocaleDateString('en-US', { weekday: 'long' });
        parts.push(dayName);
      }
      if (details.timePreference.timeOfDay) {
        parts.push(details.timePreference.timeOfDay);
      }
    }
    
    if (details.title) {
      parts.push(`for ${details.title}`);
    }
    
    const meetingDescription = parts.join(' ');
    return `You said ${meetingDescription}, is that correct?`;
  }

  private static isDeadlineBasedRequest(input: string): boolean {
    // Check for patterns like "sometime before my flight that leaves on..."
    return /\bsometime\s+before\s+my\s+(?:flight|meeting|appointment|call)/i.test(input) ||
           /\bbefore\s+my\s+(?:flight|meeting|appointment|call)\s+(?:that\s+)?leaves?/i.test(input) ||
           /\bmeet.*before.*(?:flight|meeting|appointment|call)/i.test(input);
  }

  private static generateMissingInfoQuestion(missingType: string): string {
    const responses = {
      duration: [
        "How long should the meeting be? For example, 30 minutes or 1 hour.",
        "What's the duration you're thinking? Something like 45 minutes or 1.5 hours?",
        "How much time do you need for this meeting? 30 minutes, an hour, or longer?"
      ],
      time_preference: [
        "When would you prefer to meet? You can say something like 'tomorrow afternoon' or 'next Tuesday at 2 PM'.",
        "What time works best for you? I can check 'tomorrow morning', 'next week', or any specific day and time.",
        "When should we schedule this? Just let me know your preferred day and time."
      ],
      title: [
        "What should we call this meeting?",
        "What's the meeting about? I'll use that as the title.",
        "What would you like to name this meeting?"
      ]
    };

    const options = responses[missingType as keyof typeof responses] || ["Could you provide more details about your meeting preferences?"];
    return options[Math.floor(Math.random() * options.length)];
  }

  private static extractSlotSelection(input: string, slots: any[]): number {
    const lowercaseInput = input.toLowerCase().trim();

    // Look for explicit slot references first
    const slotPatterns = [
      { patterns: ['first', '1st', 'option 1', 'the first one', 'number 1'], index: 0 },
      { patterns: ['second', '2nd', 'option 2', 'the second one', 'number 2'], index: 1 },
      { patterns: ['third', '3rd', 'option 3', 'the third one', 'number 3'], index: 2 },
    ];

    for (const { patterns, index } of slotPatterns) {
      if (index < slots.length && patterns.some(pattern => lowercaseInput.includes(pattern))) {
        return index;
      }
    }

    // Extract time and day from input (prioritize time matching over numbers)
    const timeMatch = lowercaseInput.match(/\b(\d{1,2})\s*(am|pm)\b/i);
    const dayMatch = lowercaseInput.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
    
    // Look for time mentions that match a slot
    if (timeMatch) {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const startTime = new Date(slot.start);
        const hour = startTime.getHours();
        const hour12 = hour > 12 ? hour - 12 : hour === 0 ? 12 : hour;
        const ampm = hour >= 12 ? 'pm' : 'am';
        const dayName = startTime.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();

        const inputHour = parseInt(timeMatch[1]);
        const inputAmpm = timeMatch[2].toLowerCase();

        // If we have both time and day in input, both must match
        if (dayMatch) {
          const inputDay = dayMatch[1].toLowerCase();
          if (inputHour === hour12 && inputAmpm === ampm && inputDay === dayName) {
            return i;
          }
        }
        // If we only have time in input, match by time
        else {
          if (inputHour === hour12 && inputAmpm === ampm) {
            return i;
          }
        }
      }
    }

    // Look for standalone numbers (only if no time match found)
    const numberMatch = lowercaseInput.match(/\b(\d+)\b/);
    if (numberMatch && !timeMatch) {
      const num = parseInt(numberMatch[1]);
      if (num >= 1 && num <= slots.length) {
        return num - 1; // Convert to 0-based index
      }
    }

    return -1;
  }

  private static generateSessionId(): string {
    return Math.random().toString(36).substring(2) + Date.now().toString(36);
  }

  static getSessionSummary(sessionId: string): string {
    const session = this.getSession(sessionId);
    if (!session) return '';

    const { meetingDetails } = session;
    let summary = 'Meeting request summary:\n';

    if (meetingDetails.title) summary += `- Title: ${meetingDetails.title}\n`;
    if (meetingDetails.duration) summary += `- Duration: ${meetingDetails.duration} minutes\n`;
    if (meetingDetails.timePreference?.startDate) {
      summary += `- Preferred time: ${meetingDetails.timePreference.startDate.toLocaleDateString()}\n`;
    }
    if (meetingDetails.selectedSlot) {
      summary += `- Scheduled for: ${meetingDetails.selectedSlot.formatted}\n`;
    }

    return summary;
  }
}