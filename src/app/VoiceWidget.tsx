"use client";

import { useEffect, useRef, useState } from "react";

type RecType = typeof window extends any
  ? (Window & { webkitSpeechRecognition?: any; SpeechRecognition?: any })["webkitSpeechRecognition"]
  : any;

export default function VoiceWidget() {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [partial, setPartial] = useState("");
  const [reply, setReply] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string>("");
  const [conversationStep, setConversationStep] = useState("");
  const [voicesLoaded, setVoicesLoaded] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [calendarStatus, setCalendarStatus] = useState<{connected: boolean, mock: boolean, message: string} | null>(null);
  const [autoProcess, setAutoProcess] = useState(true);
  const [llmStatus, setLlmStatus] = useState<any>(null);
  const [speaking, setSpeaking] = useState(false);
  const userStoppedRecordingRef = useRef(false);
  const recogRef = useRef<InstanceType<RecType> | null>(null);

  // Initialize speech recognition and synthesis
  useEffect(() => {
    if (typeof window === "undefined") return;

    // Check speech recognition support
    const SR: any =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setSupported(false);
      return;
    }
    setSupported(true);

    const r = new SR();
    r.lang = "en-US";
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3; // Get multiple recognition alternatives
    r.serviceURI = 'wss://www.google.com/speech-api/full-duplex/v1/up'; // Use Google's service for better accuracy

    let silenceTimeout: NodeJS.Timeout | null = null;
    let lastFinalText = "";

    r.onresult = (e: any) => {
      let finalText = "";
      let interimText = "";
      let confidence = 0;
      
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          finalText += res[0].transcript;
          confidence = res[0].confidence || 0.8; // Default confidence if not provided
        } else {
          interimText += res[0].transcript;
        }
      }
      
      if (finalText && finalText !== lastFinalText) {
        lastFinalText = finalText;
        console.log(`🎯 Speech recognition confidence: ${confidence}`);
        setTranscript((prev) => (prev ? prev + " " + finalText : finalText));
        
        // Clear any existing silence timeout
        if (silenceTimeout) {
          clearTimeout(silenceTimeout);
        }
        
        // Set a timeout to detect when user stops talking
        silenceTimeout = setTimeout(() => {
          if (!loading && !speaking && finalText.trim().length > 0) {
            console.log(`🎯 User stopped talking, processing: "${finalText.trim()}"`);
            processUserInput(finalText.trim());
          }
        }, 1500); // 1.5 seconds of silence before processing
      }
      
      setPartial(interimText);
      
      // Reset silence timeout
      if (silenceTimeout) {
        clearTimeout(silenceTimeout);
      }
      
      // Auto-stop after 3 seconds of silence
      silenceTimeout = setTimeout(() => {
        if (listening) {
          console.log('🔇 Auto-stopping due to silence...');
          stop();
        }
      }, 3000);
    };

    r.onend = () => {
      console.log("Speech recognition ended");
      setListening(false);
      setPartial("");
      if (silenceTimeout) {
        clearTimeout(silenceTimeout);
      }
      
      // Only restart if user hasn't manually stopped recording
      console.log("Speech ended - checking if should restart:", {
        loading,
        speaking,
        userStoppedRecording: userStoppedRecordingRef.current,
        listening
      });

      if (!loading && !speaking && !userStoppedRecordingRef.current) {
        setTimeout(() => {
          if (r && !listening && !userStoppedRecordingRef.current) {
            console.log("Restarting speech recognition for continuous listening");
            r.start();
            setListening(true);
          }
        }, 100);
      } else {
        console.log("Not restarting speech recognition - user stopped or other condition");
      }
    };

    r.onerror = (e: any) => {
      console.error('🎤 Speech recognition error:', e);
      setListening(false);
      if (silenceTimeout) {
        clearTimeout(silenceTimeout);
      }
    };

    r.onstart = () => {
      console.log('🎤 Speech recognition started');
    };

    recogRef.current = r;

    // Initialize speech synthesis voices
    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length > 0) {
        // Filter to English voices only
        const englishVoices = voices.filter(voice => voice.lang.startsWith('en'));
        setAvailableVoices(englishVoices);
        setVoicesLoaded(true);

        // Auto-select the best voice if none selected
        if (!selectedVoice && englishVoices.length > 0) {
          const preferredVoices = [
            'Google US English',
            'Alex',
            'Samantha',
            'Victoria',
            'Karen',
            'Moira'
          ];

          let bestVoice = englishVoices[0]; // fallback
          for (const preferred of preferredVoices) {
            const found = englishVoices.find(voice => voice.name.includes(preferred));
            if (found) {
              bestVoice = found;
              break;
            }
          }
          setSelectedVoice(bestVoice);
        }

        console.log('Available English voices:', englishVoices.map(v => `${v.name} (${v.lang})`));
      }
    };

    // Load voices immediately if available
    loadVoices();

    // Some browsers load voices asynchronously
    if (window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }, []);

  // Check calendar connection status
  useEffect(() => {
    const checkCalendarStatus = async () => {
      try {
        const response = await fetch('/api/calendar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'testConnection' })
        });
        const data = await response.json();
        setCalendarStatus(data);
      } catch (error) {
        console.error('Failed to check calendar status:', error);
        setCalendarStatus({
          connected: false,
          mock: true,
          message: 'Unable to check calendar status'
        });
      }
    };

    checkCalendarStatus();
  }, []);

  // Check LLM provider status
  useEffect(() => {
    const checkLlmStatus = async () => {
      try {
        const response = await fetch('/api/llm');
        const data = await response.json();
        setLlmStatus(data);
        
        // Provider selection logic can be added here in the future if needed
      } catch (error) {
        console.error('Failed to check LLM status:', error);
      }
    };

    checkLlmStatus();
  }, []);

  const processUserInput = async (input: string) => {
    if (!input.trim() || loading || speaking) return;

    setLoading(true);
    setReply("");

    try {
      const res = await fetch("/api/brain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, sessionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "LLM error");

      setReply(data.reply);
      setSessionId(data.sessionId);
      setConversationStep(data.step || "");

      setSpeaking(true);
      speak(data.reply);

      // Clear transcript after successful processing
      setTranscript("");
    } catch (error: any) {
      setReply(`Error: ${error.message || String(error)}`);
    } finally {
      setLoading(false);
    }
  };

  const start = () => {
    if (!recogRef.current) return;
    console.log("User pressed start button");
    setTranscript("");
    setPartial("");
    setReply("");
    userStoppedRecordingRef.current = false; // Allow auto-restart when user starts
    recogRef.current.start();
    setListening(true);
  };

  const stop = () => {
    console.log("User pressed stop button");
    userStoppedRecordingRef.current = true; // Prevent auto-restart when user stops
    recogRef.current?.stop();
    setListening(false);
  };

  const formatTextForSpeech = (text: string): string => {
    // Improve time formatting for better TTS pronunciation
    return text
      // Convert "9:00 AM" to "9 AM" for better pronunciation
      .replace(/:00\s+(AM|PM)/gi, ' $1')
      // Convert "9:30 AM" to "9:30 AM" (keep minutes)
      .replace(/:(\d{2})\s+(AM|PM)/gi, ':$1 $2')
      // Convert "Friday 9:00 AM" to "Friday at 9 AM"
      .replace(/(\w+day)\s+(\d+)\s+(AM|PM)/gi, '$1 at $2 $3')
      // Convert "9:00 AM - 10:00 AM" to "9 AM to 10 AM"
      .replace(/(\d+)\s+(AM|PM)\s*-\s*(\d+)\s+(AM|PM)/gi, '$1 $2 to $3 $4')
      // Convert "9/18/2025" to "September 18th" (if present)
      .replace(/(\d{1,2})\/(\d{1,2})\/(\d{4})/gi, (_, month, day) => {
        const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
                           'July', 'August', 'September', 'October', 'November', 'December'];
        const monthName = monthNames[parseInt(month) - 1];
        const dayNum = parseInt(day);
        const suffix = dayNum === 1 || dayNum === 21 || dayNum === 31 ? 'st' :
                      dayNum === 2 || dayNum === 22 ? 'nd' :
                      dayNum === 3 || dayNum === 23 ? 'rd' : 'th';
        return `${monthName} ${dayNum}${suffix}`;
      });
  };

  const speak = (text: string) => {
    if (typeof window === "undefined") return;

    // Cancel any ongoing speech
    window.speechSynthesis.cancel();

    const formattedText = formatTextForSpeech(text);
    const utter = new SpeechSynthesisUtterance(formattedText);

    // Use the selected voice if available
    if (selectedVoice) {
      utter.voice = selectedVoice;
    }

    // Optimized speech parameters for natural, low-latency conversation
    utter.rate = 0.9;   // Slightly faster for better responsiveness
    utter.pitch = 1.0;  // Neutral pitch for professional tone
    utter.volume = 0.95; // Clear volume

    // Enhanced natural language processing for better pronunciation
    const naturalText = formattedText
      // Meeting-specific terms
      .replace(/\b(meeting|appointment|call|session)\b/g, '$1,') // Meeting terms
      .replace(/\b(schedule|book|arrange|plan)\b/g, '$1,') // Action words
      
      // Numbers and lists
      .replace(/(\d+)\.\s+/g, '$1.. ') // Numbered list pauses
      .replace(/\b(first|second|third|fourth|fifth)\b/g, '$1,') // Ordinal pauses
      
      // Contractions and natural speech
      .replace(/\bI'm\b/g, 'I am')
      .replace(/\bI'll\b/g, 'I will')
      .replace(/\bI've\b/g, 'I have')
      .replace(/\bI'd\b/g, 'I would')
      .replace(/\blet's\b/g, 'let us')
      .replace(/\bthat's\b/g, 'that is')
      .replace(/\bit's\b/g, 'it is')
      .replace(/\bwe'll\b/g, 'we will')
      
      // Punctuation for natural pauses
      .replace(/([.!?])\s+/g, '$1... ') // Sentence pauses
      .replace(/([,:])\s+/g, '$1 ') // Comma/colon pauses
      
      // Calendar-specific improvements
      .replace(/\b(calendar|schedule|availability)\b/g, '$1,') // Calendar terms
      .replace(/\b(available|free|open)\b/g, '$1,') // Availability terms
      .replace(/\b(duration|length|time)\b/g, '$1,') // Time-related terms
      
      // Remove extra spaces
      .replace(/\s+/g, ' ')
      .trim();

    utter.text = naturalText;

    // Enhanced event listeners with better error handling
    utter.onstart = () => {
      console.log('🎤 Speech started:', naturalText.substring(0, 50) + '...');
      setSpeaking(true);
    };

    utter.onend = () => {
      console.log('✅ Speech completed');
      setSpeaking(false);
    };
    
    utter.onerror = (e) => {
      console.error('❌ Speech error:', e);
      // Fallback: try with default voice if custom voice fails
      if (selectedVoice && e.error === 'voice-not-found' as any) {
        console.log('🔄 Retrying with default voice...');
        const fallbackUtter = new SpeechSynthesisUtterance(naturalText);
        fallbackUtter.rate = utter.rate;
        fallbackUtter.pitch = utter.pitch;
        fallbackUtter.volume = utter.volume;
        window.speechSynthesis.speak(fallbackUtter);
      }
    };

    // Preload the utterance for lower latency
    utter.onboundary = (_) => {
      // Optional: Could add visual feedback here
    };

    window.speechSynthesis.speak(utter);
  };

  const sendToLLM = async () => {
    const input = (transcript || partial || "").trim();
    if (!input) {
      setReply("Say something first, then hit Ask.");
      return;
    }
    setLoading(true);
    setReply("");
    try {
      const res = await fetch("/api/brain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, sessionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "LLM error");

      setReply(data.reply);
      setSessionId(data.sessionId);
      setConversationStep(data.step || "");

      speak(data.reply);

      // Auto-clear transcript after successful processing
      setTranscript("");
    } catch (error: any) {
      setReply(`Error: ${error.message || String(error)}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section style={{ display: "grid", gap: 12, maxWidth: 700 }}>
      <h2 style={{ margin: 0 }}>🎤 Voice</h2>

      {!supported && (
        <p>
          Your browser doesn’t support speech recognition. Use <b>Chrome</b> for this
          step (Safari supports speech synthesis but not recognition).
        </p>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          onClick={start}
          disabled={!supported || listening}
          style={{ padding: "8px 12px" }}
        >
          ▶️ Start
        </button>
        <button onClick={stop} disabled={!listening} style={{ padding: "8px 12px" }}>
          ⏹ Stop
        </button>
        <button
          onClick={() => speak(transcript || partial || "I didn't catch anything yet.")}
          style={{ padding: "8px 12px" }}
        >
          🔊 Speak
        </button>
        <button onClick={sendToLLM} disabled={loading} style={{ padding: "8px 12px" }}>
          🤖 {loading ? "Thinking..." : "Ask"}
        </button>
        <button
          onClick={() => setAutoProcess(!autoProcess)}
          style={{ 
            padding: "8px 12px", 
            backgroundColor: autoProcess ? "#4CAF50" : "#f44336",
            color: "white",
            border: "none",
            borderRadius: "4px"
          }}
        >
          {autoProcess ? "🔄 Auto" : "⏸️ Manual"}
        </button>
      </div>

      <div style={{ fontFamily: "monospace", whiteSpace: "pre-wrap" }}>
        <div>
          <strong>Live:</strong> {partial || "…"}
        </div>
        <div>
          <strong>Transcript:</strong> {transcript || "—"}
        </div>
      </div>

      <div style={{ marginTop: 8 }}>
        <strong>Assistant:</strong> {reply || "—"}
      </div>

      {voicesLoaded && availableVoices.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <label htmlFor="voice-select" style={{ fontSize: '0.9em', marginRight: 8 }}>
            <strong>Voice:</strong>
          </label>
          <select
            id="voice-select"
            value={selectedVoice?.name || ''}
            onChange={(e) => {
              const voice = availableVoices.find(v => v.name === e.target.value);
              setSelectedVoice(voice || null);
            }}
            style={{ padding: '4px 8px', fontSize: '0.9em' }}
          >
            {availableVoices.map((voice) => (
              <option key={voice.name} value={voice.name}>
                {voice.name} ({voice.lang})
              </option>
            ))}
          </select>
          <button
            onClick={() => speak("Hello! This is how I sound.")}
            style={{ padding: "4px 8px", marginLeft: 8, fontSize: '0.9em' }}
          >
            Test
          </button>
        </div>
      )}

      {conversationStep && (
        <div style={{ marginTop: 8, fontSize: '0.9em', color: '#666' }}>
          <strong>Status:</strong> {conversationStep.replace('_', ' ')}
          {sessionId && ` (Session: ${sessionId.slice(0, 8)}...)`}
        </div>
      )}

      {llmStatus && (
        <div style={{ 
          marginTop: 8, 
          fontSize: '0.9em', 
          padding: '8px',
          backgroundColor: llmStatus.hasAnyProvider ? '#e8f5e8' : '#ffebee',
          border: `1px solid ${llmStatus.hasAnyProvider ? '#4CAF50' : '#f44336'}`,
          borderRadius: '4px'
        }}>
          <strong>🤖 LLM:</strong> 
          {llmStatus.hasAnyProvider ? (
            <span>
              {llmStatus.providers.filter((p: any) => p.available).map((p: any) => p.provider).join(', ')} available
              {llmStatus.defaultProvider && ` (Default: ${llmStatus.defaultProvider})`}
            </span>
          ) : (
            <span style={{ color: '#d32f2f' }}>No API keys configured</span>
          )}
        </div>
      )}

      {calendarStatus && (
        <div style={{ 
          marginTop: 8, 
          fontSize: '0.9em', 
          padding: '8px',
          backgroundColor: calendarStatus.connected ? '#e8f5e8' : '#fff3cd',
          border: `1px solid ${calendarStatus.connected ? '#4CAF50' : '#ffc107'}`,
          borderRadius: '4px'
        }}>
          <strong>📅 Calendar:</strong> {calendarStatus.message}
          {calendarStatus.mock && <span style={{ color: '#666' }}> (Demo Mode)</span>}
        </div>
      )}
    </section>
  );
}
