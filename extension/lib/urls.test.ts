import { describe, expect, it } from 'vitest';
import { parseSupportedUrl } from './urls';

const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';

describe('parseSupportedUrl', () => {
  it.each([
    'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    'https://youtube.com/watch?v=jNQXAC9IVRw&t=12s&list=PL123',
    'http://m.youtube.com/watch?feature=share&v=jNQXAC9IVRw',
    'https://music.youtube.com/watch?v=jNQXAC9IVRw',
    'https://youtu.be/jNQXAC9IVRw?si=abc',
    'https://www.youtube.com/shorts/jNQXAC9IVRw',
    'https://www.youtube.com/shorts/jNQXAC9IVRw/',
  ])('accepts %s', (url) => {
    expect(parseSupportedUrl(url)).toEqual({ platform: 'youtube', videoId: 'jNQXAC9IVRw', canonical: YT });
  });

  it('accepts a TikTok video and drops the query', () => {
    expect(parseSupportedUrl('https://www.tiktok.com/@scout2015/video/6718335390845095173?lang=en')).toEqual({
      platform: 'tiktok',
      videoId: '6718335390845095173',
      canonical: 'https://www.tiktok.com/@scout2015/video/6718335390845095173',
    });
  });

  it.each([
    'https://www.youtube.com/playlist?list=PL123',
    'https://www.youtube.com/@channel',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com.evil.com/watch?v=jNQXAC9IVRw',
    'https://evil.com/?u=https://www.youtube.com/watch?v=jNQXAC9IVRw',
    'https://user:pass@www.youtube.com/watch?v=jNQXAC9IVRw',
    'https://www.youtube.com:8443/watch?v=jNQXAC9IVRw',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://www.tiktok.com/@scout2015',
    'https://www.tiktok.com/foryou',
    'https://vimeo.com/123',
    '',
    undefined,
  ])('rejects %s', (url) => {
    expect(parseSupportedUrl(url)).toBeNull();
  });
});
