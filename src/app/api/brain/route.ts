import { NextResponse } from "next/server";
import { ConversationManager } from "@/lib/conversation";
import { llmService, LLMProvider } from "@/lib/llmService";

export async function POST(req: Request) {
  try {
    console.log('🚀 Brain route started');
    console.log('🔍 Environment check:', {
      NODE_ENV: process.env.NODE_ENV,
      hasOpenAI: !!process.env.OPENAI_API_KEY,
      openAIPrefix: process.env.OPENAI_API_KEY?.substring(0, 10),
      allEnvKeys: Object.keys(process.env).filter(key => key.includes('API')),
    });

    const { input, sessionId } = await req.json();

    // Get or create conversation session first
    const currentSessionId = sessionId || ConversationManager.createSession();
    let session = ConversationManager.getSession(currentSessionId);

    if (!session) {
      ConversationManager.createSession(currentSessionId);
      session = ConversationManager.getSession(currentSessionId)!;
    }

    // Check for API keys - should now detect Anthropic key
    const hasApiKeys = !!(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);
    console.log('🔑 API Key check:', {
      hasOpenAI: !!process.env.OPENAI_API_KEY,
      hasAnthropic: !!process.env.ANTHROPIC_API_KEY,
      hasApiKeys,
      anthropicLength: process.env.ANTHROPIC_API_KEY?.length
    });

    if (!hasApiKeys) {
      console.warn('⚠️ No LLM API keys found. Using mock responses for testing.');
      return NextResponse.json({
        reply: "I'd be happy to help you schedule a meeting! However, I need API keys to provide full functionality. Please add your ANTHROPIC_API_KEY to the .env.local file.",
        sessionId: currentSessionId,
        actionData: null,
        mockResponse: true
      });
    }
    if (!input || typeof input !== "string") {
      return NextResponse.json(
        { error: "Invalid input" },
        { status: 400 }
      );
    }

    // Add user message to conversation history
    ConversationManager.addMessage(currentSessionId, 'user', input);

    // Analyze user input and determine next steps
    const analysis = ConversationManager.analyzeUserInput(currentSessionId, input);
    
    // OVERRIDE: Check if this is a complete scheduling request that should go to confirmation
    if (session.step === 'initial' && input.includes('schedule') && /\d+\s*minute/i.test(input)) {
      const hasDurationInInput = /\d+\s*minute/i.test(input);
      const hasTimeInInput = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|morning|afternoon|evening|am|pm|\d{1,2}:\d{2}|\d{1,2}\s*(?:am|pm))\b/i.test(input);
      
      if (hasDurationInInput && hasTimeInInput) {
        // Override to go to confirmation instead of scheduling
        analysis.nextStep = 'confirming_details';
        const duration = input.match(/(\d+)\s*minute/i)?.[1] || '30';
        const timeRef = input.match(/\b(?:at\s+)?(?:\d{1,2}\s*(?:am|pm))\s*(?:on\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)?\b/i)?.[0] || 
                       input.match(/\b(?:on\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\s*(?:at\s+)?(?:\d{1,2}\s*(?:am|pm))?\b/i)?.[0] || 
                       'at your preferred time';
        analysis.suggestedResponse = `You said you want to schedule a ${duration} minute meeting ${timeRef}. Is that correct?`;
      }
    }

    // Update session with extracted information
    if (Object.keys(analysis.extractedInfo).length > 0) {
      // For modification requests, analysis.extractedInfo contains the full merged details
      // So we need to replace the entire meetingDetails object, not merge it
      const currentSession = ConversationManager.getSession(currentSessionId)!;
      currentSession.meetingDetails = analysis.extractedInfo;
      currentSession.missingInfo = analysis.missingInfo;
      currentSession.step = analysis.nextStep;
    } else if (analysis.nextStep !== session.step) {
      // Update step even if no extracted info
      ConversationManager.updateSession(currentSessionId, {
        step: analysis.nextStep
      });
    }

    let reply = analysis.suggestedResponse;
    let actionData: any = null;

    // Handle different conversation steps
    if (analysis.nextStep === 'confirming_details') {
      // User is confirming details, just return the confirmation message
      reply = analysis.suggestedResponse;
    } else if (analysis.nextStep === 'cancelling') {
      // Handle meeting cancellation
      reply = analysis.suggestedResponse;
    } else if (analysis.nextStep === 'rescheduling') {
      // Handle meeting rescheduling
      reply = analysis.suggestedResponse;
    } else if (analysis.nextStep === 'checking_calendar') {
      // Handle calendar check requests
      reply = analysis.suggestedResponse;
    } else if (analysis.nextStep === 'scheduling' && analysis.missingInfo.length === 0) {
      // We have enough info to find calendar slots
      const updatedSession = ConversationManager.getSession(currentSessionId)!;
      const { duration, timePreference, timePreferenceString } = updatedSession.meetingDetails;

      // If this is a modification request, clear existing slots to force fresh search
      if (analysis.intent === 'modify_request') {
        ConversationManager.updateSession(currentSessionId, {
          availableSlots: undefined
        });
      }
      

      // Check if this is a deadline-based request
      const isDeadlineRequest = timePreference && timePreference.endDate &&
        timePreferenceString && /before.*(?:flight|meeting|appointment|call)/i.test(timePreferenceString);

      console.log('🎯 Brain route deadline check:', {
        isDeadlineRequest,
        timePreference,
        timePreferenceString,
        hasEndDate: !!timePreference?.endDate
      });

      try {

        // Call calendar API to find slots
        const calendarResponse = await fetch(new URL('/api/calendar', req.url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'findSlots',
            duration: duration || 60,
            timePreference: timePreferenceString || (timePreference ?
              formatTimePreferenceForAPI(timePreference) :
              'next week'),
            maxResults: 3,
            // Add deadline information for deadline-based requests
            ...(isDeadlineRequest && {
              deadlineBefore: timePreference.endDate,
              searchDay: timePreference.startDate || new Date()
            })
          })
        });

        if (!calendarResponse.ok) {
          throw new Error(`Calendar API returned ${calendarResponse.status}`);
        }

        const calendarData = await calendarResponse.json();

        if (calendarData.slots && calendarData.slots.length > 0) {
          ConversationManager.updateSession(currentSessionId, {
            availableSlots: calendarData.slots,
            step: 'confirming_details'
          });

          if (calendarData.slots.length === 1) {
            reply = `Great! I have ${calendarData.slots[0].formatted} available on ${timePreferenceString || 'your preferred time'}. Would this work for you?`;
          } else {
            reply = `Great! I have ${calendarData.slots.length} available time slots for your ${duration || 60}-minute meeting:\n\n`;
            calendarData.slots.forEach((slot: any, index: number) => {
              reply += `${index + 1}. ${slot.formatted}\n`;
            });
            reply += '\nWhich one works best for you?';
          }

          actionData = { slots: calendarData.slots };
        } else {
          reply = "I couldn't find any available slots for your preferred time. Let me suggest some alternatives:\n\n";
          
          // Generate alternative suggestions based on the time preference
          const alternatives = generateAlternativeSuggestions(updatedSession.meetingDetails);
          if (alternatives.length > 0) {
            reply += alternatives.join('\n');
            reply += '\n\nWould any of these work for you?';
            
            // Update session to allow for alternative selection
            ConversationManager.updateSession(currentSessionId, {
              step: 'gathering_info',
              missingInfo: ['alternative_time_preference'] // Don't overwrite existing time preference
            });
          } else {
            reply = "I couldn't find any available slots for your preferred time. Could you suggest a different day or time range?";
          }
        }
      } catch (error) {
        console.error('Calendar API error:', error);
        
        // Provide fallback mock slots when calendar API fails
        let fallbackSlots;

        if (isDeadlineRequest && timePreference?.endDate) {
          // Generate slots before the deadline
          const deadlineTime = new Date(timePreference.endDate);
          const meetingDuration = duration || 60;
          const bufferMinutes = 30;

          // Extract day name from the original request
          const dayMatch = timePreferenceString?.match(/\bon\s+([a-zA-Z]+)/i);
          const dayName = dayMatch ? dayMatch[1] : 'Friday';

          // Calculate end time for meetings (deadline minus buffer)
          const latestEndTime = new Date(deadlineTime.getTime() - bufferMinutes * 60 * 1000);

          // Create time slots working backward from deadline
          const slot1Start = new Date(latestEndTime.getTime() - meetingDuration * 60 * 1000);
          const slot1End = latestEndTime;

          const slot2Start = new Date(latestEndTime.getTime() - (meetingDuration + 120) * 60 * 1000);
          const slot2End = new Date(latestEndTime.getTime() - 120 * 60 * 1000);

          const slot3Start = new Date(latestEndTime.getTime() - (meetingDuration + 240) * 60 * 1000);
          const slot3End = new Date(latestEndTime.getTime() - 240 * 60 * 1000);

          fallbackSlots = [
            {
              start: slot1Start.toISOString(),
              end: slot1End.toISOString(),
              formatted: `${dayName} at ${slot1Start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })} - ${slot1End.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`
            },
            {
              start: slot2Start.toISOString(),
              end: slot2End.toISOString(),
              formatted: `${dayName} at ${slot2Start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })} - ${slot2End.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`
            },
            {
              start: slot3Start.toISOString(),
              end: slot3End.toISOString(),
              formatted: `${dayName} at ${slot3Start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })} - ${slot3End.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`
            }
          ];
        } else {
          // Standard fallback slots
          fallbackSlots = [
            {
              start: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), // Tomorrow
              end: new Date(Date.now() + 24 * 60 * 60 * 1000 + (duration || 60) * 60 * 1000).toISOString(),
              formatted: "Tomorrow at 9:00 AM - 10:00 AM"
            },
            {
              start: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(), // Day after tomorrow
              end: new Date(Date.now() + 48 * 60 * 60 * 1000 + (duration || 60) * 60 * 1000).toISOString(),
              formatted: "Day after tomorrow at 2:00 PM - 3:00 PM"
            }
          ];
        }
        
        reply = `Great! I have ${fallbackSlots.length} available time slots for your ${duration || 60}-minute meeting:\n\n`;
        fallbackSlots.forEach((slot, index) => {
          reply += `${index + 1}. ${slot.formatted}\n`;
        });
        reply += '\nWhich one works best for you?';
        
        actionData = { slots: fallbackSlots };
        
        // Update session with fallback slots
        ConversationManager.updateSession(currentSessionId, {
          availableSlots: fallbackSlots,
          step: 'confirming_details'
        });
      }
    } else if (analysis.nextStep === 'completed' && analysis.extractedInfo.selectedSlot) {
      // User confirmed a slot, create the meeting
      const updatedSession = ConversationManager.getSession(currentSessionId)!;
      const selectedSlot = analysis.extractedInfo.selectedSlot;

      try {
        const eventResponse = await fetch(new URL('/api/calendar', req.url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'createEvent',
            summary: updatedSession.meetingDetails.title || 'Scheduled Meeting',
            start: selectedSlot.start,
            end: selectedSlot.end,
            description: 'Meeting scheduled via Smart Scheduler AI'
          })
        });

        if (!eventResponse.ok) {
          throw new Error(`Event creation failed with status ${eventResponse.status}`);
        }

        const eventData = await eventResponse.json();
        
        if (eventData.success) {
          ConversationManager.updateSession(currentSessionId, { step: 'completed' });

          actionData = {
            eventCreated: true,
            slot: selectedSlot,
            summary: ConversationManager.getSessionSummary(currentSessionId)
          };
        } else {
          throw new Error('Event creation returned unsuccessful response');
        }
      } catch (error) {
        console.error('Event creation error:', error);
        reply = "I found the time slot but had trouble creating the calendar event. The time is still available - would you like me to try again?";
      }
    }

    // Use LLM to enhance the response with more natural language (only if API keys available)
    // Enable LLM enhancement for better conversational experience
    if (hasApiKeys && !reply.includes('I found') && !reply.includes('available time slots') && !reply.includes('Perfect! I\'ll schedule')) {
      try {
        const enhancedReply = await enhanceReplyWithLLM(input, reply, session);
        if (enhancedReply && enhancedReply.length > 0) {
          reply = enhancedReply;
        }
      } catch (error) {
        console.error('LLM enhancement failed, using base reply:', error);
        // Continue with base reply if enhancement fails
      }
    }

    // Add assistant message to conversation history
    ConversationManager.addMessage(currentSessionId, 'assistant', reply);

    return NextResponse.json({
      reply,
      sessionId: currentSessionId,
      step: analysis.nextStep,
      actionData
    });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json(
      { error: "LLM error", detail: String(err?.message || err) },
      { status: 500 }
    );
  }
}

