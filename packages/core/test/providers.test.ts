import { describe, expect, it } from 'vitest';
import { canonicalForge, findRawSecret, normalizeOpenAiBaseUrl, parseForgeBaseUrl, resolveChatCompletionsUrl, resolveModelsUrl, slugifyProviderName, validateProvider } from '../src/index';

describe('provider validation', () => {
  const base = { slug: 'grok-a', name: 'Grok', providerType: 'grok_build', authMode: 'subscription' };
  it('accepts subscription / cli profile without secret, api_key with a reference', () => {
    expect(validateProvider(base)).toBeNull();
    expect(validateProvider({ ...base, authMode: 'cli_profile' })).toBeNull();
    expect(validateProvider({ ...base, authMode: 'api_key', secretRef: 'vault://grok/a' })).toBeNull();
    expect(validateProvider({ ...base, providerType: 'openai_compatible', authMode: 'api_key', baseUrl: 'https://x.local/v1', secretRef: 'env:X_KEY' })).toBeNull();
  });
  it('finds raw secrets in nested params but allows *_ref keys and max_tokens', () => {
    expect(findRawSecret({ max_tokens: 10, key_ref: 'vault://a' })).toBeNull();
    expect(findRawSecret({ nested: { password: 'x' } })).toBe('extraParams.nested.password');
    expect(findRawSecret({ list: ['ok', 'ghp_abcdefghijklmnop1234'] })).toBe('extraParams.list[1]');
    expect(validateProvider({ ...base, authMode: 'api_key', secretRef: 'sk-abcdefghijklmnopqrstu' })?.code).toBe('provider.raw_secret');
  });
  it('forge helpers', () => {
    expect(canonicalForge('gitflic')).toBe('gitflic_cloud');
    expect(canonicalForge('gitlab')).toBe('gitlab_self_hosted');
    expect(parseForgeBaseUrl('https://git.vega.local/')).toEqual({ url: 'https://git.vega.local', host: 'git.vega.local' });
    expect(parseForgeBaseUrl('https://u:p@git.local')).toBeNull();
    expect(parseForgeBaseUrl('ssh://git.local')).toBeNull();
  });
  it('normalizes OpenAI-compatible base URLs and resolves chat/models endpoints', () => {
    for (const raw of [
      'https://api.lowrouter.ru/v1',
      'https://api.lowrouter.ru/v1/',
      'https://api.lowrouter.ru/v1/chat',
      'https://api.lowrouter.ru/v1/chat/',
      'https://api.lowrouter.ru/v1/chat/completions',
      'https://api.lowrouter.ru/v1/chat/completions/',
      '  https://api.lowrouter.ru/v1/chat/  ',
    ]) {
      expect(normalizeOpenAiBaseUrl(raw)).toBe('https://api.lowrouter.ru/v1');
      expect(resolveChatCompletionsUrl(raw)).toBe('https://api.lowrouter.ru/v1/chat/completions');
      expect(resolveModelsUrl(raw)).toBe('https://api.lowrouter.ru/v1/models');
    }
  });
  it('generates valid slugs from display names', () => {
    expect(slugifyProviderName('Grok 4.7')).toBe('grok-4-7');
    expect(slugifyProviderName('ЛоуРоутер Грок')).toBe('lourouter-grok');
    expect(slugifyProviderName('   ')).toBe('provider');
    expect(slugifyProviderName('A')).toBe('a-1');
  });
});
