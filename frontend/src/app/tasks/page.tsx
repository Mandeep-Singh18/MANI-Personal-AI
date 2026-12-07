'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api';

interface Task {
  id: string;
  title: string;
  is_top_three: boolean;
  status: 'pending' | 'done';
  due_date: string | null;
}

export default function TasksPage() {
  const router = useRouter();
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState('');
  const [isTopThree, setIsTopThree] = useState(true);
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
      void loadTasks();
    }
    void init();
  }, [router]);

  async function loadTasks() {
    try {
      setError('');
      const res = await apiFetch<{ tasks: Task[] }>('/api/tasks');
      setTasks(res.tasks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tasks.');
    }
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      setError('');
      const res = await apiFetch<{ task: Task }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          is_top_three: isTopThree,
        }),
      });
      setTasks((prev) => [res.task, ...prev]);
      setTitle('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create task.');
    }
  }

  async function toggleStatus(task: Task) {
    try {
      setError('');
      const nextStatus = task.status === 'pending' ? 'done' : 'pending';
      const res = await apiFetch<{ task: Task }>(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update task.');
    }
  }

  async function toggleTopThree(task: Task) {
    try {
      setError('');
      const res = await apiFetch<{ task: Task }>(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_top_three: !task.is_top_three }),
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update priority.');
    }
  }

  async function handleDelete(id: string) {
    try {
      setError('');
      await apiFetch(`/api/tasks/${id}`, { method: 'DELETE' });
      setTasks((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete task.');
    }
  }

  if (checkingAuth) {
    return (
      <main className="center-screen">
        <p className="muted">Loading tasks...</p>
      </main>
    );
  }

  const topThreeTasks = tasks.filter((t) => t.is_top_three);
  const backlogTasks = tasks.filter((t) => !t.is_top_three);

  const renderTask = (task: Task) => (
    <div
      key={task.id}
      style={{
        padding: 14,
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 12,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
        <input
          type="checkbox"
          checked={task.status === 'done'}
          onChange={() => toggleStatus(task)}
          style={{ width: 18, height: 18 }}
        />
        <span
          style={{
            textDecoration: task.status === 'done' ? 'line-through' : 'none',
            color: task.status === 'done' ? 'var(--muted)' : 'var(--text)',
          }}
        >
          {task.title}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="ghost" onClick={() => toggleTopThree(task)}>
          {task.is_top_three ? 'Move to Backlog' : 'Make Top 3'}
        </button>
        <button type="button" className="ghost" onClick={() => handleDelete(task.id)}>
          Delete
        </button>
      </div>
    </div>
  );

  return (
    <div className="chat-shell">
      <header className="top-bar">
        <strong>JARVIS — Attention Manager</strong>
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
          <input
            style={{ flex: 1, minWidth: 200 }}
            placeholder="Add a task..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14 }}>
            <input
              type="checkbox"
              checked={isTopThree}
              onChange={(e) => setIsTopThree(e.target.checked)}
            />
            Top 3 Priority
          </label>
          <button type="submit">Add Task</button>
        </form>

        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: 16 }}>Today&apos;s Top 3 Priorities</h2>
          {topThreeTasks.length === 0 ? (
            <p className="muted">No Top 3 priorities set yet.</p>
          ) : (
            topThreeTasks.map(renderTask)
          )}
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
          <h2 style={{ fontSize: 16 }}>Backlog</h2>
          {backlogTasks.length === 0 ? (
            <p className="muted">Backlog is empty.</p>
          ) : (
            backlogTasks.map(renderTask)
          )}
        </section>
      </div>
    </div>
  );
}
