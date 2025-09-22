# Smart Scheduler AI Agent

A voice-enabled AI assistant that helps users find and schedule meetings through natural conversation. Built with Next.js, OpenAI, and Google Calendar API integration.

## Features

### Core Functionality
- **Voice-Enabled Conversations**: Natural speech recognition and text-to-speech
- **Smart Time Parsing**: Understands complex time expressions like "late next week" or "Tuesday afternoon"
- **Calendar Integration**: Finds available slots and creates calendar events
- **Conversation State Management**: Remembers context across turns
- **Conflict Resolution**: Suggests alternatives when preferred times are unavailable

### Advanced Capabilities
- **Multi-turn Conversations**: Handles back-and-forth scheduling negotiations
- **Flexible Time Understanding**: Parses relative dates, time ranges, and constraints
- **Meeting Details Extraction**: Automatically captures duration, participants, and preferences
- **Real-time Feedback**: Shows conversation status and session tracking

## Technical Stack

- **Frontend**: Next.js 15, React 19, TypeScript
- **Voice**: Web Speech API (Speech Recognition + Speech Synthesis)
- **AI**: OpenAI GPT-4o-mini for conversational logic
- **Calendar**: Google Calendar API integration
- **Time Parsing**: Chrono-node for natural language date/time parsing
- **Deployment**: Vercel-ready

## Setup Instructions

### 1. Clone and Install
```bash
git clone <your-repo-url>
cd smart-scheduler
npm install
```

### 2. Environment Variables
Copy `.env.example` to `.env.local` and configure:

```bash
# Required: OpenAI API Key
ANTHROPIC_API_KEY=your_openai_api_key_here
ANTHROPIC_MODEL=gpt-4o-mini

# Optional: Google Calendar (for real calendar integration)
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3000/auth/callback
GOOGLE_ACCESS_TOKEN=your_access_token_for_demo
```

### 3. Run the Application
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in Chrome (required for speech recognition).

## How to Use

### Basic Conversation Flow
1. **Start Recording**: Click "▶️ Start" to begin voice input
2. **Speak Your Request**: Say something like:
   - "I need to schedule a meeting"
   - "Find me a 1-hour slot for tomorrow afternoon"
   - "Let's meet for 30 minutes sometime next week"

3. **Follow the Conversation**: The AI will ask clarifying questions:
   - Duration: "How long should the meeting be?"
   - Time preference: "When would you prefer to meet?"

4. **Choose a Slot**: The AI will present available options:
   - "I found 3 available slots: 1. Tuesday 2:00 PM - 3:00 PM..."

5. **Confirm**: Say "first one" or "Tuesday at 2" to confirm

### Example Conversations

**Simple Scheduling**:
```
User: "I need to schedule a meeting"
AI: "How long should the meeting be?"
User: "1 hour"
AI: "When would you prefer to meet?"
User: "Tomorrow afternoon"
AI: "I found 3 available slots: 1. Tuesday 2:00 PM..."
User: "The first one"
AI: "Great! Meeting scheduled for Tuesday 2:00 PM - 3:00 PM"
```

**Complex Request**:
```
User: "Find me a 45-minute slot sometime next week, not too early"
AI: "I found these afternoon slots: 1. Wednesday 2:30 PM..."
```

## Architecture

### Core Components

#### 1. Voice Interface (`VoiceWidget.tsx`)
- Web Speech API integration
- Real-time transcription display
- Session management UI

#### 2. Conversation Engine (`/lib/conversation.ts`)
- Intent recognition and state management
- Context preservation across turns
- Smart information extraction

#### 3. Time Parser (`/lib/timeParser.ts`)
- Natural language time understanding
- Constraint extraction ("not too early", "no weekends")
- Flexible date range handling

#### 4. Calendar Service (`/lib/calendar.ts`)
- Google Calendar API integration
- Availability checking
- Event creation and conflict resolution

#### 5. AI Brain (`/api/brain/route.ts`)
- OpenAI integration for conversational responses
- Orchestrates conversation flow
- Enhances responses with context

### API Endpoints

- `POST /api/brain` - Main conversational AI endpoint
- `POST /api/calendar` - Calendar operations (find slots, create events)

## Design Choices

### Conversation Management
- **Session-based**: Each conversation maintains state across interactions
- **Intent-driven**: Recognizes user goals and guides conversation accordingly
- **Context-aware**: Remembers preferences and details within sessions

### Time Parsing Strategy
- **Chrono-node**: Handles most natural language dates
- **Custom patterns**: Extends parsing for scheduling-specific phrases
- **Constraint extraction**: Understands negative constraints ("not Monday")

### Calendar Integration
- **Mock mode**: Works without Google Calendar for demo purposes
- **Real integration**: Supports actual calendar access when configured
- **Conflict resolution**: Suggests alternatives when slots unavailable

## Advanced Features

### Smart Time Understanding
The system handles complex time expressions:
- "sometime late next week"
- "an hour before my 5 PM meeting"
- "not too early in the morning"
- "find a time after my Project Alpha meeting"

### Conversation Recovery
- Handles interruptions and corrections
- Allows changing requirements mid-conversation
- Graceful error handling for unclear requests

### Performance Optimizations
- Low-latency voice processing
- Efficient API calls with caching
- Minimal UI for fast interactions

## Deployment

### Vercel Deployment
```bash
npm run build
vercel deploy
```

### Environment Variables in Production
Set the same environment variables in your deployment platform.

### Google Calendar Setup (Optional)
1. Create a Google Cloud project
2. Enable Calendar API
3. Create OAuth 2.0 credentials
4. Set up authentication flow

## Testing Scenarios

### Basic Scheduling
- "Schedule a meeting for tomorrow"
- "I need a 30-minute slot"
- "Find time next Tuesday"

### Complex Requests
- "Book a 2-hour meeting sometime after Wednesday but not Friday"
- "Schedule our weekly sync for next week"
- "Find a slot that works before my 3 PM meeting"

### Edge Cases
- No available slots
- Ambiguous time references
- Changing requirements mid-conversation

## Troubleshooting

### Voice Recognition Issues
- **Use Chrome**: Safari doesn't support Web Speech API
- **Check Microphone**: Ensure browser has microphone permissions
- **Clear Speech**: Speak clearly for better recognition

### API Errors
- **ANTHROPIC Key**: Verify OPENAI_API_KEY is set correctly
- **Calendar Access**: Check Google Calendar API credentials
- **Network**: Ensure stable internet connection

### Build Issues
- **Dependencies**: Run `npm install` if packages are missing
- **TypeScript**: Linting is disabled for demo purposes

## 📝 Demo Video

Record a 2-3 minute video showing:
1. Starting a voice conversation
2. Natural scheduling request
3. AI asking clarifying questions
4. Selecting from available slots
5. Confirming the meeting

## 🎯 Future Enhancements

- **Multi-participant scheduling**: Coordinate across multiple calendars
- **Smart suggestions**: Learn from user preferences
- **Integration plugins**: Slack, Teams, Zoom links
- **Mobile optimization**: Touch-friendly interface
- **Voice customization**: Different TTS voices and speeds

## 👥 Team

Built for NextDimension take-home assignment demonstrating:
- LLM integration and prompt engineering
- Voice interface implementation
- Calendar API integration
- Conversational AI design
- Full-stack development skills

---

**Note**: This is a demonstration project. For production use, implement proper authentication, error handling, and security measures.
