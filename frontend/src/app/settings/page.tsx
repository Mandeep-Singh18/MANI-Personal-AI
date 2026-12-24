'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';

export default function SettingsPage() {
  const router = useRouter();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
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
    }
    void init();
  }, [router]);

  async function handleExportData() {
    setBusy(true);
    setError('');
    setStatusMessage('');
    try {
      const payload = await apiFetch<Record<string, unknown>>('/api/privacy/export');
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jarvis-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage('Exported your JARVIS data as JSON.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export data.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteConversations(olderThanDays?: number) {
    const promptText =
      olderThanDays !== undefined
        ? `Delete all conversations older than ${olderThanDays} days?`
        : 'Delete ALL your conversations permanently?';
    if (!window.confirm(promptText)) return;

    setBusy(true);
    setError('');
    setStatusMessage('');
    try {
      const query = olderThanDays !== undefined ? `?olderThanDays=${olderThanDays}` : '';
      const res = await apiFetch<{ deletedCount: number }>(
        `/api/privacy/conversations${query}`,
        { method: 'DELETE' }
      );
      setStatusMessage(`Deleted ${res.deletedCount} conversation(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete conversations.');
    } finally {
      setBusy(false);
    }
  }

  if (checkingAuth) {
    return (
      <main className="center-screen">
        <p className="muted">Loading settings...</p>
      </main>
    );
  }

  return (
    <div className="chat-shell">
      <header className="top-bar">
        <strong>JARVIS — Settings & Privacy</strong>
        <Link href="/">
          <button type="button" className="ghost">
            Back to Chat
          </button>
        </Link>
      </header>

      <div className="thread">
        {error && <div className="error-banner">{error}</div>}
        {statusMessage && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(34, 197, 94, 0.14)',
              border: '1px solid rgba(34, 197, 94, 0.35)',
              fontSize: 13,
            }}
          >
            {statusMessage}
          </div>
        )}

        <section
          style={{
            padding: 16,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <h2 style={{ fontSize: 16 }}>Data Export</h2>
          <p className="muted">
            Download a full JSON copy of your profile, memories, tasks, conversations, learning
            topics, and coach sessions.
          </p>
          <div>
            <button type="button" onClick={handleExportData} disabled={busy}>
              {busy ? 'Working...' : 'Export My Data (JSON)'}
            </button>
          </div>
        </section>

        <section
          style={{
            padding: 16,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <h2 style={{ fontSize: 16 }}>Conversation Cleanup</h2>
          <p className="muted">
            Permanently delete old chat history from Supabase. Memories, tasks, and learning
            progress are kept intact.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <button
              type="button"
              className="ghost"
              onClick={() => handleDeleteConversations(30)}
              disabled={busy}
            >
              Delete Chats Older Than 30 Days
            </button>
            <button
              type="button"
              onClick={() => handleDeleteConversations()}
              disabled={busy}
              style={{ background: '#dc2626' }}
            >
              Delete All Conversations
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
