'use client';

/**
 * Open a generated PDF in the browser viewer instantly.
 *
 * A blank tab is opened synchronously (inside the click handler, so popup
 * blockers allow it) showing "Generating…", then navigated to the PDF blob
 * once the server responds. If the popup was blocked, the PDF downloads
 * instead. Throws an Error with the server's message on failure, so callers
 * can showToast(err.message, 'error').
 *
 * Usage:
 *   await openPdfInBrowser(() => fetch('/api/pdf/report', { method: 'POST', ... }));
 */
export async function openPdfInBrowser(
  doFetch: () => Promise<Response>
): Promise<void> {
  const win = window.open('', '_blank');
  let timer: ReturnType<typeof setInterval> | undefined;
  if (win) {
    try {
      win.document.write(
        '<title>Generating PDF…</title>' +
          '<p style="font-family:sans-serif;padding:24px;color:#374151">' +
          'Generating your PDF… <span id="elapsed"></span><br>' +
          '<small style="color:#6b7280">Large reports (hundreds of pages) can take a little while — this tab will open the PDF automatically.</small></p>'
      );
      const startedAt = Date.now();
      timer = setInterval(() => {
        try {
          const el = win.document.getElementById('elapsed');
          if (el) el.textContent = `(${Math.round((Date.now() - startedAt) / 1000)}s)`;
        } catch {
          if (timer) clearInterval(timer);
        }
      }, 1000);
    } catch {
      /* about:blank write can fail in rare cases; navigation still works */
    }
  }

  try {
    const res = await doFetch();
    if (!res.ok) {
      const data = await res.json().catch(() => ({} as any));
      throw new Error(data?.error || 'Could not generate the PDF. Please try again.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (win) {
      win.location.href = url;
    } else {
      // Popup blocked: fall back to a direct download.
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const a = document.createElement('a');
      a.href = url;
      a.download = match ? match[1] : 'document.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    if (win) win.close();
    throw err;
  } finally {
    if (timer) clearInterval(timer);
  }
}

/** Convenience: POST JSON to a PDF route and open the result. */
export function postPdfInBrowser(url: string, body: unknown): Promise<void> {
  return openPdfInBrowser(() =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  );
}
