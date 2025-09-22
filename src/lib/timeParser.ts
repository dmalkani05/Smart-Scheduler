import * as chrono from 'chrono-node';
import { addDays, addWeeks, startOfWeek, endOfWeek, startOfDay, endOfDay, setHours, isWeekend, endOfMonth } from 'date-fns';

export interface ParsedTimePreference {
  startDate?: Date;
  endDate?: Date;
  timeOfDay?: 'morning' | 'afternoon' | 'evening';
  specificTime?: Date;
  duration?: number; // minutes
  constraints?: string[];
  isFlexible: boolean;
}

export class TimeParser {
  static parse(input: string, referenceDate: Date = new Date()): ParsedTimePreference {
    const lowercaseInput = input.toLowerCase();

    // Parse duration first
    let duration = this.parseDuration(lowercaseInput);

    // Parse dates using chrono-node
    const parsedDates = chrono.parse(input, referenceDate);

    // Extract time preferences
    const timeOfDay = this.extractTimeOfDay(lowercaseInput);
    const constraints = this.extractConstraints(lowercaseInput);

    let startDate: Date | undefined;
    let endDate: Date | undefined;
    let specificTime: Date | undefined;

    // PRIORITY 1: Check for contextual patterns first (before, after, etc.)
    const contextualTime = this.parseContextualTime(lowercaseInput, referenceDate);
    if (contextualTime) {
      startDate = contextualTime.start;
      endDate = contextualTime.end;

      // For deadline-based requests, also extract duration from the input
      if (lowercaseInput.includes('before') && lowercaseInput.includes('flight')) {
        const durationMatch = lowercaseInput.match(/\b(\d+)\s*(hour|minute)s?\b/i);
        if (durationMatch) {
          const durationValue = parseInt(durationMatch[1]);
          const durationUnit = durationMatch[2].toLowerCase();
          duration = durationUnit === 'hour' ? durationValue * 60 : durationValue;
        }
      }
    } else if (parsedDates.length > 0) {
      // PRIORITY 2: Use chrono-node parsing if no contextual patterns found
      const firstDate = parsedDates[0];

      if ((firstDate.start as any).knownValues?.hour !== undefined) {
        // Specific time mentioned
        specificTime = firstDate.start.date();
        startDate = startOfDay(specificTime);
        endDate = endOfDay(specificTime);
      } else {
        // Date range or specific date
        startDate = startOfDay(firstDate.start.date());

        if (firstDate.end) {
          endDate = endOfDay(firstDate.end.date());
        } else {
          endDate = endOfDay(startDate);
        }
      }
    } else {
      // PRIORITY 3: Handle relative phrases that chrono might miss
      const relativeTime = this.parseRelativeTime(lowercaseInput, referenceDate);
      if (relativeTime) {
        startDate = relativeTime.start;
        endDate = relativeTime.end;
      }
    }

    // Apply time of day constraints if no specific time is given
    if (timeOfDay && startDate && !specificTime) {
      const { start, end } = this.getTimeOfDayRange(timeOfDay);
      startDate = setHours(startDate, start);
      if (endDate) {
        endDate = setHours(endDate, end);
      }
    }

    return {
      startDate,
      endDate,
      timeOfDay,
      specificTime,
      duration,
      constraints,
      isFlexible: !specificTime && parsedDates.length === 0
    };
  }

