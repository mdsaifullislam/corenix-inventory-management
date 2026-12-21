'use client';

import React, { useEffect, useState } from 'react';
import { FileText, Save, ExternalLink } from 'lucide-react';
import type { SitePage } from '@/lib/site-pages';

export default function SitePagesManager() {
  const [pages, setPages] = useState<SitePage[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    fetch('/api/admin/site-pages')
      .then((r) => r.json())
      .then((data) => {
        const list: SitePage[] = data.pages || [];
        setPages(list);
        if (list.length) select(list[0]);
      })
      .catch(() => setMessage('Could not load pages.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function select(page: SitePage) {
    setActiveSlug(page.slug);
    setTitle(page.title);
    setContent(page.content);
    setMessage('');
  }

  async function save() {
    setSaving(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/site-pages', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: activeSlug, title, content }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed.');
      setPages(data.pages || []);
      setMessage('Saved. The public page updates within a minute.');
    } catch (error: any) {
      setMessage(error.message || 'Save failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="p-6">
      <h1 className="text-2xl font-black flex items-center gap-2 mb-1">
        <FileText className="w-6 h-6" /> Site Pages
      </h1>
      <p className="text-sm text-slate-500 mb-6">
        Edit the footer pages. Use <code>## Heading</code> for headings and <code>- item</code> for bullet lists.
        Blank line separates paragraphs.
      </p>

      <div className="flex flex-wrap gap-2 mb-6">
        {pages.map((page) => (
          <button
            key={page.slug}
            onClick={() => select(page)}
            className={`px-4 py-2 rounded-xl text-sm font-bold border ${
              page.slug === activeSlug
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
            }`}
          >
            {page.title}
          </button>
        ))}
      </div>

      {activeSlug && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <label className="text-sm font-bold">
              Title
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 block w-72 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-normal outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
            <a
              href={`/${activeSlug}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-bold text-sky-600 hover:underline"
            >
              View page <ExternalLink className="w-4 h-4" />
            </a>
          </div>
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={24}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm leading-relaxed outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900 font-mono"
          />
          <div className="flex items-center gap-4">
            <button
              onClick={save}
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-slate-700 disabled:opacity-50"
            >
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save page'}
            </button>
            {message && <span className="text-sm text-slate-500">{message}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
