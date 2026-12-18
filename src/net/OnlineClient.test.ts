import { describe, expect, it } from 'vitest';
import { buildApiUrl, buildWsUrl, extractBaseHttpUrl, normalizeServerUrl } from './OnlineClient';

describe('OnlineClient URL Resolution (srcdoc / blob / subpath / custom server safety)', () => {
  it('resolves API and WebSocket URLs safely when window.location is about:srcdoc', () => {
    const base = extractBaseHttpUrl([
      'about:srcdoc',
      'https://preview.example.com/proxy/5173/assets/index-DjOQAFz_.js',
    ]);
    expect(base).toBe('https://preview.example.com/proxy/5173/');
    expect(buildApiUrl('./api/session', base)).toBe('https://preview.example.com/proxy/5173/api/session');
    expect(buildWsUrl(base)).toBe('wss://preview.example.com/proxy/5173/ws');
  });

  it('never throws when all candidates are non-HTTP (e.g. about:srcdoc / data:)', () => {
    const base = extractBaseHttpUrl(['about:srcdoc', 'about:blank', 'data:text/html,hi', '', null]);
    expect(base).toBeNull();
    expect(buildApiUrl('./api/session', base)).toBe('./api/session');
    expect(buildWsUrl(base)).toBeNull();
  });

  it('handles subpath URLs without trailing slash and blob: URLs cleanly', () => {
    const subpathBase = extractBaseHttpUrl(['https://proxy.example.com/p/5173']);
    expect(subpathBase).toBe('https://proxy.example.com/p/5173/');
    expect(buildApiUrl('./api/poll?cid=abc', subpathBase)).toBe(
      'https://proxy.example.com/p/5173/api/poll?cid=abc'
    );

    const blobBase = extractBaseHttpUrl(['about:srcdoc', 'blob:https://preview.example.com/1234-5678']);
    expect(blobBase).toBe('https://preview.example.com/');
    expect(buildWsUrl(blobBase)).toBe('wss://preview.example.com/ws');
  });

  it('resolves standard localhost http URLs to ws://', () => {
    const base = extractBaseHttpUrl(['http://localhost:5173/assets/index-abc.js']);
    expect(base).toBe('http://localhost:5173/');
    expect(buildApiUrl('./api/health', base)).toBe('http://localhost:5173/api/health');
    expect(buildWsUrl(base)).toBe('ws://localhost:5173/ws');
  });

  it('normalizes user-configured cloud HTTPS, WSS, and Wi-Fi LAN server URLs cleanly', () => {
    expect(normalizeServerUrl('math-arena.run.app')).toBe('https://math-arena.run.app/');
    expect(normalizeServerUrl('wss://math-arena.run.app/ws')).toBe('https://math-arena.run.app/');
    expect(normalizeServerUrl('192.168.1.15:5173')).toBe('http://192.168.1.15:5173/');
    expect(normalizeServerUrl('http://192.168.1.15:5173/api/health')).toBe('http://192.168.1.15:5173/');
    expect(normalizeServerUrl('')).toBeNull();
  });
});
