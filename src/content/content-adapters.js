const CONTENT_ADAPTER_META = [
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    brandColor: '#10A37F',
    hostnames: ['chatgpt.com', 'chat.openai.com'],
    supportedDestinations: ['claude', 'gemini'],
    exportName: 'ChatGPTAdapter',
    chunkPath: 'chunks/adapter-chatgpt.js'
  },
  {
    id: 'claude',
    name: 'Claude',
    brandColor: '#D97706',
    hostnames: ['claude.ai'],
    supportedDestinations: ['chatgpt', 'gemini'],
    exportName: 'ClaudeAdapter',
    chunkPath: 'chunks/adapter-claude.js'
  },
  {
    id: 'gemini',
    name: 'Gemini',
    brandColor: '#1A73E8',
    hostnames: ['gemini.google.com', 'bard.google.com'],
    supportedDestinations: ['chatgpt', 'claude'],
    exportName: 'GeminiAdapter',
    chunkPath: 'chunks/adapter-gemini.js'
  }
];

const metaById = new Map(CONTENT_ADAPTER_META.map(m => [m.id, m]));
const adapterCache = new Map();
let localAdapterLoader = null;

/**
 * Registers an in-process adapter loader (used in unit tests / Node).
 * Keeps dist/content.js free of unused provider adapters until loaded per host.
 */
export function registerLocalContentAdapterLoader(loader) {
  localAdapterLoader = loader;
  adapterCache.clear();
}

export function getContentAdapterMeta(id) {
  return metaById.get(id) || undefined;
}

export function findContentAdapterMetaByUrl(url) {
  if (!url || !url.hostname) return undefined;
  const host = String(url.hostname).toLowerCase();
  return CONTENT_ADAPTER_META.find(meta =>
    meta.hostnames.some(h => host === h || host.endsWith(`.${h}`))
  );
}

export async function loadContentAdapter(id) {
  const meta = metaById.get(id);
  if (!meta) return undefined;
  if (localAdapterLoader) {
    return localAdapterLoader(id);
  }
  if (!adapterCache.has(id)) {
    const promise = (async () => {
      const getURL = globalThis.chrome?.runtime?.getURL;
      if (typeof getURL !== 'function') {
        throw new Error(`chrome.runtime.getURL unavailable to load adapter: ${id}`);
      }
      const chunkUrl = getURL(meta.chunkPath);
      const mod = await import(/* @vite-ignore */ chunkUrl);
      const AdapterCtor = mod?.[meta.exportName];
      if (typeof AdapterCtor !== 'function') {
        throw new Error(`Missing adapter export ${meta.exportName} in ${meta.chunkPath}`);
      }
      return new AdapterCtor();
    })();
    adapterCache.set(id, promise);
    promise.catch(() => adapterCache.delete(id));
  }
  return adapterCache.get(id);
}
