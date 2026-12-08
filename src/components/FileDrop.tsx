'use client';

import { useRef, useState } from 'react';
import { Icon } from './Icon';

/** Click, drag-and-drop or take a photo. Validates size before upload. */
export function FileDrop({
  accept,
  onFile,
  busy,
  title = 'Upload the bill',
  hint = 'PDF or photo, up to 10 MB',
  camera = false,
  maxMb = 10,
}: {
  accept: string;
  onFile: (f: File) => void;
  busy?: boolean;
  title?: string;
  hint?: string;
  camera?: boolean;
  maxMb?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState('');

  const take = (f: File | undefined) => {
    if (!f) return;
    if (f.size > maxMb * 1024 * 1024) {
      setError(`That file is bigger than ${maxMb} MB.`);
      return;
    }
    setError('');
    onFile(f);
  };

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div
        className={`dropzone${over ? ' over' : ''}`}
        role="button"
        tabIndex={0}
        aria-busy={busy}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files[0]);
        }}
      >
        <Icon name="upload" size={28} color="var(--navy)" />
        <strong style={{ color: 'var(--navy)' }}>{busy ? 'Uploading…' : title}</strong>
        <span className="small muted">Drag it here or click to choose · {hint}</span>
        <input ref={input} type="file" accept={accept} hidden onChange={(e) => take(e.target.files?.[0])} />
      </div>
      {camera && (
        <>
          <button type="button" className="btn btn-secondary mobile-only" onClick={() => cam.current?.click()}>
            <Icon name="camera" /> Take a photo
          </button>
          <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => take(e.target.files?.[0])} />
        </>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function FilePreview({ id, contentType, name }: { id: string; contentType: string; name: string }) {
  const src = `/api/files/${id}`;
  if (contentType === 'application/pdf') return <iframe className="preview-frame" src={src} title={`Preview of ${name}`} />;
  if (contentType.startsWith('image/'))
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="preview-img" src={src} alt={`Preview of ${name}`} />;
  return (
    <a className="file-row" href={`${src}?download=1`}>
      <Icon name="file" /> {name}
    </a>
  );
}
