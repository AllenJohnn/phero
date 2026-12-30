export const PROVIDER_META = {
  chatgpt: { name: 'ChatGPT', destinationUrl: 'https://chatgpt.com/' },
  claude: { name: 'Claude', destinationUrl: 'https://claude.ai/new' },
  gemini: { name: 'Gemini', destinationUrl: 'https://gemini.google.com/app' }
};

export function getProviderMeta(id) {
  return PROVIDER_META[id] || null;
}

export function getProviderName(id) {
  return PROVIDER_META[id]?.name || null;
}