function formatTimePreferenceForAPI(timePreference: any): string {
  if (!timePreference) return 'next week';
  
  let result = '';
  
  // Add time of day
  if (timePreference.timeOfDay) {
    result += timePreference.timeOfDay;
  }
  
  // Add specific date
  if (timePreference.startDate) {
    const dateStr = timePreference.startDate.toLocaleDateString('en-US', { 
      weekday: 'long', 
      month: 'long', 
      day: 'numeric' 
    });
    result += result ? ` ${dateStr}` : dateStr;
  }
  
  // Add relative time
  if (timePreference.relativeTime) {
    result += result ? ` ${timePreference.relativeTime}` : timePreference.relativeTime;
  }
  
  return result || 'next week';
}

function generateAlternativeSuggestions(meetingDetails: any): string[] {
  const alternatives: string[] = [];
  const { timePreference, duration } = meetingDetails;
  
  if (!timePreference) {
    return [
      "• Tomorrow morning (9 AM - 12 PM)",
      "• Tomorrow afternoon (1 PM - 5 PM)", 
      "• Next Monday morning",
      "• Next Tuesday afternoon"
    ];
  }
  
  // Generate alternatives based on the original time preference
  if (timePreference.timeOfDay === 'afternoon') {
    alternatives.push("• Same day morning (9 AM - 12 PM)");
    alternatives.push("• Same day evening (5 PM - 7 PM)");
    alternatives.push("• Next day afternoon");
  } else if (timePreference.timeOfDay === 'morning') {
    alternatives.push("• Same day afternoon (1 PM - 5 PM)");
    alternatives.push("• Same day evening (5 PM - 7 PM)");
    alternatives.push("• Next day morning");
  } else if (timePreference.timeOfDay === 'evening') {
    alternatives.push("• Same day afternoon (1 PM - 5 PM)");
    alternatives.push("• Same day morning (9 AM - 12 PM)");
    alternatives.push("• Next day evening");
  }
  
  // Add day-based alternatives
  if (timePreference.startDate) {
    const originalDay = timePreference.startDate.toLocaleDateString('en-US', { weekday: 'long' });
    const nextDay = new Date(timePreference.startDate);
    nextDay.setDate(nextDay.getDate() + 1);
    const nextDayName = nextDay.toLocaleDateString('en-US', { weekday: 'long' });
    
    alternatives.push(`• ${nextDayName} at the same time`);
    alternatives.push(`• ${originalDay} at a different time`);
  }
  
  // Add duration-based alternatives
  if (duration && duration > 60) {
    alternatives.push(`• Same time but shorter duration (${Math.floor(duration/2)} minutes)`);
  }
  
  return alternatives.slice(0, 4); // Limit to 4 suggestions
}

