import '@testing-library/jest-dom';
import { registerLocalVerifiers } from '../src/core/capture/verifier-client.js';
import { verifyCapture } from '../src/adapters/chatgpt/completeness.js';
import { buildVerificationReport } from '../src/adapters/chatgpt/verification-report.js';
import { verifyClaudeCapture, verifyGeminiCapture } from '../src/core/capture/provider-verifier.js';
import { registerLocalContentAdapterLoader } from '../src/content/content-adapters.js';
import { ChatGPTAdapter } from '../src/adapters/chatgpt/index.js';
import { ClaudeAdapter } from '../src/adapters/claude/index.js';
import { GeminiAdapter } from '../src/adapters/gemini/index.js';

registerLocalVerifiers({
  verifyCapture,
  buildVerificationReport,
  verifyClaudeCapture,
  verifyGeminiCapture
});

const localAdapters = {
  chatgpt: new ChatGPTAdapter(),
  claude: new ClaudeAdapter(),
  gemini: new GeminiAdapter()
};
registerLocalContentAdapterLoader(async id => localAdapters[id] || null);

// JSDOM scroll & matchMedia polyfills (covers both global window and standalone `new JSDOM()` instances)
import { JSDOM } from 'jsdom';
try {
  const sampleWin = new JSDOM('').window;
  const winProto = Object.getPrototypeOf(sampleWin);
  if (winProto) {
    winProto.scrollTo = vi.fn();
    winProto.scrollBy = vi.fn();
  }
  const elProto = sampleWin.Element?.prototype;
  if (elProto && !elProto.scrollIntoView) {
    elProto.scrollIntoView = vi.fn();
  }
  sampleWin.close?.();
} catch {}

if (typeof window !== 'undefined') {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  if (!window.matchMedia) {
    window.matchMedia = vi.fn(query => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }));
  }
}

// Polyfill chrome extension APIs for testing environment
const mockStorageSession = {};
const mockStorageLocal = {};
globalThis.chrome = {
  runtime: {
    id: 'phero-test-extension-id',
    sendMessage: vi.fn(),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn()
    },
    getURL: vi.fn(path => `chrome-extension://phero-test-extension-id/${path}`)
  },
  tabs: {
    create: vi.fn(async props => ({
      id: 123,
      ...props
    })),
    update: vi.fn(async (id, props) => ({
      id,
      ...props
    })),
    get: vi.fn(async id => ({
      id,
      status: 'complete'
    })),
    sendMessage: vi.fn()
  },
  storage: {
    session: {
      get: vi.fn(async keys => {
        if (!keys) return {
          ...mockStorageSession
        };
        if (typeof keys === 'string') return {
          [keys]: mockStorageSession[keys]
        };
        const res = {};
        for (const k of keys) res[k] = mockStorageSession[k];
        return res;
      }),
      set: vi.fn(async items => {
        Object.assign(mockStorageSession, items);
      }),
      remove: vi.fn(async keys => {
        const arr = Array.isArray(keys) ? keys : [keys];
        for (const k of arr) delete mockStorageSession[k];
      }),
      clear: vi.fn(async () => {
        for (const k of Object.keys(mockStorageSession)) delete mockStorageSession[k];
      })
    },
    local: {
      get: vi.fn(async keys => {
        if (!keys) return {
          ...mockStorageLocal
        };
        if (typeof keys === 'string') return {
          [keys]: mockStorageLocal[keys]
        };
        const res = {};
        for (const k of keys) res[k] = mockStorageLocal[k];
        return res;
      }),
      set: vi.fn(async items => {
        Object.assign(mockStorageLocal, items);
      }),
      remove: vi.fn(async keys => {
        const arr = Array.isArray(keys) ? keys : [keys];
        for (const k of arr) delete mockStorageLocal[k];
      })
    }
  }
};