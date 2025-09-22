import VoiceWidget from "./VoiceWidget";

export default function Home() {
  return (
    <main style={{ padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <h1>Smart Scheduler</h1>
      <p>Starter is running. Next up: voice + LLM + Calendar.</p>

      <div style={{ height: 16 }} />
      <VoiceWidget />
    </main>
  );
}