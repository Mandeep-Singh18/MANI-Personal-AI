'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';

type CoachMode = 'interview' | 'tech_explain' | 'fluency' | 'public_speaking';
type CoachLanguage = 'english' | 'hinglish' | 'hindi';

interface TranscriptTurn {
  role: 'user' | 'assistant';
  text: string;
  durationMs?: number;
  timestamp: string;
}

interface CoachFeedback {
  scores: {
    clarity: number;
    structure: number;
    grammar: number;
    wordChoice: number;
    examples: number;
  };
  fillerWords: Record<string, number>;
  estimatedWpm: number | null;
  strengths: string[];
  improvements: string[];
  betterPhrasing: Array<{
    original: string;
    improved: string;
    reason: string;
  }>;
  nextFocus: string;
}

interface CoachSession {
  id: string;
  mode: CoachMode;
  language: CoachLanguage;
  topic: string;
  status: 'active' | 'completed';
  transcript: TranscriptTurn[];
  feedback: CoachFeedback | null;
  created_at: string;
}

interface CoachSummary {
  completedCount: number;
  avgClarity: number | null;
  avgStructure: number | null;
}

const PRESET_TOPICS = [
  'Design a URL Shortener',
  'Explain Node.js Event Loop',
  'Tell me about Project JARVIS',
  'REST vs WebSockets Trade-offs',
];

const MODE_LABELS: Record<CoachMode, string> = {
  interview: 'Mock Interview',
  tech_explain: 'Explain Tech',
  fluency: 'Fluency Chat',
  public_speaking: 'Public Speaking',
};

