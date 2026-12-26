import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(__dirname, '../../scripts/build-env.mjs');
const ALL = {
  NG_APP_VERSION: '12 (20779a4)',
  NG_APP_API_BASE_URL: 'https://api.surftracker.example.com/',
  NG_APP_COGNITO_REGION: 'us-east-1',
  NG_APP_COGNITO_USER_POOL_ID: 'us-east-1_abc',
  NG_APP_COGNITO_CLIENT_ID: 'client',
  NG_APP_COGNITO_DOMAIN: 'auth.example.com',
  NG_APP_COGNITO_REDIRECT_URI: 'https://surftracker.example.com/callback',
};

describe('scripts/build-env.mjs', () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'surftracker-env-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function run(vars: Record<string, string>): string {
    const env: NodeJS.ProcessEnv = { PATH: process.env['PATH'], SystemRoot: process.env['SystemRoot'], ...vars };
    execFileSync(process.execPath, [script, dir], { stdio: 'pipe', env });
    return readFileSync(join(dir, 'environment.production.ts'), 'utf8');
  }

  const readIndex = () => readFileSync(join(dir, 'index.production.html'), 'utf8');

  it('writes the given settings, with login always on', () => {
    const written = run(ALL);
    expect(written).toContain('"apiBaseUrl": "https://api.surftracker.example.com"');
    expect(written).toContain('"disableAuth": false');
  });

  it('writes the version and the day it was built', () => {
    const written = run(ALL);
    expect(written).toContain('"version": "12 (20779a4)"');
    expect(written).toMatch(/"builtOn": "\d{4}-\d\d-\d\d"/);
  });

  it('writes placeholders when nothing is set, so a build still works', () => {
    expect(run({})).toContain('surftracker.invalid');
  });

  it('refuses half the settings, or a local or plain-http API', () => {
    expect(() => run({ NG_APP_API_BASE_URL: ALL.NG_APP_API_BASE_URL })).toThrow('missing required variables');
    expect(() => run({ ...ALL, NG_APP_VERSION: '' })).toThrow('missing required variables: NG_APP_VERSION');
    expect(() => run({ ...ALL, NG_APP_API_BASE_URL: 'https://localhost:3020' })).toThrow('public https');
    expect(() => run({ ...ALL, NG_APP_API_BASE_URL: 'http://api.example.com' })).toThrow('public https');
  });

  describe('production index.html', () => {
    it('adds the full image address, on the domain of the redirect address', () => {
      run(ALL);
      const html = readIndex();
      expect(html).toContain('<meta property="og:image" content="https://surftracker.example.com/screens/preview.png" />');
      expect(html).toContain('property="og:image:width" content="1200"');
      expect(html).toContain('property="og:image:height" content="630"');
      expect(html).toContain('property="og:image:alt"');
    });

    it('keeps every other tag of src/index.html', () => {
      run(ALL);
      const source = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
      const html = readIndex();
      expect(html).toContain('<meta property="og:title"');
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
      expect(html.replace(/ *<meta property="og:image[^>]*>\r?\n/g, '')).toBe(source);
    });

    it('writes no image address when nothing is set', () => {
      run({});
      const html = readIndex();
      expect(html).not.toContain('og:image');
      expect(html).toContain('<meta property="og:title"');
    });

    it('does not accept an address that breaks out of the attribute', () => {
      run({ ...ALL, NG_APP_COGNITO_REDIRECT_URI: 'https://surftracker.example.com/callback?a="><b&c' });
      expect(readIndex()).not.toContain('"><b');
    });
  });
});
