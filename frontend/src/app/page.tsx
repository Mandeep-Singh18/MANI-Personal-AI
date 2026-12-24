'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';
import { useJarvisVoice, type VoiceState } from '@/voice/useJarvisVoice';

interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

interface Message {
  id?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  provider?: string;
}

const VOICE_STATUS_LABELS: Record<VoiceState, string> = {
  idle: '',
  listening: 'Listening...',
  thinking_pause: 'Waiting for pause...',
  processing: 'JARVIS thinking...',
  speaking: 'Speaking...',
  error: 'Voice error',
};

export default function ChatPage() {
  const router = useRouter();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const loadConversations = useCallback(async () => {
    try {
      const res = await apiFetch<{ conversations: Conversation[] }>('/api/conversations');
      setConversations(res.conversations);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reach backend.');
    }
  }, []);

  const handleVoiceTranscript = useCallback((text: string) => {
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
  }, []);

  const handleVoiceAssistantText = useCallback((chunkText: string) => {
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === 'assistant' && !last.id) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...last,
          content: `${last.content} ${chunkText}`.trim(),
        };
        return updated;
      }
      return [...prev, { role: 'assistant', content: chunkText }];
    });
  }, []);

  const handleVoiceTurnComplete = useCallback(
    (convId: string) => {
      setActiveConvId(convId);
      void loadConversations();
    },
    [loadConversations]
  );

  const {
    voiceActive,
    isRecording,
    voiceState,
    voiceError,
    toggleVoice,
    toggleRecording,
    stopSpeaking,
  } = useJarvisVoice({
    conversationId: activeConvId,
    onTranscript: handleVoiceTranscript,
    onAssistantText: handleVoiceAssistantText,
    onTurnComplete: handleVoiceTurnComplete,
  });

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
      void loadConversations();
    }
    void init();
  }, [router, loadConversations]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, thinking, voiceState]);

  async function selectConversation(id: string) {
    setErrorBanner('');
    setActiveConvId(id);
    setHistoryOpen(false);
    try {
      const res = await apiFetch<{ messages: Message[] }>(`/api/conversations/${id}/messages`);
      setMessages(res.messages);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load messages.');
    }
  }

  function handleNewChat() {
    setActiveConvId(null);
    setMessages([]);
    setHistoryOpen(false);
    setErrorBanner('');
    textareaRef.current?.focus();
  }

  async function handleDeleteConversation(id: string) {
    if (!window.confirm('Delete this conversation?')) return;
    try {
      setErrorBanner('');
      await apiFetch(`/api/conversations/${id}`, { method: 'DELETE' });
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvId === id) {
        setActiveConvId(null);
        setMessages([]);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  }

  async function handleSend() {
    const text = input.trim();
    if (!text || thinking) return;

    setErrorBanner('');
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '44px';
    }

    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setThinking(true);

    try {
      const res = await apiFetch<{
        conversationId: string;
        reply: string;
        provider: string;
      }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: activeConvId ?? undefined,
          message: text,
        }),
      });

      setActiveConvId(res.conversationId);
      setMessages((prev) => [
        ...prev,
        { id: crypto.randomUUID(), role: 'assistant', content: res.reply, provider: res.provider },
      ]);
      void loadConversations();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Backend unavailable or rate-limited.'
      );
    } finally {
      setThinking(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  function handleInputChange(value: string) {
    setInput(value);
    if (textareaRef.current) {
      textareaRef.current.style.height = '44px';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 160)}px`;
    }
  }

  async function handleSignOut() {
    await supabase?.auth.signOut();
    router.replace('/login');
  }

  if (checkingAuth) {
    return (
      <main className="center-screen">
        <p className="muted">Initializing JARVIS...</p>
      </main>
    );
  }

  const displayedError = errorBanner || voiceError;

  return (
    <div className="chat-shell">
      <header className="top-bar">
        <strong style={{ letterSpacing: '0.04em' }}>JARVIS</strong>
        <div className="top-actions" style={{ flexWrap: 'wrap' }}>
          <Link href="/coach">
            <button type="button" className="ghost">
              Coach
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
          <Link href="/memories">
            <button type="button" className="ghost">
              Memories
            </button>
          </Link>
          <button className="ghost" onClick={() => setHistoryOpen((v) => !v)}>
            History ({conversations.length})
          </button>
          <button className="ghost" onClick={handleNewChat}>
            New Chat
          </button>
          <Link href="/settings">
            <button type="button" className="ghost">
              Settings
            </button>
          </Link>
          <button className="ghost" onClick={handleSignOut}>
            Sign Out
          </button>
        </div>
      </header>

      {historyOpen && (
        <div className="history-drawer">
          {conversations.length === 0 ? (
            <p className="muted">No previous conversations yet.</p>
          ) : (
            conversations.map((c) => (
              <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  className={`history-item ${c.id === activeConvId ? 'active' : ''}`}
                  onClick={() => selectConversation(c.id)}
                  style={{ flex: 1 }}
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => handleDeleteConversation(c.id)}
                  title="Delete conversation"
                  style={{ padding: '8px 10px' }}
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>
      )}

      <div className="thread">
        {messages.length === 0 && !thinking && (
          <p className="muted" style={{ marginTop: 12 }}>
            Good to see you. What are we working on?
          </p>
        )}

        {messages.map((m, i) => (
          <div key={m.id ?? i} className={`bubble ${m.role}`}>
            {m.content}
          </div>
        ))}

        {thinking && <div className="bubble assistant muted">Thinking...</div>}
        <div ref={threadEndRef} />
      </div>

      {(voiceActive || isRecording || voiceState === 'processing' || voiceState === 'speaking') && (
        <div
          style={{
            margin: '0 18px 8px',
            padding: '8px 14px',
            borderRadius: 10,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <span className="muted" style={{ color: 'var(--text)' }}>
            Voice Mode: <strong>{VOICE_STATUS_LABELS[voiceState]}</strong>
          </span>
          {(voiceState === 'speaking' || voiceState === 'processing') && (
            <button type="button" className="ghost" onClick={stopSpeaking}>
              Stop Speaking
            </button>
          )}
        </div>
      )}

      {displayedError && <div className="error-banner">{displayedError}</div>}

      <div className="input-bar">
        <button
          type="button"
          onClick={toggleRecording}
          style={{
            minWidth: 64,
            height: 44,
            borderRadius: 999,
            background: isRecording ? '#ef4444' : 'var(--surface-2)',
            border: '1px solid var(--border)',
            color: '#fff',
            flexShrink: 0,
          }}
          title={isRecording ? 'Stop & Send Voice' : 'Record Voice Message'}
        >
          {isRecording ? 'Send' : 'Rec'}
        </button>
        <button
          type="button"
          onClick={toggleVoice}
          style={{
            minWidth: 52,
            height: 44,
            borderRadius: 999,
            background: voiceActive ? '#ef4444' : 'var(--surface-2)',
            border: '1px solid var(--border)',
            color: '#fff',
            flexShrink: 0,
          }}
          title={voiceActive ? 'Turn Voice Mode Off' : 'Turn Voice Mode On'}
        >
          {voiceActive ? 'Mic On' : 'Mic'}
        </button>
        <textarea
          ref={textareaRef}
          rows={1}
          placeholder="Message JARVIS... (Enter to send, Shift+Enter for newline)"
          value={input}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={thinking}
        />
        <button onClick={handleSend} disabled={thinking || !input.trim()}>
          Send
        </button>
      </div>
    </div>
  );
}