export default function CoachPage() {
  const router = useRouter();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [sessions, setSessions] = useState<CoachSession[]>([]);
  const [summary, setSummary] = useState<CoachSummary | null>(null);
  const [activeSession, setActiveSession] = useState<CoachSession | null>(null);

  const [mode, setMode] = useState<CoachMode>('interview');
  const [language, setLanguage] = useState<CoachLanguage>('english');
  const [topic, setTopic] = useState('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');

  const speechStartRef = useRef<number | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    async function init() {
      if (!supabase) {
        router.replace('/login');
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        router.replace('/login');
        return;
      }
      setCheckingAuth(false);
      void loadSessions();
    }
    void init();

    return () => {
      recognitionRef.current?.stop();
    };
  }, [router]);

  async function loadSessions() {
    try {
      setError('');
      const res = await apiFetch<{ sessions: CoachSession[]; summary: CoachSummary }>(
        '/api/coach/sessions'
      );
      setSessions(res.sessions);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load coach sessions.');
    }
  }

  async function handleStartSession(e: FormEvent) {
    e.preventDefault();
    if (!topic.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ session: CoachSession }>('/api/coach/sessions/start', {
        method: 'POST',
        body: JSON.stringify({ mode, language, topic: topic.trim() }),
      });
      setActiveSession(res.session);
      setTopic('');
      void loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start session.');
    } finally {
      setBusy(false);
    }
  }

  async function sendTurn(text: string, durationMs?: number) {
    if (!activeSession || !text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ session: CoachSession }>(
        `/api/coach/sessions/${activeSession.id}/respond`,
        {
          method: 'POST',
          body: JSON.stringify({ message: text.trim(), durationMs }),
        }
      );
      setActiveSession(res.session);
      setInput('');
      void loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send response.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRespond(e: FormEvent) {
    e.preventDefault();
    const durationMs = speechStartRef.current ? Date.now() - speechStartRef.current : undefined;
    speechStartRef.current = null;
    await sendTurn(input, durationMs);
  }

  async function handleFinishSession() {
    if (!activeSession || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ session: CoachSession }>(
        `/api/coach/sessions/${activeSession.id}/finish`,
        { method: 'POST' }
      );
      setActiveSession(res.session);
      void loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to evaluate session.');
    } finally {
      setBusy(false);
    }
  }

  function toggleDictation() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setError('Browser SpeechRecognition is not supported here; use text input.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = language === 'hindi' ? 'hi-IN' : 'en-IN';
    speechStartRef.current = Date.now();

    recognition.onresult = (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i++) {
        combined += event.results[i][0]?.transcript ?? '';
      }
      setInput(combined.trim());
    };

    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);

    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }

  if (checkingAuth) {
    return (
      <main className="center-screen">
        <p className="muted">Loading Coach Studio...</p>
      </main>
    );
  }

  const pauseBudgetMs =
    (activeSession?.mode ?? mode) === 'interview' ||
    (activeSession?.mode ?? mode) === 'public_speaking'
      ? 2200
      : 1400;

  return (
    <div className="chat-shell">
      <header className="top-bar">
        <strong>JARVIS — Communication Coach</strong>
        <div className="top-actions">
          <Link href="/">
            <button type="button" className="ghost">
              Chat
            </button>
          </Link>
          <Link href="/learn">
            <button type="button" className="ghost">
              Learn
            </button>
          </Link>
          <Link href="/tasks">
            <button type="button" className="ghost">
              Tasks
            </button>
          </Link>
        </div>
      </header>

      <div className="thread">
        {error && <div className="error-banner">{error}</div>}

        {!activeSession && (
          <form
            onSubmit={handleStartSession}
            style={{
              padding: 16,
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as CoachMode)}
                style={{
                  background: 'var(--surface-2)',
                  color: 'var(--text)',
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: '10px 12px',
                }}
              >
                <option value="interview">Mock Interview</option>
                <option value="tech_explain">Explain Tech</option>
                <option value="fluency">Fluency Chat</option>
                <option value="public_speaking">Public Speaking</option>
              </select>

              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as CoachLanguage)}
                style={{
                  background: 'var(--surface-2)',
                  color: 'var(--text)',
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: '10px 12px',
                }}
              >
                <option value="english">English</option>
                <option value="hinglish">Hinglish</option>
                <option value="hindi">Hindi</option>
              </select>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {PRESET_TOPICS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="ghost"
                  style={{ fontSize: 12, padding: '6px 10px' }}
                  onClick={() => setTopic(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <input
                style={{ flex: 1 }}
                placeholder="Enter practice topic..."
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                disabled={busy}
              />
              <button type="submit" disabled={busy || !topic.trim()}>
                {busy ? 'Starting...' : 'Start Session'}
              </button>
            </div>
          </form>
        )}

        {activeSession && (
          <div
            style={{
              padding: 16,
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 style={{ fontSize: 18 }}>{activeSession.topic}</h2>
                <span className="muted">
                  {MODE_LABELS[activeSession.mode]} · {activeSession.language} · Adaptive Pause:{' '}
                  <strong>{pauseBudgetMs} ms</strong>
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {activeSession.status === 'active' && (
                  <button type="button" onClick={handleFinishSession} disabled={busy}>
                    End & Evaluate
                  </button>
                )}
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setActiveSession(null)}
                >
                  All Sessions
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {activeSession.transcript.map((t, i) => (
                <div key={i} className={`bubble ${t.role === 'user' ? 'user' : 'assistant'}`}>
                  {t.text}
                </div>
              ))}
              {busy && <div className="bubble assistant muted">Thinking...</div>}
            </div>

            {activeSession.status === 'active' && (
              <form onSubmit={handleRespond} style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={toggleDictation}
                  style={{
                    background: listening ? '#ef4444' : 'var(--surface-2)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {listening ? 'Stop Mic' : 'Speak'}
                </button>
                <input
                  style={{ flex: 1 }}
                  placeholder="Speak or type your response..."
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={busy}
                />
                <button type="submit" disabled={busy || !input.trim()}>
                  Send
                </button>
              </form>
            )}

            {activeSession.feedback && (
              <div
                style={{
                  marginTop: 8,
                  padding: 14,
                  background: 'var(--surface-2)',
                  borderRadius: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <h3 style={{ fontSize: 16 }}>Rubric Evaluation</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {Object.entries(activeSession.feedback.scores).map(([k, v]) => (
                    <span
                      key={k}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 8,
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                        fontSize: 13,
                      }}
                    >
                      {k}: <strong>{v}/10</strong>
                    </span>
                  ))}
                  {activeSession.feedback.estimatedWpm !== null && (
                    <span
                      style={{
                        padding: '6px 10px',
                        borderRadius: 8,
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                        fontSize: 13,
                      }}
                    >
                      Pace: <strong>{activeSession.feedback.estimatedWpm} WPM</strong>
                    </span>
                  )}
                </div>

                <div>
                  <strong style={{ fontSize: 14 }}>Filler Words:</strong>{' '}
                  <span className="muted">
                    {Object.keys(activeSession.feedback.fillerWords).length === 0
                      ? 'None detected'
                      : Object.entries(activeSession.feedback.fillerWords)
                          .map(([w, c]) => `"${w}" (${c})`)
                          .join(', ')}
                  </span>
                </div>

                {activeSession.feedback.strengths.length > 0 && (
                  <div>
                    <strong style={{ fontSize: 14 }}>Strengths</strong>
                    <ul style={{ paddingLeft: 18, marginTop: 4, fontSize: 14 }}>
                      {activeSession.feedback.strengths.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeSession.feedback.improvements.length > 0 && (
                  <div>
                    <strong style={{ fontSize: 14 }}>Improvements</strong>
                    <ul style={{ paddingLeft: 18, marginTop: 4, fontSize: 14 }}>
                      {activeSession.feedback.improvements.map((imp, idx) => (
                        <li key={idx}>{imp}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeSession.feedback.betterPhrasing.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <strong style={{ fontSize: 14 }}>Before → After Phrasing</strong>
                    {activeSession.feedback.betterPhrasing.map((bp, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: 10,
                          background: 'var(--surface)',
                          borderRadius: 8,
                          fontSize: 13,
                        }}
                      >
                        <div className="muted">Before: {bp.original}</div>
                        <div style={{ marginTop: 4 }}>After: {bp.improved}</div>
                        <div className="muted" style={{ marginTop: 4 }}>
                          Why: {bp.reason}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {activeSession.feedback.nextFocus && (
                  <div className="muted">
                    <strong>Next Focus:</strong> {activeSession.feedback.nextFocus}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {sessions.length > 0 && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: 15 }}>Recent Sessions</h3>
              {summary && summary.completedCount > 0 && (
                <span className="muted">
                  Avg Clarity: {summary.avgClarity}/10 · Avg Structure: {summary.avgStructure}/10
                </span>
              )}
            </div>
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                className="history-item"
                onClick={() => setActiveSession(s)}
              >
                {MODE_LABELS[s.mode]} · {s.topic} ({s.status})
              </button>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
