import { describe, expect, it } from 'vitest';
import { cleanTabTitle, fileName, folderLabel, formatDuration, formatEta, homeFromLogsDir, shortError } from './format';
import { applyJobEvent, type JobSnapshot } from './protocol';

describe('formatDuration', () => {
  it('formats m:ss and h:mm:ss', () => {
    expect(formatDuration(19)).toBe('0:19');
    expect(formatDuration(222)).toBe('3:42');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatDuration(null)).toBe('--:--');
  });
});

describe('formatEta', () => {
  it('rounds to friendly units', () => {
    expect(formatEta(0.2)).toBe('1s left');
    expect(formatEta(95)).toBe('2 min left');
    expect(formatEta(null)).toBeNull();
  });
});

describe('folderLabel', () => {
  it('shows the last two folder names', () => {
    expect(folderLabel('/Users/star/Movies/AE/Edit-04/')).toBe('AE/Edit-04');
    expect(folderLabel('/Users/star/Downloads', '/Users/star')).toBe('Downloads');
    expect(folderLabel('/Users/star/Movies/AE/Edit-04', '/Users/star')).toBe('AE/Edit-04');
    expect(folderLabel('/Users/star', '/Users/star')).toBe('~');
    expect(folderLabel('/Volumes')).toBe('Volumes');
  });
});

describe('titles and names', () => {
  it('cleans tab titles', () => {
    expect(cleanTabTitle('(3) Me at the zoo - YouTube')).toBe('Me at the zoo');
    expect(cleanTabTitle('cute dog | TikTok')).toBe('cute dog');
  });
  it('derives home from the logs dir', () => {
    expect(homeFromLogsDir('/Users/star/.grabbr/logs')).toBe('/Users/star');
  });
  it('takes the file name', () => {
    expect(fileName('/a/b/c.mp4')).toBe('c.mp4');
  });
});

describe('applyJobEvent', () => {
  const job: JobSnapshot = {
    id: 'j1',
    kind: 'download',
    title: 't',
    detail: 'WAV',
    url: null,
    status: 'queued',
    stage: 'Queued',
    percent: null,
    eta: null,
    paths: [],
    error: null,
    createdAt: 1,
    finishedAt: null,
  };

  it('adds new jobs to the front and patches progress', () => {
    let jobs = applyJobEvent([], { type: 'job', job });
    jobs = applyJobEvent(jobs, { type: 'progress', jobId: 'j1', stage: 'Downloading', percent: 40, eta: 3 });
    expect(jobs[0]).toMatchObject({ status: 'running', percent: 40, stage: 'Downloading' });
  });

  it('marks done and error', () => {
    expect(applyJobEvent([job], { type: 'done', jobId: 'j1', paths: ['/x.wav'] })[0]).toMatchObject({
      status: 'done',
      paths: ['/x.wav'],
    });
    expect(applyJobEvent([job], { type: 'error', jobId: 'j1', message: 'boom', hint: null })[0]?.error).toEqual({
      message: 'boom',
      hint: null,
    });
  });

  it('ignores events for unknown jobs', () => {
    expect(applyJobEvent([job], { type: 'cancelled', jobId: 'nope' })).toEqual([job]);
  });
});

describe('shortError', () => {
  it('drops the extractor prefix and keeps the first sentence', () => {
    const raw = "[youtube] jNQXAC9IVRw: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies. See https://github.com/yt-dlp";
    expect(shortError(raw)).toBe("Sign in to confirm you're not a bot.");
    expect(shortError('ERROR: Private video')).toBe('Private video');
    expect(shortError('x'.repeat(200))).toHaveLength(120);
  });
});


it('displays Windows paths without exposing the whole folder hierarchy', () => {
  expect(folderLabel('C:\\Users\\Friend\\Videos\\Edits')).toBe('Videos/Edits');
  expect(fileName('C:\\Videos\\clip.mp4')).toBe('clip.mp4');
  expect(homeFromLogsDir('C:\\Users\\Friend\\.grabbr\\logs')).toBe('C:/Users/Friend');
});
