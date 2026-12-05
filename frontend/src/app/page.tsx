'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';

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
      loadConversations();
    }
    init();
  }, [router]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, thinking]);

  async function loadConversations() {
    try {
      const res = await apiFetch<{ conversations: Conversation[] }>('/api/conversations');
      setConversations(res.conversations);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to reach backend.');
    }
  }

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
        { role: 'assistant', content: res.reply, provider: res.provider },
      ]);
      loadConversations();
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
      handleSend();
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

  return (
    <div className="chat-shell">
      <header className="top-bar">
        <strong style={{ letterSpacing: '0.04em' }}>JARVIS</strong>
        <div className="top-actions">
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
              <button
                key={c.id}
                className={`history-item ${c.id === activeConvId ? 'active' : ''}`}
                onClick={() => selectConversation(c.id)}
              >
                {c.title}
              </button>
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

      {errorBanner && <div className="error-banner">{errorBanner}</div>}

      <div className="input-bar">
        <div className="mic-slot" title="Voice input coming in V1.0">
          Mic
        </div>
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
