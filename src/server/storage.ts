import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '@/lib/config';

/** Where uploaded file bytes live: local disk in development, a GCS bucket on Cloud Run. */
export interface Storage {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const SAFE_KEY = /^[a-z0-9][a-z0-9/_.-]*$/i;

function assertKey(key: string) {
  if (!SAFE_KEY.test(key) || key.includes('..')) throw new Error(`Unsafe storage key: ${key}`);
}

export class LocalStorage implements Storage {
  constructor(private readonly root: string) {}
  private file(key: string) {
    assertKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Unsafe storage key');
    return full;
  }
  async put(key: string, data: Buffer) {
    const full = this.file(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data);
  }
  async get(key: string) {
    return readFile(this.file(key));
  }
  async remove(key: string) {
    await rm(this.file(key), { force: true });
  }
}

export class GcsStorage implements Storage {
  constructor(private readonly bucketName: string) {}
  private async bucket() {
    const { Storage: Gcs } = await import('@google-cloud/storage');
    return new Gcs().bucket(this.bucketName);
  }
  async put(key: string, data: Buffer, contentType: string) {
    assertKey(key);
    await (await this.bucket()).file(key).save(data, { contentType, resumable: false });
  }
  async get(key: string) {
    assertKey(key);
    const [buf] = await (await this.bucket()).file(key).download();
    return buf;
  }
  async remove(key: string) {
    assertKey(key);
    await (await this.bucket()).file(key).delete({ ignoreNotFound: true });
  }
}

let instance: Storage | null = null;

export function storage(): Storage {
  if (instance) return instance;
  const c = config();
  if (c.STORAGE_DRIVER === 'gcs') {
    if (!c.GCS_BUCKET) throw new Error('GCS_BUCKET is required when STORAGE_DRIVER=gcs');
    instance = new GcsStorage(c.GCS_BUCKET);
  } else {
    instance = new LocalStorage(path.resolve(c.LOCAL_UPLOAD_DIR));
  }
  return instance;
}

/** For tests. */
export function setStorage(s: Storage | null) {
  instance = s;
}
