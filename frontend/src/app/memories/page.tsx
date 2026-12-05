'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';

type MemoryCategory = 'goal' | 'preference' | 'fact' | 'habit';

interface Memory {
  id: string;
  category: MemoryCategory;
  content: string;
  importance: number;
  updated_at: string;
}

export default function MemoriesPage() {
  const router = useRouter();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [category, setCategory] = useState<MemoryCategory>('fact');
  const [content, setContent] = useState('');
  const [importance, setImportance] = useState(3);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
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
      loadMemories();
    }
    init();
  }, [router]);

  async function loadMemories() {
    try {
      setError('');
      const res = await apiFetch<{ memories: Memory[] }>('/api/memories');
      setMemories(res.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load memories.');
    }
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!content.trim()) return;
    try {
      setError('');
      const res = await apiFetch<{ memory: Memory }>('/api/memories', {
        method: 'POST',
        body: JSON.stringify({ category, content: content.trim(), importance }),
      });
      setMemories((prev) => [res.memory, ...prev.filter((m) => m.id !== res.memory.id)]);
      setContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save memory.');
    }
  }

  async function handleSaveEdit(id: string) {
    if (!editContent.trim()) return;
    try {
      setError('');
      const res = await apiFetch<{ memory: Memory }>(`/api/memories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: editContent.trim() }),
      });
      setMemories((prev) => prev.map((m) => (m.id === id ? res.memory : m)));
      setEditingId(null);
      setEditContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update memory.');
    }
  }

  async function handleDelete(id: string) {
    try {
      setError('');
      await apiFetch(`/api/memories/${id}`, { method: 'DELETE' });
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
    }
  }

  if (checkingAuth) {
    return (
      <main className="center-screen">
        <p className="muted">Loading memories...</p>
      </main>
    );
  }

  return (
    <div className="chat-shell">
      <header className="top-bar">
        <strong>JARVIS — Memories</strong>
        <Link href="/">
          <button type="button" className="ghost">
            Back to Chat
          </button>
        </Link>
      </header>

      <div className="thread">
        {error && <div className="error-banner">{error}</div>}

        <form
          onSubmit={handleAdd}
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
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as MemoryCategory)}
            style={{
              background: 'var(--surface-2)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: '10px 12px',
            }}
          >
            <option value="fact">Fact</option>
            <option value="goal">Goal</option>
            <option value="preference">Preference</option>
            <option value="habit">Habit</option>
          </select>

          <input
            style={{ flex: 1, minWidth: 200 }}
            placeholder="Add a durable memory..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />

          <select
            value={importance}
            onChange={(e) => setImportance(Number(e.target.value))}
            style={{
              background: 'var(--surface-2)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: '10px 12px',
            }}
          >
            <option value={1}>Importance 1</option>
            <option value={2}>Importance 2</option>
            <option value={3}>Importance 3</option>
            <option value={4}>Importance 4</option>
            <option value={5}>Importance 5</option>
          </select>

          <button type="submit">Add Memory</button>
        </form>

        {memories.length === 0 ? (
          <p className="muted">No memories stored yet.</p>
        ) : (
          memories.map((m) => (
            <div
              key={m.id}
              style={{
                padding: 14,
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                borderRadius: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="muted" style={{ textTransform: 'uppercase', fontSize: 12 }}>
                  {m.category} · Importance {m.importance}
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  {editingId === m.id ? (
                    <>
                      <button type="button" onClick={() => handleSaveEdit(m.id)}>
                        Save
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          setEditingId(m.id);
                          setEditContent(m.content);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => handleDelete(m.id)}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>

              {editingId === m.id ? (
                <input
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                />
              ) : (
                <p style={{ lineHeight: 1.5 }}>{m.content}</p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
