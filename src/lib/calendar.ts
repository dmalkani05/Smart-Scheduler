import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { addDays, startOfDay, endOfDay, format, isWithinInterval, addMinutes } from 'date-fns';

export interface CalendarEvent {
  id: string;
  summary: string;
  start: {
    dateTime: string;
    timeZone?: string;
  };
  end: {
    dateTime: string;
    timeZone?: string;
  };
}

export interface TimeSlot {
  start: Date;
  end: Date;
}

export interface CalendarConfig {
  workingHours: { start: number; end: number };
  excludeWeekends: boolean;
  timeZone: string;
  bufferTime: number; // minutes between meetings
}

export class CalendarService {
  private calendar: any;
  private auth: OAuth2Client;
  private config: CalendarConfig;

  constructor() {
    this.auth = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/auth/callback'
    );

    this.calendar = google.calendar({ version: 'v3', auth: this.auth });
    
    this.config = {
      workingHours: { start: 9, end: 17 },
      excludeWeekends: true,
      timeZone: 'America/New_York',
      bufferTime: 15 // 15 minutes buffer between meetings
    };
  }

  setCredentials(accessToken: string, refreshToken?: string) {
    this.auth.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
  }

  async getBusyTimes(
    calendarId: string = 'primary',
    timeMin: Date = new Date(),
    timeMax: Date = addDays(new Date(), 30)
  ): Promise<TimeSlot[]> {
    try {
      const response = await this.calendar.freebusy.query({
        requestBody: {
          timeMin: timeMin.toISOString(),
          timeMax: timeMax.toISOString(),
          items: [{ id: calendarId }],
        },
      });

      const busyTimes = response.data.calendars?.[calendarId]?.busy || [];
      return busyTimes.map((slot: any) => ({
        start: new Date(slot.start),
        end: new Date(slot.end),
      }));
    } catch (error) {
      console.error('Error fetching busy times:', error);
      throw new Error('Failed to fetch calendar availability');
    }
  }

  async findAvailableSlots(
    durationMinutes: number,
    preferences: {
      startDate?: Date;
      endDate?: Date;
      workingHours?: { start: number; end: number };
      excludeWeekends?: boolean;
      timeZone?: string;
      bufferTime?: number;
    } = {}
  ): Promise<TimeSlot[]> {
    const {
      startDate = new Date(),
      endDate = addDays(new Date(), 14),
      workingHours = this.config.workingHours,
      excludeWeekends = this.config.excludeWeekends,
      timeZone = this.config.timeZone,
      bufferTime = this.config.bufferTime
    } = preferences;

    // Get busy times
    const busyTimes = await this.getBusyTimes('primary', startDate, endDate);

    const availableSlots: TimeSlot[] = [];
    const current = new Date(startOfDay(startDate));

    while (current <= endDate) {
      // Skip weekends if requested
      if (excludeWeekends && (current.getDay() === 0 || current.getDay() === 6)) {
        current.setDate(current.getDate() + 1);
        continue;
      }

      // Generate time slots for the day within working hours
      const dayStart = new Date(current);
      dayStart.setHours(workingHours.start, 0, 0, 0);

      const dayEnd = new Date(current);
      dayEnd.setHours(workingHours.end, 0, 0, 0);

      // Check every 15-minute slot for better granularity
      const slotStart = new Date(dayStart);
      while (slotStart.getTime() + (durationMinutes * 60 * 1000) <= dayEnd.getTime()) {
        const slotEnd = new Date(slotStart.getTime() + (durationMinutes * 60 * 1000));

        // Add buffer time to the slot
        const bufferedStart = addMinutes(slotStart, -bufferTime);
        const bufferedEnd = addMinutes(slotEnd, bufferTime);

        // Check if this slot conflicts with any busy time
        const hasConflict = busyTimes.some(busy =>
          isWithinInterval(bufferedStart, { start: busy.start, end: busy.end }) ||
          isWithinInterval(bufferedEnd, { start: busy.start, end: busy.end }) ||
          isWithinInterval(busy.start, { start: bufferedStart, end: bufferedEnd }) ||
          isWithinInterval(busy.end, { start: bufferedStart, end: bufferedEnd })
        );

        if (!hasConflict) {
          availableSlots.push({
            start: new Date(slotStart),
            end: new Date(slotEnd)
          });
        }

        // Move to next 15-minute slot
        slotStart.setMinutes(slotStart.getMinutes() + 15);
      }

      current.setDate(current.getDate() + 1);
    }

    return availableSlots;
  }

  async createEvent(eventDetails: {
    summary: string;
    description?: string;
    start: Date;
    end: Date;
    attendees?: string[];
    calendarId?: string;
    location?: string;
  }): Promise<CalendarEvent> {
    try {
      const { summary, description, start, end, attendees = [], calendarId = 'primary', location } = eventDetails;

      const event = {
        summary,
        description: description || 'Meeting scheduled via Smart Scheduler AI',
        start: {
          dateTime: start.toISOString(),
          timeZone: this.config.timeZone,
        },
        end: {
          dateTime: end.toISOString(),
          timeZone: this.config.timeZone,
        },
        attendees: attendees.map(email => ({ email })),
        location: location || undefined,
        reminders: {
          useDefault: false,
          overrides: [
            { method: 'email', minutes: 24 * 60 }, // 24 hours before
            { method: 'popup', minutes: 10 }, // 10 minutes before
          ],
        },
      };

      const response = await this.calendar.events.insert({
        calendarId,
        requestBody: event,
      });

      return response.data;
    } catch (error) {
      console.error('Error creating event:', error);
      throw new Error('Failed to create calendar event');
    }
  }

  async getUpcomingEvents(
    calendarId: string = 'primary',
    maxResults: number = 10
  ): Promise<CalendarEvent[]> {
    try {
      const response = await this.calendar.events.list({
        calendarId,
        timeMin: new Date().toISOString(),
        maxResults,
        singleEvents: true,
        orderBy: 'startTime',
      });

      return response.data.items || [];
    } catch (error) {
      console.error('Error fetching events:', error);
      throw new Error('Failed to fetch calendar events');
    }
  }

  formatTimeSlot(slot: TimeSlot): string {
    const startTime = format(slot.start, 'EEEE, MMMM do \'at\' h:mm a');
    const endTime = format(slot.end, 'h:mm a');
    return `${startTime} - ${endTime}`;
  }

  formatTimeSlotShort(slot: TimeSlot): string {
    const isSameDay = slot.start.toDateString() === slot.end.toDateString();
    if (isSameDay) {
      return `${format(slot.start, 'EEEE h:mm a')} - ${format(slot.end, 'h:mm a')}`;
    }
    return `${format(slot.start, 'MMM do h:mm a')} - ${format(slot.end, 'MMM do h:mm a')}`;
  }

  // New method for checking calendar connectivity
  async testConnection(): Promise<boolean> {
    try {
      await this.calendar.calendarList.list();
      return true;
    } catch (error) {
      console.error('Calendar connection test failed:', error);
      return false;
    }
  }

  // New method for getting calendar info
  async getCalendarInfo(calendarId: string = 'primary'): Promise<any> {
    try {
      const response = await this.calendar.calendars.get({
        calendarId
      });
      return response.data;
    } catch (error) {
      console.error('Error fetching calendar info:', error);
      throw new Error('Failed to fetch calendar information');
    }
  }
}

export const calendarService = new CalendarService();