'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';

interface CurriculumStep {
  step: number;
  title: string;
  summary: string;
  completed: boolean;
}

interface LearningSource {
  title: string;
  url: string;
}

interface LearningTopic {
  id: string;
  topic: string;
  stage: 'teaching' | 'testing' | 'completed';
  curriculum: CurriculumStep[];
  current_step: number;
  weak_areas: string[];
  sources: LearningSource[];
  next_review_at: string;
  progressPercent?: number;
  dueForReview?: boolean;
}

interface TutorTurn {
  role: 'user' | 'tutor';
  content: string;
}

export default function LearnPage() {
  const router = useRouter();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [topics, setTopics] = useState<LearningTopic[]>([]);
  const [activeTopic, setActiveTopic] = useState<LearningTopic | null>(null);
  const [tutorTurns, setTutorTurns] = useState<TutorTurn[]>([]);
  const [newTopicInput, setNewTopicInput] = useState('');
  const [responseInput, setResponseInput] = useState('');
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');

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
      void loadTopics();
    }
    void init();

    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [router]);

  async function loadTopics() {
    try {
      setError('');
      const res = await apiFetch<{ topics: LearningTopic[] }>('/api/learning');
      setTopics(res.topics);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load topics.');
    }
  }

  async function handleStartTopic(e: FormEvent) {
    e.preventDefault();
    if (!newTopicInput.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ topic: LearningTopic; lesson: string }>('/api/learning/start', {
        method: 'POST',
        body: JSON.stringify({ topic: newTopicInput.trim() }),
      });
      setNewTopicInput('');
      setActiveTopic(res.topic);
      setTutorTurns([{ role: 'tutor', content: res.lesson }]);
      void loadTopics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start topic.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRespond(e: FormEvent) {
    e.preventDefault();
    if (!activeTopic || !responseInput.trim() || busy) return;

    const msg = responseInput.trim();
    setResponseInput('');
    setTutorTurns((prev) => [...prev, { role: 'user', content: msg }]);
    setBusy(true);
    setError('');

    try {
      const res = await apiFetch<{ reply: string; topic: LearningTopic }>(
        `/api/learning/${activeTopic.id}/respond`,
        {
          method: 'POST',
          body: JSON.stringify({ message: msg }),
        }
      );
      setActiveTopic(res.topic);
      setTutorTurns((prev) => [...prev, { role: 'tutor', content: res.reply }]);
      void loadTopics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit response.');
    } finally {
      setBusy(false);
    }
  }

  function selectExistingTopic(topic: LearningTopic) {
    setActiveTopic(topic);
    setSourcesOpen(false);
    const step = topic.curriculum[topic.current_step];
    const intro = step
      ? `Resuming "${topic.topic}" — Step ${step.step}: ${step.title} (${topic.stage}).\n\n${step.summary}`
      : `Topic "${topic.topic}" is completed! Ask anything to revise.`;
    setTutorTurns([{ role: 'tutor', content: intro }]);
  }

  function handleReadAloud() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const lastTutor = [...tutorTurns].reverse().find((t) => t.role === 'tutor');
    if (!lastTutor) return;

    const clean = lastTutor.content.replace(/[*#`~_>]/g, '');
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  if (checkingAuth) {
    return (
      <main className="center-screen">
        <p className="muted">Loading Learning Studio...</p>
      </main>
    );
  }

  const dueTopics = topics.filter((t) => t.dueForReview && t.stage !== 'completed');

  return (
    <div className="chat-shell">
      <header className="top-bar">
        <strong>JARVIS — Learning Studio</strong>
        <div className="top-actions">
          <Link href="/">
            <button type="button" className="ghost">
              Chat
            </button>
          </Link>
          <Link href="/tasks">
            <button type="button" className="ghost">
              Tasks
            </button>
          </Link>
          <Link href="/memories">
            <button type="button" className="ghost">
              Memories
            </button>
          </Link>
        </div>
      </header>

      <div className="thread">
        {error && <div className="error-banner">{error}</div>}

        {dueTopics.length > 0 && (
          <div
            style={{
              padding: 12,
              borderRadius: 12,
              background: 'rgba(59, 130, 246, 0.12)',
              border: '1px solid rgba(59, 130, 246, 0.35)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <strong style={{ fontSize: 14 }}>Due for Revision</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {dueTopics.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="ghost"
                  onClick={() => selectExistingTopic(t)}
                >
                  {t.topic}
                </button>
              ))}
            </div>
          </div>
        )}

        <form
          onSubmit={handleStartTopic}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            padding: 14,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 12,
          }}
        >
          <input
            style={{ flex: 1, minWidth: 220 }}
            placeholder="Start a new topic (e.g. Node.js Event Loop internals)..."
            value={newTopicInput}
            onChange={(e) => setNewTopicInput(e.target.value)}
            disabled={busy}
          />
          <button type="submit" disabled={busy || !newTopicInput.trim()}>
            {busy && !activeTopic ? 'Planning...' : 'Start Topic'}
          </button>
        </form>

        {topics.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {topics.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`ghost`}
                style={{
                  borderColor: activeTopic?.id === t.id ? 'var(--accent)' : 'var(--border)',
                }}
                onClick={() => selectExistingTopic(t)}
              >
                {t.topic} ({t.progressPercent ?? 0}%)
              </button>
            ))}
          </div>
        )}

        {activeTopic && (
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 style={{ fontSize: 18 }}>{activeTopic.topic}</h2>
                <span className="muted">
                  Stage: <strong>{activeTopic.stage}</strong> · Step{' '}
                  {Math.min(activeTopic.current_step + 1, activeTopic.curriculum.length)} of{' '}
                  {activeTopic.curriculum.length}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="ghost" onClick={handleReadAloud}>
                  {speaking ? 'Stop Audio' : 'Read Aloud'}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setSourcesOpen((v) => !v)}
                >
                  Sources ({activeTopic.sources.length})
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {activeTopic.curriculum.map((s, idx) => (
                <span
                  key={s.step}
                  style={{
                    fontSize: 12,
                    padding: '5px 10px',
                    borderRadius: 999,
                    background: s.completed
                      ? 'rgba(34, 197, 94, 0.18)'
                      : idx === activeTopic.current_step
                      ? 'rgba(59, 130, 246, 0.25)'
                      : 'var(--surface-2)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {s.step}. {s.title}
                </span>
              ))}
            </div>

            {activeTopic.weak_areas.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span className="muted">Weak Areas:</span>
                {activeTopic.weak_areas.map((w) => (
                  <span
                    key={w}
                    style={{
                      fontSize: 12,
                      padding: '4px 9px',
                      borderRadius: 999,
                      background: 'rgba(248, 113, 113, 0.16)',
                      border: '1px solid rgba(248, 113, 113, 0.4)',
                      color: 'var(--danger)',
                    }}
                  >
                    {w}
                  </span>
                ))}
              </div>
            )}

            {sourcesOpen && (
              <div
                style={{
                  padding: 10,
                  background: 'var(--surface-2)',
                  borderRadius: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                {activeTopic.sources.length === 0 ? (
                  <span className="muted">Live web sources were unavailable for this topic.</span>
                ) : (
                  activeTopic.sources.map((src) => (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: '#60a5fa', fontSize: 13 }}
                    >
                      {src.title}
                    </a>
                  ))
                )}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {tutorTurns.map((turn, idx) => (
                <div
                  key={idx}
                  className={`bubble ${turn.role === 'user' ? 'user' : 'assistant'}`}
                >
                  {turn.content}
                </div>
              ))}
              {busy && <div className="bubble assistant muted">Evaluating...</div>}
            </div>

            <form onSubmit={handleRespond} style={{ display: 'flex', gap: 8 }}>
              <input
                style={{ flex: 1 }}
                placeholder={
                  activeTopic.stage === 'testing'
                    ? 'Type your answer...'
                    : 'Ask a doubt, or say "test me" when ready...'
                }
                value={responseInput}
                onChange={(e) => setResponseInput(e.target.value)}
                disabled={busy}
              />
              <button type="submit" disabled={busy || !responseInput.trim()}>
                Send
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