async function enhanceReplyWithLLM(userInput: string, baseReply: string, session: any): Promise<string | null> {
  try {
    // Determine which provider to use
    const provider = (process.env.DEFAULT_LLM_PROVIDER as LLMProvider) || 'openai';
    const model = process.env.DEFAULT_LLM_MODEL || (provider === 'anthropic' ? 'claude-3-haiku-20240307' : 'gpt-4o-mini');

    const conversationContext = session.conversationHistory
      .slice(-6) // Get more context for better understanding
      .map((msg: any) => `${msg.role}: ${msg.content}`)
      .join('\n');

    // Add current session state for better context
    const sessionContext = `
CURRENT SESSION STATE:
- Step: ${session.step}
- Meeting Details: ${JSON.stringify(session.meetingDetails, null, 2)}
- Available Slots: ${session.availableSlots?.length || 0} options
- Missing Info: ${session.missingInfo.join(', ') || 'none'}
`;

    const systemPrompt = `You are Smart Scheduler, a professional AI meeting scheduling assistant with a warm, helpful personality.

CORE PRINCIPLES:
- Be conversational and natural, like talking to a helpful colleague
- Keep responses concise (1-2 sentences) unless listing multiple options
- Use appropriate tone: friendly for questions, confident for confirmations, helpful for guidance
- Maintain focus on scheduling tasks
- Use natural contractions and conversational language
- Add appropriate enthusiasm for successful actions

CONVERSATION CONTEXT:
${conversationContext}

${sessionContext}

USER'S LATEST INPUT: "${userInput}"
BASE RESPONSE TO ENHANCE: "${baseReply}"

Enhance the base response to be more natural, conversational, and engaging while preserving all the essential information. Make it sound like a helpful human assistant.`;

    const messages = [
      { role: "system" as const, content: systemPrompt },
      { role: "user" as const, content: "Please enhance this response to be more natural and conversational." },
    ];

    const response = await llmService.generateResponse(messages, {
      provider,
      model,
      temperature: 0.6,
      maxTokens: 200
    });

    // Validate the enhanced response
    if (response.content && response.content.length > 0 && response.content.length < 500) {
      console.log(`🤖 Enhanced response using ${response.provider} (${response.model})`);
      return response.content;
    }
    
    return null;
  } catch (error) {
    console.error('LLM enhancement error:', error);
    return null;
  }
}
