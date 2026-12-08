'use client';

import { useState } from 'react';
import { Dialog } from './Dialog';
import { FilePreview } from './FileDrop';
import { Icon } from './Icon';

interface Doc {
  id: string;
  name: string;
  contentType: string;
  isBill: boolean;
}

/** Tabs across a bill's documents, with a full-size view. */
export function DocTabs({ files }: { files: Doc[] }) {
  const [active, setActive] = useState(0);
  const [full, setFull] = useState(false);
  if (files.length === 0) return null;
  const doc = files[Math.min(active, files.length - 1)];
  const viewable = doc.contentType === 'application/pdf' || doc.contentType.startsWith('image/');
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="tabs" role="tablist" aria-label="Documents">
        {files.map((f, i) => (
          <button key={f.id} type="button" role="tab" className="tab" aria-selected={i === active} onClick={() => setActive(i)}>
            {f.isBill ? 'The bill' : f.name}
          </button>
        ))}
      </div>
      {viewable ? (
        <FilePreview id={doc.id} contentType={doc.contentType} name={doc.name} />
      ) : (
        <a className="file-row" href={`/api/files/${doc.id}?download=1`}>
          <Icon name="download" size={18} /> Download {doc.name}
        </a>
      )}
      <div className="row small">
        {viewable && (
          <button type="button" className="btn-link" onClick={() => setFull(true)}>
            View full size
          </button>
        )}
        <a href={`/api/files/${doc.id}?download=1`}>Download</a>
      </div>
      {full && (
        <Dialog title={doc.isBill ? 'The Bill' : doc.name} onClose={() => setFull(false)} wide>
          {doc.contentType === 'application/pdf' ? (
            <iframe src={`/api/files/${doc.id}`} title={doc.name} style={{ width: '100%', height: '75vh', border: 0 }} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/files/${doc.id}`} alt={doc.name} style={{ maxWidth: '100%' }} />
          )}
        </Dialog>
      )}
    </div>
  );
}
