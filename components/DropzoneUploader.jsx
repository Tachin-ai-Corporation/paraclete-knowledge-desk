'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useCopilot } from './CopilotContext.jsx';

export function DropzoneUploader({
  compact = false,
  enableGlobalDrop = true,
  onUploaded = null,
}) {
  const copilot = useCopilot();
  const curatorLabel = copilot?.agentName || 'Knowledge Curator';
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [globalDrag, setGlobalDrag] = useState(false);
  const [queuedFiles, setQueuedFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');

  const uploadFiles = useCallback(async (fileList) => {
    const arr = [...(fileList || [])].filter((f) => f && f.size >= 0);
    if (arr.length === 0) return;
    setQueuedFiles(arr);
    setBusy(true);
    setErr('');
    setResult(null);
    try {
      const form = new FormData();
      arr.forEach((f) => form.append('files', f));
      form.append('directIndex', 'false');
      const res = await fetch('/api/v1/upload', { method: 'POST', body: form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Upload failed (HTTP ${res.status})`);
      setResult(json);
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
      onUploaded?.(json);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }, [onUploaded]);

  useEffect(() => {
    if (!enableGlobalDrop) return undefined;
    let dragDepth = 0;
    const onDragEnter = (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        dragDepth += 1;
        setGlobalDrag(true);
      }
    };
    const onDragOver = (e) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    };
    const onDragLeave = () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setGlobalDrag(false);
    };
    const onDrop = (e) => {
      dragDepth = 0;
      setGlobalDrag(false);
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        uploadFiles(e.dataTransfer.files);
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [enableGlobalDrop, uploadFiles]);

  return (
    <>
      {globalDrag && (
        <div className="kd-global-drop-overlay" aria-live="polite">
          <div className="kd-global-drop-card">
            <div style={{ fontSize: '1.35rem', fontWeight: 700 }}>Drop Files Anywhere to Queue for {curatorLabel}</div>
            <p className="muted" style={{ marginTop: 8 }}>
              PDF, Word (.docx), Excel/CSV (.xlsx/.csv), PowerPoint (.pptx), Email (.eml), Markdown, or HTML —
              queued automatically for {curatorLabel} to classify Core vs Pulse &amp; category, scrub PII, and stage for 1-click approval.
            </p>
          </div>
        </div>
      )}

      <div
        className={`kd-dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          if (e.dataTransfer?.files?.length) uploadFiles(e.dataTransfer.files);
        }}
      >
        <div className="kd-stack" style={{ gap: 10 }}>
          <label className="kd-drop-target" style={{ padding: compact ? '18px 14px' : '26px 16px' }}>
            <input
              ref={inputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files?.length) uploadFiles(e.target.files);
              }}
            />
            <div style={{ fontWeight: 650, fontSize: compact ? '0.98rem' : '1.08rem' }}>
              {busy
                ? `Extracting & queueing ${queuedFiles.length} file${queuedFiles.length === 1 ? '' : 's'} for ${curatorLabel}…`
                : 'Drag & drop anything here, or click to browse'}
            </div>
            <div className="muted" style={{ fontSize: '0.84rem', maxWidth: 680 }}>
              Supports PDF, DOCX, XLSX, PPTX, CSV, EML (with attachments), Markdown, HTML, JSON, TXT, or images —{' '}
              {curatorLabel} reads the context, classifies Core vs Pulse &amp; category, and stages a 1-click review.
            </div>
          </label>

          {err && <div className="alert alert-danger">{err}</div>}
          {result?.results?.length > 0 && (
            <div className="alert alert-success" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
              <strong>
                Queued {result.count} file{result.count === 1 ? '' : 's'} for {curatorLabel}:
              </strong>
              {result.results.map((r, idx) => (
                <div key={idx} style={{ fontSize: '0.84rem' }}>
                  <strong>{r.filename}</strong> ({r.format?.toUpperCase()}) →{' '}
                  {r.submission?.submissionNumber
                    ? `${r.submission.submissionNumber} queued (${r.submission.status}) for Curator classification & staging`
                    : `${r.mode} (${r.knowledgeLayer || 'auto'})`}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
