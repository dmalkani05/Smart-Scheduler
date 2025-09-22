import { NextResponse } from "next/server";
import { calendarService } from "@/lib/calendar";
import { TimeParser } from "@/lib/timeParser";
import { addDays } from "date-fns";

export async function POST(req: Request) {
  try {
    const { action, ...params } = await req.json();

  // For demo purposes, we'll simulate authentication
  // In production, you'd get this from user session
  const accessToken = process.env.GOOGLE_ACCESS_TOKEN;
  if (accessToken) {
    try {
      calendarService.setCredentials(accessToken);
    } catch (error) {
      console.error('Failed to set calendar credentials:', error);
    }
  }

    switch (action) {
      case 'findSlots':
        return await handleFindSlots(params);
      case 'createEvent':
        return await handleCreateEvent(params);
      case 'getEvents':
        return await handleGetEvents(params);
      case 'testConnection':
        return await handleTestConnection();
      case 'getCalendarInfo':
        return await handleGetCalendarInfo(params);
      default:
        return NextResponse.json(
          { error: 'Invalid action' },
          { status: 400 }
        );
    }
  } catch (error: any) {
    console.error('Calendar API error:', error);
    return NextResponse.json(
      { error: 'Calendar service error', detail: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

async function handleFindSlots({ duration, timePreference, maxResults = 5 }: any) {
  const durationMinutes = duration || 60; // Default 1 hour
  const parsed = TimeParser.parse(timePreference || 'next week');

  const preferences: any = {
    workingHours: { start: 9, end: 17 },
    excludeWeekends: true,
    bufferTime: 15 // 15 minutes buffer between meetings
  };

  if (parsed.startDate) {
    preferences.startDate = parsed.startDate;
  }
  if (parsed.endDate) {
    preferences.endDate = parsed.endDate;
  }

  // Apply time of day constraints
  if (parsed.timeOfDay) {
    switch (parsed.timeOfDay) {
      case 'morning':
        preferences.workingHours = { start: 8, end: 12 };
        break;
      case 'afternoon':
        preferences.workingHours = { start: 12, end: 17 };
        break;
      case 'evening':
        preferences.workingHours = { start: 17, end: 20 };
        break;
    }
  }

  // Apply "before [time]" constraints
  if (parsed.constraints) {
    for (const constraint of parsed.constraints) {
      if (constraint.startsWith('before_')) {
        const hour = parseInt(constraint.split('_')[1]);
        if (preferences.workingHours) {
          preferences.workingHours.end = Math.min(preferences.workingHours.end, hour);
        } else {
          preferences.workingHours = { start: 8, end: hour };
        }
      }
    }
  }

  // Check if we have real calendar access
  if (!process.env.GOOGLE_ACCESS_TOKEN) {
    console.log('📅 Using mock calendar data (no Google Calendar token)');
    try {
      const mockSlots = generateMockSlots(durationMinutes, maxResults, timePreference);
      return NextResponse.json({
        slots: mockSlots.map(slot => ({
          start: slot.start.toISOString(),
          end: slot.end.toISOString(),
          formatted: calendarService.formatTimeSlotShort(slot)
        })),
        preferences: parsed,
        mock: true
      });
    } catch (error) {
      console.error('Mock calendar generation error:', error);
      // Fallback to simple mock data
      const fallbackSlots = generateSimpleMockSlots(durationMinutes, maxResults);
      return NextResponse.json({
        slots: fallbackSlots.map(slot => ({
          start: slot.start.toISOString(),
          end: slot.end.toISOString(),
          formatted: calendarService.formatTimeSlotShort(slot)
        })),
        preferences: parsed,
        mock: true
      });
    }
  }

  try {
    console.log('📅 Fetching real calendar data...');
    const availableSlots = await calendarService.findAvailableSlots(
      durationMinutes,
      preferences
    );

    return NextResponse.json({
      slots: availableSlots.slice(0, maxResults).map(slot => ({
        start: slot.start.toISOString(),
        end: slot.end.toISOString(),
        formatted: calendarService.formatTimeSlotShort(slot)
      })),
      preferences: parsed,
      mock: false,
      totalFound: availableSlots.length
    });
  } catch (error) {
    console.error('📅 Calendar API error, falling back to mock data:', error);
    // Fallback to mock data if real calendar fails
    const mockSlots = generateMockSlots(durationMinutes, maxResults, timePreference);
    return NextResponse.json({
      slots: mockSlots.map(slot => ({
        start: slot.start.toISOString(),
        end: slot.end.toISOString(),
        formatted: calendarService.formatTimeSlotShort(slot)
      })),
      preferences: parsed,
      mock: true,
      error: 'Calendar service unavailable, using mock data'
    });
  }
}

async function handleCreateEvent({ summary, start, end, description, attendees, location }: any) {
  if (!process.env.GOOGLE_ACCESS_TOKEN) {
    console.log('📅 Creating mock event (no Google Calendar token)');
    // Mock response for demo
    return NextResponse.json({
      success: true,
      event: {
        id: 'mock-event-' + Date.now(),
        summary,
        start: { dateTime: start },
        end: { dateTime: end },
        description: description || 'Meeting scheduled via Smart Scheduler AI',
        location: location || undefined
      },
      mock: true
    });
  }

  try {
    console.log('📅 Creating real calendar event...');
    const event = await calendarService.createEvent({
      summary,
      description: description || 'Meeting scheduled via Smart Scheduler AI',
      start: new Date(start),
      end: new Date(end),
      attendees: attendees || [],
      location: location || undefined
    });

    return NextResponse.json({ 
      success: true, 
      event,
      mock: false
    });
  } catch (error) {
    console.error('📅 Event creation failed:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to create calendar event',
      detail: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
}

async function handleGetEvents({ maxResults = 10 }: any) {
  if (!process.env.GOOGLE_ACCESS_TOKEN) {
    // Mock response for demo
    return NextResponse.json({
      events: [
        {
          id: 'mock-1',
          summary: 'Team Standup',
          start: { dateTime: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() },
          end: { dateTime: new Date(Date.now() + 24 * 60 * 60 * 1000 + 30 * 60 * 1000).toISOString() }
        }
      ]
    });
  }

  const events = await calendarService.getUpcomingEvents('primary', maxResults);
  return NextResponse.json({ events });
}

async function handleTestConnection() {
  if (!process.env.GOOGLE_ACCESS_TOKEN) {
    return NextResponse.json({
      connected: false,
      mock: true,
      message: 'No Google Calendar token provided - using mock data'
    });
  }

  try {
    const isConnected = await calendarService.testConnection();
    return NextResponse.json({
      connected: isConnected,
      mock: false,
      message: isConnected ? 'Successfully connected to Google Calendar' : 'Failed to connect to Google Calendar'
    });
  } catch (error) {
    return NextResponse.json({
      connected: false,
      mock: false,
      error: 'Connection test failed',
      detail: error instanceof Error ? error.message : String(error)
    });
  }
}

async function handleGetCalendarInfo({ calendarId = 'primary' }: any) {
  if (!process.env.GOOGLE_ACCESS_TOKEN) {
    return NextResponse.json({
      mock: true,
      calendar: {
        id: 'primary',
        summary: 'Mock Calendar',
        description: 'Mock calendar for demo purposes'
      }
    });
  }

  try {
    const calendarInfo = await calendarService.getCalendarInfo(calendarId);
    return NextResponse.json({
      mock: false,
      calendar: calendarInfo
    });
  } catch (error) {
    return NextResponse.json({
      error: 'Failed to fetch calendar info',
      detail: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
}

function generateSimpleMockSlots(durationMinutes: number, count: number) {
  const slots = [];
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);

  for (let i = 0; i < count; i++) {
    const start = new Date(tomorrow.getTime() + (i * 2 * 60 * 60 * 1000));
    const end = new Date(start.getTime() + (durationMinutes * 60 * 1000));
    slots.push({ start, end });
  }

  return slots;
}

function generateMockSlots(durationMinutes: number, count: number, timePreference?: string) {
  const slots = [];
  const now = new Date();

  // Parse time preferences to get working hours
  const parsed = TimeParser.parse(timePreference || '');
  let startHour = 9; // Default start time
  let endHour = 17; // Default end time

  // Apply time of day constraints (same logic as main function)
  if (parsed.timeOfDay) {
    switch (parsed.timeOfDay) {
      case 'morning':
        startHour = 8;
        endHour = 12;
        break;
      case 'afternoon':
        startHour = 12;
        endHour = 17;
        break;
      case 'evening':
        startHour = 17;
        endHour = 20;
        break;
    }
  }

  // Parse "before" constraints
  if (parsed.constraints) {
    for (const constraint of parsed.constraints) {
      if (constraint.startsWith('before_')) {
        const hour = parseInt(constraint.split('_')[1]);
        endHour = Math.min(endHour, hour);
        break;
      }
    }
  }

  // Get target date
  let targetDate = getTargetDate(timePreference, now);

  // Generate slots within the time constraints
  targetDate.setHours(startHour, 0, 0, 0);

  let slotsGenerated = 0;
  let currentHour = startHour;

  while (slotsGenerated < count && currentHour < endHour) {
    const slotStart = new Date(targetDate);
    slotStart.setHours(currentHour, 0, 0, 0);
    const slotEnd = new Date(slotStart.getTime() + (durationMinutes * 60 * 1000));

    // Only add slot if it ends within working hours
    if (slotEnd.getHours() <= endHour) {
      slots.push({ start: slotStart, end: slotEnd });
      slotsGenerated++;
    }

    // Move to next slot (2-hour intervals)
    currentHour += 2;
  }

  return slots;
}

function getTargetDate(timePreference: string | undefined, now: Date): Date {
  if (!timePreference) {
    return addDays(now, 1); // Default to tomorrow
  }
  
  const lowercaseInput = timePreference.toLowerCase();
  
  // Check for Friday specifically first
  if (lowercaseInput.includes('friday')) {
    const today = now.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const fridayIndex = 5; // Friday is day 5
    const daysUntilFriday = (fridayIndex - today + 7) % 7;
    const daysToAdd = daysUntilFriday === 0 ? 7 : daysUntilFriday; // If today is Friday, get next Friday
    return addDays(now, daysToAdd);
  }
  
  // Check for specific day names
  const dayMap: { [key: string]: number } = {
    'sunday': 0, 'monday': 1, 'tuesday': 2, 'wednesday': 3,
    'thursday': 4, 'friday': 5, 'saturday': 6
  };
  
  for (const [dayName, dayIndex] of Object.entries(dayMap)) {
    if (lowercaseInput.includes(dayName)) {
      const today = now.getDay();
      const daysUntilTarget = (dayIndex - today + 7) % 7;
      const daysToAdd = daysUntilTarget === 0 ? 7 : daysUntilTarget;
      return addDays(now, daysToAdd);
    }
  }
  
  // Check for relative terms
  if (lowercaseInput.includes('tomorrow')) {
    return addDays(now, 1);
  }
  if (lowercaseInput.includes('next week')) {
    return addDays(now, 7);
  }
  
  // Default to tomorrow
  return addDays(now, 1);
}