  private static parseDuration(input: string): number | undefined {
    // Match patterns like "30 minutes", "1 hour", "2 hrs", "45 min", "half hour", "quarter hour"
    const durationPatterns = [
      /(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/i,
      /(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b/i,
      /(\d+)-(?:minute|hour)s?\b/i, // Hyphenated like "15-minute" or "2-hour"
      /(\d+)\s*hour(?:s)?\s*(?:and\s*)?(\d+)\s*(?:minutes?|mins?)/i,
      /\bhalf\s*(?:an?\s*)?hour\b/i,
      /\bquarter\s*(?:of\s*an?\s*)?hour\b/i,
      /\b(?:a\s+)?full\s+hour\b/i,
      /\b(?:an?\s+)?hour\b/i,
      /\b45\s*min\b/i,
      /\b90\s*min\b/i
    ];

    for (const pattern of durationPatterns) {
      const match = input.match(pattern);
      if (match) {
        if (pattern === durationPatterns[0]) {
          // Hours
          return Math.round(parseFloat(match[1]) * 60);
        } else if (pattern === durationPatterns[1]) {
          // Minutes
          return parseInt(match[1]);
        } else if (pattern === durationPatterns[2]) {
          // Hyphenated duration: determine if it's minutes or hours based on the word
          const value = parseInt(match[1]);
          const unit = input.match(/(\d+)-(?:(minute|hour))s?\b/i)?.[2];
          return unit === 'hour' ? value * 60 : value;
        } else if (pattern === durationPatterns[3]) {
          // Hours and minutes
          return parseInt(match[1]) * 60 + parseInt(match[2]);
        } else if (pattern === durationPatterns[4]) {
          // Half hour
          return 30;
        } else if (pattern === durationPatterns[5]) {
          // Quarter hour
          return 15;
        } else if (pattern === durationPatterns[6]) {
          // Full hour
          return 60;
        } else if (pattern === durationPatterns[7]) {
          // An hour
          return 60;
        } else if (pattern === durationPatterns[8]) {
          // 45 minutes
          return 45;
        } else if (pattern === durationPatterns[9]) {
          // 90 minutes
          return 90;
        }
      }
    }

    return undefined;
  }

  private static extractTimeOfDay(input: string): 'morning' | 'afternoon' | 'evening' | undefined {
    if (/\b(?:morning|am|early|dawn|sunrise)\b/i.test(input)) return 'morning';
    if (/\b(?:afternoon|pm|lunch|midday|noon)\b/i.test(input)) return 'afternoon';
    if (/\b(?:evening|night|late|dusk|sunset)\b/i.test(input)) return 'evening';
    return undefined;
  }

  private static extractConstraints(input: string): string[] {
    const constraints: string[] = [];

    if (/\bnot\s+(?:too\s+)?early\b/i.test(input)) {
      constraints.push('not_early');
    }
    if (/\bnot\s+(?:too\s+)?late\b/i.test(input)) {
      constraints.push('not_late');
    }
    if (/\bnot\s+(?:on\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(input)) {
      const match = input.match(/\bnot\s+(?:on\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
      if (match) {
        constraints.push(`not_${match[1].toLowerCase()}`);
      }
    }
    
    // "before [time]" constraint
    const beforeTimeMatch = input.match(/\bbefore\s+(\d+)\s*(AM|PM|am|pm)\b/i);
    if (beforeTimeMatch) {
      const hour = parseInt(beforeTimeMatch[1]);
      const ampm = beforeTimeMatch[2].toUpperCase();
      const constraintHour = ampm === 'PM' && hour !== 12 ? hour + 12 : (ampm === 'AM' && hour === 12 ? 0 : hour);
      constraints.push(`before_${constraintHour}`);
    }
    if (/\bno\s+weekends?\b/i.test(input)) {
      constraints.push('no_weekends');
    }
    if (/\bweekdays?\s+only\b/i.test(input)) {
      constraints.push('weekdays_only');
    }

    return constraints;
  }

  private static parseRelativeTime(input: string, referenceDate: Date): { start: Date; end: Date } | undefined {
    const now = referenceDate;

    // Next week patterns
    if (/\bnext\s+week\b/i.test(input)) {
      const nextWeek = addWeeks(now, 1);
      return {
        start: startOfWeek(nextWeek, { weekStartsOn: 1 }), // Monday
        end: endOfWeek(nextWeek, { weekStartsOn: 1 }) // Sunday
      };
    }

    // Late next week
    if (/\blate\s+next\s+week\b/i.test(input)) {
      const nextWeek = addWeeks(now, 1);
      const weekEnd = endOfWeek(nextWeek, { weekStartsOn: 1 });
      return {
        start: addDays(weekEnd, -2), // Thursday-Friday
        end: weekEnd
      };
    }

    // Early next week
    if (/\bearly\s+next\s+week\b/i.test(input)) {
      const nextWeek = addWeeks(now, 1);
      const weekStart = startOfWeek(nextWeek, { weekStartsOn: 1 });
      return {
        start: weekStart,
        end: addDays(weekStart, 2) // Monday-Wednesday
      };
    }

    // This week patterns
    if (/\bthis\s+week\b/i.test(input)) {
      return {
        start: startOfWeek(now, { weekStartsOn: 1 }),
        end: endOfWeek(now, { weekStartsOn: 1 })
      };
    }

    // Day names (Monday, Tuesday, etc.)
    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    for (let i = 0; i < dayNames.length; i++) {
      const dayPattern = new RegExp(`\\b${dayNames[i]}\\b`, 'i');
      if (dayPattern.test(input)) {
        const daysUntilTarget = (i - now.getDay() + 7) % 7;
        const targetDate = addDays(now, daysUntilTarget === 0 ? 7 : daysUntilTarget); // If today, get next week
        return {
          start: startOfDay(targetDate),
          end: endOfDay(targetDate)
        };
      }
    }

    // Sometime late next week
    if (/\bsometime\s+late\s+next\s+week\b/i.test(input)) {
      const nextWeek = addWeeks(now, 1);
      const weekEnd = endOfWeek(nextWeek, { weekStartsOn: 1 });
      return {
        start: addDays(weekEnd, -3), // Wednesday-Friday
        end: weekEnd
      };
    }

    // Morning of specific date
    const morningMatch = input.match(/\bmorning\s+of\s+([a-zA-Z]+)\s+(\d+)(?:st|nd|rd|th)?/i);
    if (morningMatch) {
      const monthName = morningMatch[1];
      const day = parseInt(morningMatch[2]);
      const currentYear = now.getFullYear();
      const monthIndex = this.getMonthIndex(monthName);
      
      if (monthIndex !== -1) {
        const targetDate = new Date(currentYear, monthIndex, day);
        return {
          start: setHours(startOfDay(targetDate), 8), // 8 AM
          end: setHours(endOfDay(targetDate), 12) // 12 PM
        };
      }
    }

    // Hour before specific time - enhanced pattern
    const beforeMatch = input.match(/\b(?:an?\s+hour\s+)?before\s+my\s+(?:flight|meeting|appointment|call)\s+(?:that\s+leaves?\s+on\s+)?([a-zA-Z]+)\s+at\s+(\d+)\s*(AM|PM|am|pm)/i);
    if (beforeMatch) {
      const dayName = beforeMatch[1];
      const hour = parseInt(beforeMatch[2]);
      const ampm = beforeMatch[3].toUpperCase();
      
      const targetHour = ampm === 'PM' && hour !== 12 ? hour + 12 : (ampm === 'AM' && hour === 12 ? 0 : hour);
      const beforeHour = targetHour - 1;
      
      // Find the next occurrence of the day
      const dayIndex = this.getDayIndex(dayName);
      if (dayIndex !== -1) {
        const daysUntilTarget = (dayIndex - now.getDay() + 7) % 7;
        const targetDate = addDays(now, daysUntilTarget === 0 ? 7 : daysUntilTarget); // If today, get next week
        const meetingTime = setHours(startOfDay(targetDate), targetHour);
        const beforeTime = setHours(startOfDay(targetDate), beforeHour);
        
        return {
          start: beforeTime,
          end: meetingTime
        };
      }
    }

    return undefined;
  }

  private static parseEnhancedContextualTime(input: string, referenceDate: Date): { start: Date; end: Date } | undefined {
    const now = referenceDate;

    // 0. General "sometime before" pattern: "I need to meet for 45 minutes sometime before my flight that leaves on Friday at 6 PM"
    // More flexible pattern to handle variations
    const generalBeforeMatch = input.match(/\b(?:need\s+to\s+)?(?:meet|meeting)\s+for\s+(\d+)\s*(hour|minute)s?\s+sometime\s+before\s+my\s+(?:flight|meeting|appointment|call)\s+(?:that\s+)?leaves?\s+on\s+([a-zA-Z]+)\s+at\s+(\d+)\s*(AM|PM|am|pm)/i);
    console.log('⏰ Deadline pattern match:', {
      input,
      generalBeforeMatch,
      testInput: "I need to meet for 45 minutes sometime before my flight that leaves on Friday at 6 PM",
      testMatch: "I need to meet for 45 minutes sometime before my flight that leaves on Friday at 6 PM".match(/\b(?:need\s+to\s+)?(?:meet|meeting)\s+for\s+(\d+)\s*(hour|minute)s?\s+sometime\s+before\s+my\s+(?:flight|meeting|appointment|call)\s+(?:that\s+)?leaves?\s+on\s+([a-zA-Z]+)\s+at\s+(\d+)\s*(AM|PM|am|pm)/i)
    });
    if (generalBeforeMatch) {
      const meetingDuration = parseInt(generalBeforeMatch[1]);
      const durationUnit = generalBeforeMatch[2].toLowerCase();
      const dayName = generalBeforeMatch[3];
      const eventHour = parseInt(generalBeforeMatch[4]);
      const eventAmpm = generalBeforeMatch[5].toUpperCase();

      const eventHour24 = eventAmpm === 'PM' && eventHour !== 12 ? eventHour + 12 : (eventAmpm === 'AM' && eventHour === 12 ? 0 : eventHour);
      const dayIndex = this.getDayIndex(dayName);
      const durationInMinutes = durationUnit === 'hour' ? meetingDuration * 60 : meetingDuration;

      if (dayIndex !== -1) {
        let daysUntilTarget = (dayIndex - now.getDay() + 7) % 7;

        // If it's the same day and the event time hasn't passed yet, use today
        if (daysUntilTarget === 0) {
          const currentHour = now.getHours();
          if (currentHour < eventHour24) {
            daysUntilTarget = 0;
          } else {
            daysUntilTarget = 7;
          }
        }

        const targetDate = addDays(now, daysUntilTarget);
        const eventTime = setHours(startOfDay(targetDate), eventHour24);

        // Calculate the deadline (event time minus meeting duration and buffer)
        const bufferMinutes = 30; // 30 minute buffer before the event
        const deadlineTime = new Date(eventTime.getTime() - (durationInMinutes + bufferMinutes) * 60 * 1000);

        console.log('📅 Deadline calculation:', {
          dayName,
          dayIndex,
          daysUntilTarget,
          targetDate: targetDate.toLocaleDateString(),
          eventTime: eventTime.toLocaleString(),
          deadlineTime: deadlineTime.toLocaleString()
        });

        return {
          start: startOfDay(targetDate), // Day to search on
          end: deadlineTime // Must finish before this time
        };
      }
    }

    // 1. Event-based time references: "45 minutes before my 6 PM flight on Friday"
    const eventBasedMatch = input.match(/\b(\d+)\s*(hour|minute)s?\s+before\s+my\s+(\d+)\s*(AM|PM|am|pm)\s+(?:meeting|appointment|call|session|flight)\s+(?:that\s+leaves\s+)?on\s+([a-zA-Z]+)/i);
    if (eventBasedMatch) {
      const offsetAmount = parseInt(eventBasedMatch[1]);
      const offsetUnit = eventBasedMatch[2].toLowerCase();
      const eventHour = parseInt(eventBasedMatch[3]);
      const eventAmpm = eventBasedMatch[4].toUpperCase();
      const dayName = eventBasedMatch[5];
      
      const eventHour24 = eventAmpm === 'PM' && eventHour !== 12 ? eventHour + 12 : (eventAmpm === 'AM' && eventHour === 12 ? 0 : eventHour);
      const dayIndex = this.getDayIndex(dayName);
      
      if (dayIndex !== -1) {
        let daysUntilTarget = (dayIndex - now.getDay() + 7) % 7;
        
        // If it's the same day and the event time hasn't passed yet, use today
        if (daysUntilTarget === 0) {
          const currentHour = now.getHours();
          if (currentHour < eventHour24) {
            // Event is later today, use today
            daysUntilTarget = 0;
          } else {
            // Event time has passed today, use next week
            daysUntilTarget = 7;
          }
        }
        
        const targetDate = addDays(now, daysUntilTarget);
        const eventTime = setHours(startOfDay(targetDate), eventHour24);
        
        // Calculate meeting time (before the event)
        let meetingTime: Date;
        if (offsetUnit === 'hour') {
          meetingTime = new Date(eventTime.getTime() - (offsetAmount * 60 * 60 * 1000));
        } else {
          meetingTime = new Date(eventTime.getTime() - (offsetAmount * 60 * 1000));
        }
        
        return {
          start: meetingTime,
          end: eventTime
        };
      }
    }
    
    // 2. Absolute dates: "morning of June 20th"
    const absoluteDateMatch = input.match(/\b(morning|afternoon|evening)\s+of\s+([a-zA-Z]+)\s+(\d+)(?:st|nd|rd|th)?/i);
    if (absoluteDateMatch) {
      const timeOfDay = absoluteDateMatch[1].toLowerCase();
      const monthName = absoluteDateMatch[2];
      const day = parseInt(absoluteDateMatch[3]);
      
      const monthIndex = this.getMonthIndex(monthName);
      if (monthIndex !== -1) {
        const year = now.getFullYear();
        const targetDate = new Date(year, monthIndex, day);
        
        // If the date has passed this year, use next year
        if (targetDate < now) {
          targetDate.setFullYear(year + 1);
        }
        
        const { start, end } = this.getTimeOfDayRange(timeOfDay as any);
        const startTime = setHours(startOfDay(targetDate), start);
        const endTime = setHours(startOfDay(targetDate), end);
        
        return {
          start: startTime,
          end: endTime
        };
      }
    }
    
    // 3. Complex relative time: "sometime late next week"
    const complexRelativeMatch = input.match(/\bsometime\s+(early|late)\s+(next\s+week|this\s+week)/i);
    if (complexRelativeMatch) {
      const timing = complexRelativeMatch[1].toLowerCase();
      const weekRef = complexRelativeMatch[2].toLowerCase();
      
      let baseDate: Date;
      if (weekRef.includes('next')) {
        baseDate = addDays(now, 7);
      } else {
        baseDate = now;
      }
      
      const weekStart = startOfWeek(baseDate, { weekStartsOn: 1 }); // Monday
      const weekEnd = endOfWeek(baseDate, { weekStartsOn: 1 }); // Sunday
      
      if (timing === 'early') {
        return {
          start: weekStart,
          end: addDays(weekStart, 2) // Monday-Wednesday
        };
      } else {
        return {
          start: addDays(weekStart, 4), // Friday
          end: weekEnd
        };
      }
    }
    
    // 4. "a day or two after [event]"
    const afterEventMatch = input.match(/\ba\s+day\s+or\s+two\s+after\s+(?:the\s+)?['"]?([^'"]+)['"]?\s+(?:event|meeting|appointment)/i);
    if (afterEventMatch) {
      const eventName = afterEventMatch[1];
      // For now, assume the event is tomorrow and schedule 1-2 days after
      const eventDate = addDays(now, 1);
      const meetingStart = addDays(eventDate, 1);
      const meetingEnd = addDays(eventDate, 2);
      
      return {
        start: startOfDay(meetingStart),
        end: endOfDay(meetingEnd)
      };
    }
    
    // 5. "last weekday of this month"
    const lastWeekdayMatch = input.match(/\blast\s+weekday\s+of\s+(?:this\s+)?month/i);
    if (lastWeekdayMatch) {
      const monthEnd = endOfMonth(now);
      let lastWeekday = monthEnd;
      
      // Find the last weekday (Monday-Friday)
      while (isWeekend(lastWeekday)) {
        lastWeekday = addDays(lastWeekday, -1);
      }
      
      return {
        start: startOfDay(lastWeekday),
        end: endOfDay(lastWeekday)
      };
    }
    
    return undefined;
  }

  private static parseContextualTime(input: string, referenceDate: Date): { start: Date; end: Date } | undefined {
    // Try enhanced contextual parsing first
    const enhancedResult = this.parseEnhancedContextualTime(input, referenceDate);
    if (enhancedResult) {
      return enhancedResult;
    }

    // Fall back to original contextual parsing
    const now = referenceDate;
    
    // "before [time]" - general pattern
    const beforeTimeMatch = input.match(/\bbefore\s+(\d+)\s*(AM|PM|am|pm)\b/i);
    if (beforeTimeMatch) {
      const hour = parseInt(beforeTimeMatch[1]);
      const ampm = beforeTimeMatch[2].toUpperCase();
      
      const targetHour = ampm === 'PM' && hour !== 12 ? hour + 12 : (ampm === 'AM' && hour === 12 ? 0 : hour);
      
      // Find the next occurrence of the day mentioned in the input
      const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      for (let i = 0; i < dayNames.length; i++) {
        if (input.toLowerCase().includes(dayNames[i])) {
          const daysUntilTarget = (i - now.getDay() + 7) % 7;
          const targetDate = addDays(now, daysUntilTarget === 0 ? 7 : daysUntilTarget);
          const deadlineTime = setHours(startOfDay(targetDate), targetHour);
          
          // Find available time before deadline (at least 1 hour before)
          const meetingTime = setHours(startOfDay(targetDate), Math.max(9, targetHour - 2));
          
          return {
            start: meetingTime,
            end: deadlineTime
          };
        }
      }
    }
    
    // "before my flight that leaves on Friday at 6 PM"
    const beforeFlightMatch = input.match(/\bbefore\s+my\s+flight\s+(?:that\s+)?leaves?\s+on\s+([a-zA-Z]+)\s+at\s+(\d+)\s*(AM|PM|am|pm)/i);
    if (beforeFlightMatch) {
      const dayName = beforeFlightMatch[1];
      const hour = parseInt(beforeFlightMatch[2]);
      const ampm = beforeFlightMatch[3].toUpperCase();
      
      const targetHour = ampm === 'PM' && hour !== 12 ? hour + 12 : (ampm === 'AM' && hour === 12 ? 0 : hour);
      const dayIndex = this.getDayIndex(dayName);
      
      if (dayIndex !== -1) {
        let daysUntilTarget = (dayIndex - now.getDay() + 7) % 7;
        
        // If it's the same day and the flight time hasn't passed yet, use today
        if (daysUntilTarget === 0) {
          const currentHour = now.getHours();
          if (currentHour < targetHour) {
            // Flight is later today, use today
            daysUntilTarget = 0;
          } else {
            // Flight time has passed today, use next week
            daysUntilTarget = 7;
          }
        }
        
        const targetDate = addDays(now, daysUntilTarget);
        const flightTime = setHours(startOfDay(targetDate), targetHour);
        
        // Find available time before flight (at least 1 hour before)
        const meetingTime = setHours(startOfDay(targetDate), Math.max(9, targetHour - 2));
        
        return {
          start: meetingTime,
          end: flightTime
        };
      }
    }
    
    // "last weekday of this month"
    const lastWeekdayMatch = input.match(/\blast\s+weekday\s+of\s+(?:this\s+)?month/i);
    if (lastWeekdayMatch) {
      const monthEnd = endOfMonth(now);
      let lastWeekday = monthEnd;
      
      // Find the last weekday (Monday-Friday)
      while (lastWeekday.getDay() === 0 || lastWeekday.getDay() === 6) {
        lastWeekday = addDays(lastWeekday, -1);
      }
      
      return {
        start: startOfDay(lastWeekday),
        end: endOfDay(lastWeekday)
      };
    }
    
    // "a day or two after [event]"
    const afterEventMatch = input.match(/\b(?:a\s+)?day\s+or\s+two\s+after\s+(?:the\s+)?['"]([^'"]+)['"]/i);
    if (afterEventMatch) {
      const eventName = afterEventMatch[1];
      // For now, assume the event is tomorrow (in real implementation, would query calendar)
      const eventDate = addDays(now, 1);
      const afterDate = addDays(eventDate, 2);
      
      return {
        start: startOfDay(afterDate),
        end: endOfDay(afterDate)
      };
    }
    
    return undefined;
  }

  private static getMonthIndex(monthName: string): number {
    const months = ['january', 'february', 'march', 'april', 'may', 'june',
                   'july', 'august', 'september', 'october', 'november', 'december'];
    return months.findIndex(month => month.startsWith(monthName.toLowerCase()));
  }

  private static getDayIndex(dayName: string): number {
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    return days.findIndex(day => day.startsWith(dayName.toLowerCase()));
  }

  private static getTimeOfDayRange(timeOfDay: 'morning' | 'afternoon' | 'evening'): { start: number; end: number } {
    switch (timeOfDay) {
      case 'morning':
        return { start: 8, end: 12 };
      case 'afternoon':
        return { start: 12, end: 17 };
      case 'evening':
        return { start: 17, end: 20 };
      default:
        return { start: 9, end: 17 };
    }
  }

  static formatConstraints(constraints: string[]): string {
    if (constraints.length === 0) return '';

    const readable = constraints.map(constraint => {
      switch (constraint) {
        case 'not_early': return 'not too early';
        case 'not_late': return 'not too late';
        case 'no_weekends': return 'no weekends';
        case 'weekdays_only': return 'weekdays only';
        default:
          if (constraint.startsWith('not_')) {
            return `not on ${constraint.slice(4)}`;
          }
          return constraint;
      }
    });

    return `Constraints: ${readable.join(', ')}`;
  }
}