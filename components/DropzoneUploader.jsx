'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CATEGORY_META, formatBytes } from '@/lib/kb/ui-meta.js';

const CATEGORY_LIST = Object.values(CATEGORY_META);

export function DropzoneUploader({
  compact = false,
  defaultCategory = 'general',
  defaultLayer = 'core',
  enableGlobalDrop = true,
  onUploaded = null,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [globalDrag, setGlobalDrag] = useState(false);
  const [layer, setLayer] = useState(defaultLayer);
  const [category, setCategory] = useState(defaultCategory);
  const [publishMode, setPublishMode] = useState('curate'); // 'curate' | 'direct'
  const [queuedFiles, setQueuedFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setCategory(defaultCategory || 'general');
  }, [defaultCategory]);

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
      form.append('category', category);
      form.append('knowledgeLayer', layer);
      form.append('directIndex', publishMode === 'direct' ? 'true' : 'false');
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
  }, [category, layer, publishMode, onUploaded]);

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
            <div style={{ fontSize: '1.35rem', fontWeight: 700 }}>Drop Files Anywhere to Add Knowledge</div>
            <p className="muted" style={{ marginTop: 8 }}>
              PDF, Word (.docx), Excel/CSV (.xlsx/.csv), PowerPoint (.pptx), Email (.eml), Markdown, or HTML —
              automatically extracted into <strong>{layer === 'pulse' ? 'Live Pulse' : 'Core Canon'}</strong> ({CATEGORY_META[category]?.shortLabel || category}).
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
        <div className="kd-stack" style={{ gap: 12 }}>
          <div className="kd-row" style={{ justifyContent: 'space-between' }}>
            <div className="kd-seg" role="group" aria-label="Knowledge form">
              <button
                type="button"
                className={`kd-seg-btn ${layer === 'core' ? 'active' : ''}`}
                onClick={() => setLayer('core')}
              >
                Strong Internal Core
              </button>
              <button
                type="button"
                className={`kd-seg-btn ${layer === 'pulse' ? 'active' : ''}`}
                onClick={() => setLayer('pulse')}
              >
                Live Pulse Update
              </button>
            </div>

            <div className="kd-row" style={{ gap: 8 }}>
              <select
                aria-label="Knowledge category"
                className="select select-compact"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {CATEGORY_LIST.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>

              <select
                aria-label="Curation routing"
                className="select select-compact"
                value={publishMode}
                onChange={(e) => setPublishMode(e.target.value)}
              >
                <option value="curate">Send to Curator (1-Click Review)</option>
                <option value="direct">Publish Directly to Library</option>
              </select>
            </div>
          </div>

          <label className="kd-drop-target" style={{ padding: compact ? '12px 10px' : '22px 14px' }}>
            <input
              ref={inputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files?.length) uploadFiles(e.target.files);
              }}
            />
            <div style={{ fontWeight: 650, fontSize: compact ? '0.96rem' : '1.05rem' }}>
              {busy
                ? `Extracting & indexing ${queuedFiles.length} file${queuedFiles.length === 1 ? '' : 's'}…`
                : 'Drag & drop documents here, or click to browse'}
            </div>
            <div className="muted" style={{ fontSize: '0.82rem' }}>
              Supports PDF, DOCX, XLSX, PPTX, CSV (auto-detects Q&amp;A sheets), EML (with attachments), Markdown, HTML, JSON, TXT, or images
            </div>
          </label>

          {err && <div className="alert alert-danger">{err}</div>}
          {result?.results?.length > 0 && (
            <div className="alert alert-success" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
              <strong>
                Processed {result.count} file{result.count === 1 ? '' : 's'}:
              </strong>
              {result.results.map((r, idx) => (
                <div key={idx} style={{ fontSize: '0.84rem' }}>
                  <strong>{r.filename}</strong> ({r.format?.toUpperCase()}) →{' '}
                  {r.mode === 'direct_source' && `Published to ${r.knowledgeLayer === 'pulse' ? 'Live Pulse' : 'Core Canon'} [${r.category}]`}
                  {r.mode === 'direct_precedents' && `Imported ${r.importedCount} Q&A precedents`}
                  {r.mode === 'submission' && `${r.submission?.submissionNumber} queued (${r.submission?.status})`}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
